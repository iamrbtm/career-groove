/**
 * Fetch the full text of every posting in the cached corpus.
 *
 * The Adzuna search API truncates every description to exactly 500 characters,
 * which is useless for calibrating a skill-coverage score — the requirements
 * section never appears. The detail page behind each listing carries the full
 * text as JSON-LD, so this walks the corpus, pulls that, and writes a
 * `.corpus-full.json` the scoring scripts read instead.
 *
 * Usage:
 *   cd v2 && bun scripts/calibrate/fetch-corpus.ts
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const SOURCE = resolve("scripts/calibrate/.corpus.json");
const TARGET = resolve("scripts/calibrate/.corpus-full.json");
const CONCURRENCY = 8;

type CorpusRow = {
  title: string;
  company: string;
  location: string | null;
  description: string;
  sourceUrl: string;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string;
};

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Upgrade-Insecure-Requests": "1",
  "sec-ch-ua": '"Chromium";v="125", "Not.A/Brand";v="24"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Cache-Control": "max-age=0",
};

/** HTML to text while keeping the line structure the fact extractor needs. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|li|h[1-6]|section|tr|ul|ol|table|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&rsquo;|&lsquo;|&apos;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&mdash;|&ndash;/gi, "-")
    .replace(/&hellip;/gi, "...")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractDescription(html: string): string {
  for (const match of html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      const parsed = JSON.parse(match[1]);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        const description = (item as { description?: unknown })?.description;
        if (typeof description === "string" && description.length > 200) {
          return htmlToText(description);
        }
      }
    } catch {
      // Not JSON-LD we can use; try the next block.
    }
  }
  const og = html.match(
    /<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["']/i,
  );
  return og ? htmlToText(og[1]) : "";
}

async function fetchWithTimeout(url: string, attempt = 1): Promise<string> {
  try {
    const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } catch (error) {
    if (attempt < 2) {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 800));
      return fetchWithTimeout(url, attempt + 1);
    }
    throw error;
  }
}

async function main() {
  if (!existsSync(SOURCE)) throw new Error(`missing ${SOURCE}`);
  const rows = JSON.parse(readFileSync(SOURCE, "utf8")) as CorpusRow[];
  const previous = existsSync(TARGET)
    ? new Map(
        (JSON.parse(readFileSync(TARGET, "utf8")) as Array<CorpusRow & { descriptionLength: number }>).map(
          (row) => [row.sourceUrl, row],
        ),
      )
    : new Map<string, CorpusRow & { descriptionLength: number }>();

  const todo = rows.filter((row) => (previous.get(row.sourceUrl)?.descriptionLength ?? 0) < 900);
  console.log(`corpus: ${rows.length} rows · ${todo.length} need a full description`);

  const results = new Map(previous);
  let cursor = 0;
  let ok = 0;
  let failed = 0;

  async function worker() {
    while (cursor < todo.length) {
      const row = todo[cursor++];
      try {
        const html = await fetchWithTimeout(row.sourceUrl);
        const description = extractDescription(html);
        if (description.length < 200) throw new Error(`description too short (${description.length})`);
        results.set(row.sourceUrl, { ...row, description, descriptionLength: description.length });
        ok++;
      } catch (error) {
        failed++;
        console.log(`  ! ${row.title} — ${error instanceof Error ? error.message : error}`);
      }
      if ((ok + failed) % 20 === 0) {
        console.log(`  … ${ok + failed}/${todo.length} (ok ${ok}, failed ${failed})`);
        flush();
      }
    }
  }

  function flush() {
    const ordered = rows
      .map((row) => results.get(row.sourceUrl))
      .filter((row): row is CorpusRow & { descriptionLength: number } => Boolean(row));
    writeFileSync(TARGET, JSON.stringify(ordered, null, 0));
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  flush();

  const lengths = [...results.values()].map((row) => row.descriptionLength).sort((a, b) => a - b);
  const at = (q: number) => lengths[Math.min(lengths.length - 1, Math.round((q / 100) * (lengths.length - 1)))];
  console.log(
    `\nwrote ${TARGET}\n  ${lengths.length} rows · ok ${ok} · failed ${failed}\n` +
      `  description length: p10=${at(10)} p50=${at(50)} p90=${at(90)} max=${lengths[lengths.length - 1]}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});