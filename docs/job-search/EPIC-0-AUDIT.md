# Epic 0 — Repository Audit & Architectural Decision Record

**Status:** Completed  
**Date:** 2026-11-30  
**Baseline commit:** aeb219e  
**Auditor:** Kilo (AI agent)

---

## 1. Executive Summary

The CareerGroove repository contains **two complete, incompatible applications** sharing one database:

| Aspect | v1 (`app/`, `lib/`) | v2 (`v2/`) |
|--------|---------------------|------------|
| Framework | Next.js 15 / React 19 | SvelteKit 3 / Svelte 5 |
| Runtime | Node.js | Bun |
| ORM | raw `pg` (Pool) | Drizzle ORM |
| Auth | NextAuth (JWT sessions) | better-auth (bcrypt cookies) |
| Workers | BullMQ + ioredis + Supervisor | None (simple `fetch` cron) |
| Deploy | Docker all-in-one (Postgres+Redis+App) | Docker + Bun |
| **Status** | **Legacy** | **Live / Production** |

The migration runner (`scripts/migrate.mjs:17-28`) explicitly **refuses to run v1 migrations** because the live database holds the v2 schema. The `MASTER_DEVELOPMENT_PLAN.md` was written against v1 and never mentions v2.

**Decision (ADR-0001):** Build the Autonomous Job Intelligence Engine on **v2**. v1 remains the benchmark reference until v2 earns replacement per Section 25.

---

## 2. Architecture Inventory

### 2.1 v1 (Legacy) — Relevant Modules

| Path | Purpose | Plan Relevance |
|------|---------|----------------|
| `lib/db.ts` | `pg` Pool + `withTransaction` | DB access pattern |
| `auth.ts` | NextAuth adapter, providers, JWT callbacks | Auth model |
| `lib/ai.ts` | Provider factory (OpenAI/Anthropic/Google/Ollama/NVIDIA/Kilo) | Provider abstraction |
| `lib/secret-box.ts` | AES-256-GCM encryption for provider keys | Credential storage |
| `lib/job-queue.ts` | BullMQ queues (document-generation, follow-up) | Scheduler foundation |
| `lib/opportunity-search.ts` | ChatGPT-driven search + 3 aggregators (Remotive/Jobicy/RemoteOK) | Discovery baseline |
| `lib/job-search.ts` | Same 3 aggregators, dedupe, salary parsing | Discovery baseline |
| `lib/tracker-studio.ts` | Fit scorer, context loader, command sessions | Scoring engine |
| `lib/job-email-json/importer.ts` | Transactional import with dedupe (dedupe_key/source_job_id/canonical_url) | Import pattern |
| `app/api/opportunity-search/route.ts` | POST → `searchOpportunities` | API surface |
| `db/schema.sql` + 23 migrations | Full schema (users, jobs, applications, job_discoveries, etc.) | Schema baseline |

### 2.2 v2 (Live) — Existing Discovery Engine

| Path | Purpose | Plan Epic Coverage |
|------|---------|-------------------|
| `v2/src/lib/server/job-sources.ts` | 5 hardcoded sources (Remotive, VirtualVocations, RemoteOK, Adzuna, Jobicy); salary parse; per-source interleaving dedupe | **Epic 6 partial** |
| `v2/src/lib/server/opportunity-search.ts` | Fetch → relevance filter → score → top-20 → persist `job_discoveries` → `acceptOpportunities` → `applications` | **Epics 8/13 partial** |
| `v2/src/lib/server/match/profile.ts` | Evidence-based candidate snapshot: skills with proof chapters, role-family inference (tag > skills > title), years-by-family, transferable years, seniority | **Epic 11 substantial** |
| `v2/src/lib/server/match/posting-facts.ts` | Deterministic extraction: required/preferred sections, 100+ skill dictionary (aliases+weights), salary (hourly→annual), work mode, industry, red flags, readability | **Epic 10 partial** |
| `v2/src/lib/server/match/roles.ts` | Taxonomy: 15 target families, 8 transferable families, seniority inference | **Epic 8 foundation** |
| `v2/src/lib/server/match/score.ts` | Deterministic fit scorer (skills, titles, experience, salary, work mode, leverage, risk, timing) | **Epic 12 foundation** |
| `v2/src/lib/server/ai.ts` | 10 providers (OpenAI/Anthropic/Ollama/Kilo/Groq/DeepSeek/Gemini/Mistral/OpenRouter), model discovery, free-model detection, encrypted settings | **Epic 15 AI portion** |
| `v2/src/lib/server/db/schema.ts` | Drizzle schema: `user`, `session`, `account`, `profiles`, `jobs`, `applications`, `job_discoveries`, `contacts`, `documents`, `skills`, `credentials`, `residences`, `follow_ups`, `email_log`, `app_settings`, `interviews`, `research_notes` | Schema target |

---

## 3. Gap Matrix — What Genuinely Does Not Exist Yet

| Plan Epic | v1 | v2 | Status | Notes |
|-----------|----|----|--------|-------|
| **Epic 0** Audit | — | — | **DONE** | This document |
| **Epic 1** Search Foundation | Partial (types in `lib/*`) | Partial (types in `match/*`) | **Partial** | Need unified contracts in `v2/src/lib/server/job-search/` |
| **Epic 2** Database Migrations | 23 migrations (v1 schema) | Drizzle schema (v2) | **Partial** | Must produce v2 migrations for new tables (providers, employers, queries, budgets, audit, benchmarks) |
| **Epic 3** Queue & Scheduler | BullMQ + workers + Supervisor | **None** | **MISSING** | **Critical**: adopt BullMQ in v2 or build Postgres-backed scheduler. Decision: **BullMQ in v2** (see ADR-0002) |
| **Epic 4** HTTP Framework | Bare `fetch` in `job-search.ts` | Bare `fetch` in `job-sources.ts` | **MISSING** | SSRF protection, conditional GET, circuit breakers, per-domain limits, Retry-After, bounded redirects |
| **Epic 5** Direct ATS Integrations | None | None | **MISSING** | Greenhouse, Lever, Ashby adapters with capability flags, verified board IDs, incremental snapshots |
| **Epic 6** Web/Aggregator Discovery | 3 sources (Remotive/Jobicy/RemoteOK) | 5 sources (+ VirtualVocations, Adzuna) | **Partial** | Need authorized search API (Brave), query templating, cost/license tracking |
| **Epic 7** Gov/Local Employers | None | None | **MISSING** | State of Oregon, local governments, WOU, Chemeketa, OSU-eligible, healthcare, school districts, local businesses |
| **Epic 8** Intelligent Planner | ChatGPT prompt with 8 strategies | Taxonomy + token overlap relevance | **Partial** | Need query dedupe, history, exploration, prioritization, guaranteed coverage |
| **Epic 9** Employer Registry | None | None | **MISSING** | Identity/domain resolution, ATS detection, board validation, adaptive scan interval, quarantine |
| **Epic 10** Verification & Extraction | None (reliance on aggregator URLs) | Deterministic extraction (`posting-facts.ts`) | **Partial** | Need canonical resolver, open/closed detection, deadline checks, JSON-LD/ATS/HTML parsers, browser fallback |
| **Epic 11** Candidate Profile | `loadTrackerContext` (basic) | `buildProfileSnapshot` (evidence-based, role-family, years) | **Substantial** | Need versioning on material changes, completeness checks, operational alerts |
| **Epic 12** Qualification Intelligence | Deterministic scorer (no mandatory gate) | Deterministic scorer (no mandatory gate) | **MISSING CORE** | **Critical**: mandatory evaluator (geo, auth, degrees, certs), AND/OR/equivalence, AI evidence matching, ≥70% threshold, independent review, fallback |
| **Epic 13** Import & Dedupe | Transactional, legacy SHA-256 key | Transactional, fingerprint+URL dedupe | **Partial** | Need canonical identity, cross-source/repost handling, application protection, outbox |
| **Epic 14** Search Management UI | Tracker Studio (Canvas) | SvelteKit routes under `(app)/tools/admin` | **Partial** | Need overview, schedule, geography, titles, thresholds, providers, employers, runs, rejections, budgets, alerts |
| **Epic 15** Notifications & Monitoring | Follow-up worker + email log | Simple `email_log` table | **MISSING** | Transactional outbox, grouped summaries, retry, health alerts, cost alerts, coverage degradation |
| **Epic 16** Benchmarking | None | None | **MISSING** | Reference capture, independent attribution, comparison, 30-day evaluation |
| **Epic 17** Deployment & Migration | Docker all-in-one + Supervisor | Docker + Bun (separate compose) | **Partial** | Need worker profiles, health, limits, migration testing, rollout/rollback, user acceptance |

---

## 4. Architecture Decision Records

### ADR-0001: Build Target — v2 (SvelteKit/Drizzle/better-auth)

**Context:** Two apps exist. v1 is legacy; v2 holds the live DB schema. The plan was written against v1.

**Decision:** Implement all Epics 1–17 on **v2**. Reuse v2's `job-sources.ts`, `match/*`, `opportunity-search.ts` as foundations. Port the plan's module layout to `v2/src/lib/server/job-search/`.

**Consequences:**
- v1 codebase frozen (no new features).
- v1 remains the benchmark reference (Section 25) until v2 passes the 30-day side-by-side.
- New tables/migrations target v2's Drizzle schema.
- BullMQ/ioredis added to v2's dependency graph.

### ADR-0002: Scheduler — Adopt BullMQ in v2

**Context:** v2 has no scheduler. Plan requires 5 runs/day, restart recovery, Redis reconciliation, per-provider concurrency, leases/heartbeats.

**Decision:** Add `bullmq` + `ioredis` to v2 (`v2/package.json`). Create `v2/src/lib/server/queue/` mirroring `lib/job-queue.ts` but using v2's Drizzle DB for persistence/reconciliation. Run workers as separate Bun processes under Supervisor (or Bun's native process manager).

**Consequences:**
- Redis becomes a required runtime dependency for v2 (already present in Docker).
- Worker entry points: `v2/scripts/worker-*.ts` (Bun executables).
- Queue definitions per Epic 3 (search-orchestration, provider-discovery, employer-board-scan, posting-investigation, posting-verification, description-extraction, qualification-assessment, qualification-review, job-import, job-notifications, posting-maintenance, search-analytics).

### ADR-0003: Geographic Boundary — Dallas, OR Polygon

**Decision:** Default user profile uses polygon bounded **north by Keizer, south by Albany, west by Grand Ronde, east by Sublimity**. Per-user override via editable polygon in `profiles` (v2) / `user_job_preferences` (v1).

**Implementation:** Store as GeoJSON in `profiles.location_polygon` (new column). Use PostGIS or application-level point-in-polygon for eligibility checks. Remote US jobs accepting Oregon residents = eligible. California-only remote = reject. Hybrid Salem = eligible; Hybrid Portland = reject under default polygon.

### ADR-0004: Adzuna Credentials — Rotate & Move to Env

**Finding:** `v2/src/lib/server/job-sources.ts:29-30` hardcodes live Adzuna `app_id` / `app_key` as fallbacks.

**Decision:** 
1. Rotate keys immediately at https://developer.adzuna.com/
2. Remove fallbacks; require `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` in `.env`
3. Store encrypted in `app_settings` (v2) for admin UI editing (per v2 pattern)

---

## 5. Recommended Module Layout (v2)

```
v2/src/lib/server/job-search/
├── contracts/           # TypeScript interfaces (Provider, NormalizedJob, Evidence, Assessment)
├── configuration/       # Feature flags, budgets, limits, provider caps
├── orchestration/       # Search planner, query generation, budget allocation
├── scheduling/          # BullMQ queue definitions, cron specs, lease/heartbeat
├── queues/              # Queue instances, worker factories
├── network/             # HTTP client: SSRF, conditional GET, circuit breakers, rate limits
├── providers/
│   ├── base/            # JobSearchProvider interface, capability flags
│   ├── greenhouse/      # Greenhouse adapter
│   ├── lever/           # Lever adapter
│   ├── ashby/           # Ashby adapter
│   ├── brave/           # Brave Search API adapter
│   ├── government/      # Oregon/USAJOBS/CareerOneStop adapters
│   └── employer-sites/  # Employer board monitor + discovery
├── discovery/
│   ├── taxonomy/        # Occupation families, synonyms, skills, responsibilities
│   ├── query-generation/# 8 mandatory strategies, template engine
│   ├── query-planning/  # Dedup, history, exploration, prioritization
│   ├── investigation/   # Lead follow-up graph, bounded retries
│   └── employer-registry/# Identity, ATS detection, scan scheduling
├── normalization/       # Schema.org JSON-LD, ATS/HTML parsers, browser fallback
├── verification/        # Canonical resolver, open/closed detection, deadline checks
├── extraction/          # PostingFacts (port from match/posting-facts.ts), salary, skills
├── geography/           # Polygon, geocoding cache, multi-location, remote rules
├── eligibility/         # Deterministic mandatory checks (geo, auth, degrees, certs)
├── matching/
│   ├── profile-builder/ # ProfileSnapshot (port from match/profile.ts)
│   ├── evidence/        # Evidence linking, transferable skills
│   ├── requirements/    # Requirement parsing, AND/OR/equivalence
│   ├── scoring/         # Deterministic scorer (port from match/score.ts)
│   ├── ai-evaluation/   # AI evidence matching, structured output, validation
│   └── independent-review/# Borderline review, separate model/prompt
├── deduplication/       # 6-level dedupe, legacy SHA-256 compat, canonical identity
├── persistence/         # Transactional import, outbox, application protection
├── notifications/       # Templates, outbox worker, retry, grouped alerts
├── budgets/             # Atomic reservation, reconciliation, provider caps
├── analytics/           # Query runs, provider yield, cost, coverage trends
├── benchmarking/        # Reference capture, comparison, missed-job reasons
└── security/            # SSRF, prompt injection, sanitized logs, ownership validation
```

---

## 6. Data Model — New Tables Required (v2 Drizzle)

| Table | Responsibility | Epic |
|-------|----------------|------|
| `job_search_preferences` | User configuration (titles, geo, thresholds, budgets) | 1/14 |
| `job_search_schedules` | Recurrence + manual triggers | 3 |
| `job_search_runs` | Run status, counters, timing | 3/16 |
| `job_search_tasks` | Durable processing tasks + leases | 3 |
| `job_search_providers` | Provider config + capabilities | 5/6 |
| `job_search_provider_health` | Errors + availability | 5/15 |
| `job_search_queries` | Query templates + strategy | 8 |
| `job_search_query_runs` | Query performance + costs | 8/16 |
| `job_search_employers` | Employer identity + registry | 9 |
| `job_search_employer_boards` | ATS IDs + career URLs | 9 |
| `job_search_discoveries` | Candidate discoveries | 6/13 |
| `job_search_source_refs` | Multiple sources per posting | 13 |
| `job_search_posting_versions` | Content + fingerprints | 10 |
| `job_search_verifications` | Availability evidence | 10 |
| `job_search_requirements` | Structured job requirements | 12 |
| `candidate_profile_versions` | Candidate evidence revisions | 11 |
| `job_match_assessments` | Versioned qualification results | 12 |
| `job_match_requirement_results` | Individual evidence decisions | 12 |
| `job_search_rejections` | Rejection + uncertainty reasons | 12/14 |
| `job_search_cost_events` | Usage, reservations, reconciliation | 15/22 |
| `job_search_notification_outbox` | Pending + sent notifications | 15/19 |
| `job_search_audit_events` | State transitions + changes | 3/18 |
| `job_search_benchmarks` | Independent comparison results | 16 |

All user-scoped; FK to `user.id`; UTC timestamps; indexes on due schedules/status/user/source keys.

---

## 7. Open Questions for Human Resolution

| # | Question | Status |
|---|----------|--------|
| 1 | Build on v2? | **RESOLVED: Yes** |
| 2 | Scheduler: BullMQ in v2? | **RESOLVED: Yes** |
| 3 | Geographic polygon: Grand Ronde (west) – Sublimity (east)? | **RESOLVED: Yes** |
| 4 | Adzuna key rotation & env-only? | **RESOLVED: Trust agent** (rotate immediately, remove fallbacks) |

---

## 8. Python/Django/Flask Rewrite — Answer to Your Question

**Short answer: No meaningful benefit. High cost, high risk.**

| Factor | Stay on v2 (SvelteKit/Drizzle/Bun) | Rewrite in Python (Django/FastAPI) |
|--------|-------------------------------------|-------------------------------------|
| **Existing discovery engine** | 5 sources, dedupe, deterministic extraction, evidence-based scoring, 10 AI providers — **working** | Zero. Rebuild from scratch. |
| **Candidate profile intelligence** | Role-family inference, tagged families, transferable years, seniority — **working** | Zero. Rebuild from scratch. |
| **Transactional import + dedupe** | `acceptOpportunities` with `job_discoveries` upsert — **working** | Zero. Rebuild from scratch. |
| **Admin UI for providers/settings** | `v2/routes/(app)/tools/admin` — **working** | Zero. Rebuild from scratch. |
| **Auth + multi-provider keys** | better-auth + encrypted `app_settings` — **working** | Zero. Rebuild from scratch. |
| **Type safety** | End-to-end TypeScript (DB → API → UI) | Python + Pydantic (good) but no UI sharing |
| **Hiring/training** | You know the stack; team knows the stack | New stack, new hiring pool |
| **Time to first autonomous run** | Weeks (add scheduler, ATS adapters, verification, mandatory gates) | Months (rebuild everything above first) |
| **Risk of regression** | Low — extend working code | High — new bugs in every module |

**The only case for Python:** if you need heavy ML (embeddings, reranking, custom NER) that Bun/TypeScript cannot serve — but the plan explicitly uses **AI via API** (Vercel AI SDK pattern) and deterministic extraction, not local models. v2's `ai.ts` already supports local Ollama + 9 cloud gateways.

**Verdict:** The plan's architecture (provider independence, deterministic first, AI for interpretation) is language-agnostic. v2 already has the hard parts built. Rewriting throws away 6+ months of working code for zero architectural gain.

---

## 9. Next Steps (Epic 1 Kickoff)

1. **Create `v2/src/lib/server/job-search/`** with `contracts/`, `configuration/`, `orchestration/`.
2. **Add BullMQ + ioredis to v2** (`bun add bullmq ioredis @types/bullmq`).
3. **Write v2 migrations** for the 21 new tables (Section 6) using Drizzle migration API.
4. **Port `job-sources.ts` providers** to the `JobSearchProvider` interface (Epic 1).
5. **Build HTTP framework** (`network/`) with SSRF protection, circuit breakers, conditional GET.
6. **Implement Greenhouse/Lever/Ashby adapters** (Epic 5) — highest yield per effort.

---

*End of Epic 0 Audit. Ready for Epic 1 implementation.*