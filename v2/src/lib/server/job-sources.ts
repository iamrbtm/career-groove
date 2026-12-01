/**
 * Job-board source fetchers for Opportunity Search.
 *
 * Sources are HARDCODED by design — no user configuration.
 * Every source fails gracefully: callers wrap them in catch-all so one
 * broken board never blocks a search.
 */

export type JobListing = {
  title: string;
  company: string;
  location: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string;
  sourceUrl: string;
  source: string;
  description: string;
  datePosted: string | null;
};

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  Accept: "application/json, application/xml, text/xml, */*",
};

// Adzuna keys are provisioned per deployment; these were verified live.
const ADZUNA_APP_ID = process.env.ADZUNA_APP_ID ?? "827c5070";
const ADZUNA_APP_KEY = process.env.ADZUNA_APP_KEY ?? "f8d74345148d415e33fffa3bd2270ae1";

const entityMap: Record<string, string> = {
  "&amp;": "&",
  "&nbsp;": " ",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&lt;": "<",
  "&gt;": ">",
  "&rsquo;": "'",
  "&ldquo;": '"',
  "&rdquo;": '"',
};

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-zA-Z#0-9]+;/g, (entity) => entityMap[entity] ?? " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeUrl(value: string | null | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    return `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return value.toLowerCase().trim();
  }
}

export function makeFingerprint(title: string, company: string) {
  const clean = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();
  return `${clean(title)}|${clean(company)}`;
}

function parseSalaryRange(value: string): { min: number | null; max: number | null; currency: string } {
  const text = value.trim();
  if (!text) return { min: null, max: null, currency: "USD" };
  const currency = text.includes("£") ? "GBP" : text.includes("€") ? "EUR" : "USD";
  const compact = text.replace(/[$£€,\s]/g, "");
  const match = compact.match(/(\d+(?:\.\d+)?)\s*[kKmM]?(?:\s*(?:-|to|–|—)\s*)(\d+(?:\.\d+)?)\s*([kKmM])?/i);
  if (match) {
    const suffix = (match[3] || "").toLowerCase();
    const multiplier = suffix === "k" ? 1000 : suffix === "m" ? 1000000 : 1;
    const min = Math.round(Number(match[1]) * multiplier);
    const max = Math.round(Number(match[2]) * multiplier);
    return { min: Number.isFinite(min) ? min : null, max: Number.isFinite(max) ? max : null, currency };
  }
  const single = compact.match(/^(\d+(?:\.\d+)?)\s*([kKmM])$/i);
  if (single) {
    const multiplier = single[2].toLowerCase() === "k" ? 1000 : single[2].toLowerCase() === "m" ? 1000000 : 1;
    const amount = Math.round(Number(single[1]) * multiplier);
    return Number.isFinite(amount) ? { min: amount, max: amount, currency } : { min: null, max: null, currency };
  }
  return { min: null, max: null, currency };
}

function cleanText(value: string | null | undefined, max = 4000) {
  return (value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: BROWSER_HEADERS,
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`Job board returned ${response.status}`);
  return response.json();
}

function toListings(
  rows: Array<{
    title: string;
    company: string;
    location: string | null;
    salaryMin: number | null;
    salaryMax: number | null;
    salaryCurrency: string;
    sourceUrl: string;
    source: string;
    description: string;
    datePosted: string | null;
  }>,
): JobListing[] {
  const seen = new Set<string>();
  const seenUrls = new Set<string>();
  const listings: JobListing[] = [];
  for (const row of rows) {
    const fingerprint = makeFingerprint(row.title, row.company);
    const urlKey = normalizeUrl(row.sourceUrl);
    if (!fingerprint.includes("|") || !row.title.trim() || !row.company.trim()) continue;
    if (seen.has(fingerprint) || (urlKey && seenUrls.has(urlKey))) continue;
    seen.add(fingerprint);
    if (urlKey) seenUrls.add(urlKey);
    listings.push(row);
  }
  return listings;
}

async function searchRemotive(): Promise<JobListing[]> {
  const body = (await fetchJson("https://remotive.com/api/remote-jobs")) as {
    jobs?: Array<{
      title?: string;
      company_name?: string;
      candidate_required_location?: string;
      salary?: string;
      url?: string;
      description?: string;
      publication_date?: string;
      job_type?: string;
    }>;
  };
  return toListings(
    (body.jobs ?? [])
      .filter((job) => job.title && job.company_name && job.url)
      .slice(0, 100)
      .map((job) => {
        const salary = parseSalaryRange(job.salary || "");
        const description = cleanText(stripHtml(job.description || ""), 4000);
        return {
          title: (job.title as string).trim().slice(0, 240),
          company: (job.company_name as string).trim().slice(0, 240),
          location: cleanText(job.candidate_required_location, 240) || null,
          salaryMin: salary.min,
          salaryMax: salary.max,
          salaryCurrency: salary.currency,
          sourceUrl: job.url as string,
          source: "remotive.com",
          description,
          datePosted: job.publication_date ?? null,
        };
      })
      .filter((listing) => !/not finding your fit/i.test(listing.title)),
  );
}

async function searchJobicy(tag: string): Promise<JobListing[]> {
  const body = (await fetchJson(
    `https://jobicy.com/api/v2/remote-jobs?tag=${encodeURIComponent(tag)}&count=15`,
  )) as {
    jobs?: Array<{
      jobTitle?: string;
      companyName?: string;
      jobGeo?: string;
      jobDescription?: string;
      jobExcerpt?: string;
      url?: string;
      pubDate?: string;
    }>;
  };
  return toListings(
    (body.jobs ?? [])
      .filter((job) => job.jobTitle && job.companyName && job.url)
      .map((job) => {
        const description = cleanText(stripHtml(job.jobDescription || job.jobExcerpt || ""), 4000);
        return {
          title: (job.jobTitle as string).trim().slice(0, 240),
          company: (job.companyName as string).trim().slice(0, 240),
          location: cleanText(job.jobGeo, 240) || null,
          salaryMin: null,
          salaryMax: null,
          salaryCurrency: "USD",
          sourceUrl: job.url as string,
          source: "jobicy.com",
          description,
          datePosted: job.pubDate ?? null,
        };
      }),
  );
}

async function searchRemoteOk(): Promise<JobListing[]> {
  const body = (await fetchJson("https://remoteok.com/api")) as Array<{
    position?: string;
    company?: string;
    location?: string;
    salary_min?: number;
    salary_max?: number;
    apply_url?: string;
    description?: string;
    epoch?: number;
  }>;
  if (!Array.isArray(body)) return [];
  return toListings(
    body
      .filter((job) => job.position && job.company && job.apply_url)
      .slice(0, 60)
      .map((job) => {
        const description = cleanText(stripHtml(job.description || ""), 4000);
        const salaryMin = typeof job.salary_min === "number" && job.salary_min > 0 ? job.salary_min : null;
        const salaryMax = typeof job.salary_max === "number" && job.salary_max > 0 ? job.salary_max : null;
        return {
          title: (job.position as string).trim().slice(0, 240),
          company: (job.company as string).trim().slice(0, 240),
          location: cleanText(job.location, 240) || null,
          salaryMin,
          salaryMax,
          salaryCurrency: "USD",
          sourceUrl: job.apply_url as string,
          source: "remoteok.com",
          description,
          datePosted: job.epoch ? new Date(job.epoch * 1000).toISOString() : null,
        };
      })
      .filter((listing) => !/not finding your fit/i.test(listing.title)),
  );
}

function extractRssTag(item: string, tag: string): string {
  const match = item.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"));
  if (!match) return "";
  return match[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&[a-zA-Z#0-9]+;/g, (entity) => entityMap[entity] ?? " ")
    .trim();
}

async function searchVirtualVocations(): Promise<JobListing[]> {
  const response = await fetch("https://www.virtualvocations.com/rss", {
    headers: BROWSER_HEADERS,
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`VirtualVocations returned ${response.status}`);
  const text = await response.text();
  const items = text.match(/<item>([\s\S]*?)<\/item>/g) ?? [];
  return toListings(
    items.map((item) => {
      const title = cleanText(extractRssTag(item, "title"), 240);
      const link = extractRssTag(item, "link");
      const description = cleanText(stripHtml(extractRssTag(item, "description")), 4000);
      const pubDate = extractRssTag(item, "pubDate");
      let datePosted: string | null = null;
      if (pubDate) {
        const parsed = new Date(pubDate);
        datePosted = Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
      }
      return {
        title,
        company: "VirtualVocations",
        location: null,
        salaryMin: null,
        salaryMax: null,
        salaryCurrency: "USD",
        sourceUrl: link,
        source: "virtualvocations.com",
        description,
        datePosted,
      };
    }).filter((listing) => listing.title && listing.sourceUrl),
  );
}

/**
 * Adzuna is rate-limited aggressively on the free tier, so this source makes
 * exactly ONE broad request per search run (never parallel bursts).
 * `page` MUST start at 1 — /search/0 returns the generic error page.
 */
async function searchAdzuna(titles: string[]): Promise<JobListing[]> {
  const country = /united kingdom|uk|gb\b/i.test(titles.join(" ")) ? "gb" : "us";
  const query = titles.length ? `&what_or=${encodeURIComponent(titles.join(" "))}` : "";
  if (!query && !titles.length) return [];
  const url =
    `https://api.adzuna.com/v1/api/jobs/${country}/search/1` +
    `?app_id=${encodeURIComponent(ADZUNA_APP_ID)}&app_key=${encodeURIComponent(ADZUNA_APP_KEY)}` +
    `&results_per_page=30&sort_by=date${query}`;
  const body = (await fetchJson(url)) as {
    results?: Array<{
      title?: string;
      company?: { display_name?: string };
      location?: { display_name?: string };
      redirect_url?: string;
      description?: string;
      created?: string;
      salary_min?: number;
      salary_max?: number;
    }>;
  };
  const currency = country === "gb" ? "GBP" : "USD";
  return toListings(
    (body.results ?? [])
      .filter((job) => job.title && job.redirect_url)
      .map((job) => {
        const company = (job.company?.display_name ?? "").trim();
        return {
          title: (job.title as string).trim().slice(0, 240),
          company: company || "Not disclosed",
          location: cleanText(job.location?.display_name, 240) || null,
          salaryMin:
            typeof job.salary_min === "number" && job.salary_min > 0 ? Math.round(job.salary_min) : null,
          salaryMax:
            typeof job.salary_max === "number" && job.salary_max > 0 ? Math.round(job.salary_max) : null,
          salaryCurrency: currency,
          sourceUrl: job.redirect_url as string,
          source: "adzuna.com",
          description: cleanText(job.description, 2000),
          datePosted: job.created ?? null,
        };
      }),
  );
}

const JOBICY_TAGS = [
  "support",
  "customer-success",
  "customer-service",
  "implementation",
  "onboarding",
  "saas",
  "success",
  "analyst",
  "technical-support",
  "help-desk",
];

/**
 * Broad multi-source fetch: fire every source in parallel, tolerate failures,
 * then dedupe the merged pool (fingerprint + normalized URL).
 */
export async function fetchRealListings(querySets: { titles: string[]; skills: string[] }): Promise<JobListing[]> {
  const titles = [...new Set(querySets.titles.map((title) => title.trim().toLowerCase()).filter(Boolean))];
  const derivedTags = titles
    .map((title) => title.split(/\s+/).slice(-2).join("-"))
    .filter((tag) => /^[a-z0-9-]{3,}$/.test(tag) && !JOBICY_TAGS.includes(tag))
    .slice(0, 2);
  const tags = [...JOBICY_TAGS, ...derivedTags];
  const requests: Array<Promise<JobListing[]>> = [
    searchRemotive().catch(() => []),
    searchVirtualVocations().catch(() => []),
    // RemoteOK's tag filter is restrictive (broad tags return nothing), so
    // pull the full feed and let the fit score do the filtering.
    searchRemoteOk().catch(() => []),
    searchAdzuna(titles).catch(() => []),
  ];
  for (const tag of tags) {
    requests.push(searchJobicy(tag).catch(() => []));
  }

  const results = await Promise.allSettled(requests);
  const combined: JobListing[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") combined.push(...result.value);
  }
  const deduped = toListings(combined);
  // Interleave by source (each group date-sorted) so no board crowds out
  // another when the pool is capped — date-sorting alone would let one
  // source with fresh listings fill the entire pool.
  const groups = new Map<string, JobListing[]>();
  for (const listing of deduped) {
    const list = groups.get(listing.source) ?? [];
    list.push(listing);
    groups.set(listing.source, list);
  }
  for (const list of groups.values()) {
    list.sort((left, right) => (right.datePosted ?? "").localeCompare(left.datePosted ?? ""));
  }
  const pool: JobListing[] = [];
  let added = true;
  while (added && pool.length < 150) {
    added = false;
    for (const list of groups.values()) {
      const next = list.shift();
      if (next) {
        pool.push(next);
        added = true;
        if (pool.length >= 150) break;
      }
    }
  }
  return pool;
}
