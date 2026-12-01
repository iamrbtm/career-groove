<script lang="ts">
  import { invalidateAll } from "$app/navigation";
  import { Sparkles, X } from "lucide-svelte";

  type Opportunity = {
    id: string;
    title: string;
    company: string;
    location: string | null;
    workMode: string | null;
    salaryMin: number | null;
    salaryMax: number | null;
    salaryCurrency: string;
    sourceUrl: string | null;
    source: string | null;
    summary: string;
    fit: number;
    label: string;
    matchedSkills: string[];
  };

  type SearchResponse = {
    opportunities?: Opportunity[];
    totalListings?: number;
    skippedCount?: number;
    error?: string;
  };

  type AcceptResponse = {
    accepted?: number;
    error?: string;
  };

  let { open = $bindable(false) }: { open?: boolean } = $props();

  let status: "idle" | "loading" | "results" | "error" = $state("idle");
  let opportunities: Opportunity[] = $state([]);
  let totalListings = $state(0);
  let selected: Set<string> = $state(new Set());
  let adding = $state(false);
  let errorMsg = $state("");

  const labels: Record<string, string> = {
    apply_first: "Apply first",
    research_before_applying: "Research first",
    remix_resume_first: "Tune resume",
    network_first: "Network first",
    stretch_role: "Stretch",
    low_signal_lead: "Thin posting",
    probably_skip: "Probably skip",
  };

  function fitBadge(fit: number) {
    if (fit >= 70) return "background: var(--green)";
    if (fit >= 45) return "background: var(--gold)";
    return "background: var(--rust); color: #fff";
  }

  function salaryText(opp: Opportunity) {
    if (opp.salaryMin == null && opp.salaryMax == null) return null;
    const fmt = (value: number) => new Intl.NumberFormat("en-US", { notation: "compact" }).format(value);
    if (opp.salaryMin != null && opp.salaryMax != null && opp.salaryMin !== opp.salaryMax) {
      return `${opp.salaryCurrency} ${fmt(opp.salaryMin)}–${fmt(opp.salaryMax)}`;
    }
    return `${opp.salaryCurrency} ${fmt(opp.salaryMin ?? opp.salaryMax ?? 0)}`;
  }

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selected = next;
  }

  function selectAll() {
    selected = new Set(opportunities.map((opp) => opp.id));
  }

  function selectNone() {
    selected = new Set();
  }

  function close() {
    open = false;
  }

  async function runSearch() {
    status = "loading";
    errorMsg = "";
    opportunities = [];
    selected = new Set();
    try {
      const response = await fetch("/api/opportunities/search", { method: "POST" });
      const body = (await response.json()) as SearchResponse;
      if (!response.ok || body.error) {
        throw new Error(body.error ?? "The search hit a snag.");
      }
      opportunities = body.opportunities ?? [];
      totalListings = body.totalListings ?? 0;
      status = "results";
    } catch (err) {
      status = "error";
      errorMsg = err instanceof Error ? err.message : "The search hit a snag.";
    }
  }

  $effect(() => {
    if (open && status === "idle") {
      runSearch();
    }
  });

  async function accept() {
    if (!selected.size || adding) return;
    adding = true;
    errorMsg = "";
    try {
      const response = await fetch("/api/opportunities/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selected] }),
      });
      const body = (await response.json()) as AcceptResponse;
      if (!response.ok || body.error) {
        throw new Error(body.error ?? "Could not add those roles.");
      }
      selected = new Set();
      opportunities = [];
      status = "idle";
      open = false;
      await invalidateAll();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : "Could not add those roles.";
    } finally {
      adding = false;
    }
  }
</script>

{#if open}
  <div
    class="backdrop"
    role="presentation"
    onclick={close}
    onkeydown={(e) => e.key === "Escape" && close()}
  >
  </div>
  <section class="opps" role="dialog" aria-modal="true" aria-label="Find opportunities">
    <div class="row-between">
      <div>
        <p class="kicker"><Sparkles size={14} /> Opportunity search</p>
        <h2>Jobs matched to your story</h2>
      </div>
      <button class="icon-btn" aria-label="Close" onclick={close}><X size={18} /></button>
    </div>

    {#if status === "loading"}
      <div class="empty mt-2">
        <p class="muted">Scanning five job boards for your best fits…</p>
      </div>
    {:else if status === "error"}
      <div class="empty mt-2">
        <p class="error" role="alert">{errorMsg}</p>
        <button class="btn btn-primary mt-2" onclick={runSearch}>Try again</button>
      </div>
    {:else if opportunities.length === 0}
      <div class="empty mt-2">
        <p class="muted">
          No fresh matches this round ({totalListings} listings scanned). The boards refresh
          constantly — check back tomorrow.
        </p>
      </div>
    {:else}
      <p class="small muted">
        {opportunities.length} best fits from {totalListings} listings. Anything you add —
        or skip — won't be offered again.
      </p>
      <div class="row mt-1">
        <button class="btn btn-sm" onclick={selectAll}>Select all</button>
        <button class="btn btn-sm" onclick={selectNone}>None</button>
        <span class="small muted">{selected.size} selected</span>
      </div>
      <ul class="opp-list mt-2">
        {#each opportunities as opp (opp.id)}
          <li>
            <label class="card opp-card">
              <input
                type="checkbox"
                checked={selected.has(opp.id)}
                onchange={() => toggle(opp.id)}
              />
              <span class="opp-body">
                <span class="opp-title mono">{opp.title}</span>
                <span class="micro">{opp.company}{opp.location ? ` — ${opp.location}` : ""}</span>
                {#if opp.summary}
                  <span class="small muted opp-summary">{opp.summary}</span>
                {/if}
                <span class="row opp-meta">
                  {#if opp.source}<span class="micro muted">{opp.source}</span>{/if}
                  {#if salaryText(opp)}<span class="micro mono">{salaryText(opp)}</span>{/if}
                </span>
              </span>
              <span class="badge fit-badge" style={fitBadge(opp.fit)}>
                {opp.fit} fit · {labels[opp.label] ?? "Research first"}
              </span>
            </label>
          </li>
        {/each}
      </ul>
      {#if errorMsg}
        <p class="error mt-2" role="alert">{errorMsg}</p>
      {/if}
      <div class="row opp-actions">
        <button class="btn btn-primary" onclick={accept} disabled={adding || selected.size === 0}>
          {adding ? "Adding…" : `Add ${selected.size || ""} to pipeline`}
        </button>
        <button class="btn btn-ghost" onclick={close}>Skip all</button>
      </div>
    {/if}
  </section>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgba(16, 16, 13, 0.55);
  }

  .opps {
    position: fixed;
    left: 12px;
    right: 12px;
    top: 12px;
    bottom: 12px;
    z-index: 61;
    padding: 16px;
    overflow-y: auto;
    box-shadow: var(--shadow);
  }

  .opp-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 10px;
  }

  .opp-card {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    width: 100%;
    text-align: left;
    cursor: pointer;
  }

  .opp-card input[type="checkbox"] {
    margin-top: 4px;
    width: 18px;
    height: 18px;
    accent-color: var(--rust);
    flex-shrink: 0;
  }

  .opp-body {
    display: grid;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }

  .opp-title {
    font-weight: 800;
    font-size: 14px;
  }

  .opp-summary {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .opp-meta {
    gap: 10px;
  }

  .fit-badge {
    flex-shrink: 0;
  }

  .opp-actions {
    margin-top: 14px;
    gap: 10px;
  }

  @media (min-width: 720px) {
    .opps {
      left: 50%;
      right: auto;
      width: 680px;
      transform: translateX(-50%);
    }
  }
</style>
