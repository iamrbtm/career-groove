# CareerGroove Job Search Engine — Production Readiness Plan

**Target:** 100% operational, zero manual steps, matches existing v2 design exactly.

---

## Current State Summary

| Component | Status | Notes |
|-----------|--------|-------|
| Backend library (Epic 1–16) | ✅ Complete | 25 tables, 12 providers, 5 workers, 37 tests passing |
| Database migrations | ✅ Complete | `v2/scripts/migrate.ts` applies `db/schema.sql` |
| API: Run management | ✅ Complete | POST/GET `/api/job-search/run` |
| Deployment module (Epic 17) | ⚠️ Partial | `dockerComposeConfig()`, `validateEnvVars()`, `migrationChecklist()` exist but not wired |
| Frontend UI (Job Discovery) | ❌ Missing | No SvelteKit pages for discovery dashboard |
| v1 ↔ v2 Integration | ❌ Missing | v2 is standalone; main app at `/app` has no link |
| Full validation (test/typecheck/build) | ⚠️ Partial | Unit tests pass; no integration/E2E |
| Documentation | ⚠️ Partial | EPIC-0-AUDIT only; no DEPLOYMENT/OPERATIONS/USER guides |

---

## 5 Workstreams to 100% Ready

### 1. Epic 17 — Production Deployment Completion
**Goal:** One-command production deploy with verified health, migrations, rollback.

| Task | Details |
|------|---------|
| 1.1 Docker worker services | Extend `docker-compose.yml` with `worker-orchestration`, `worker-discovery`, `worker-verification`, `worker-notifications` services using `bun run worker:*` commands. Separate from `app` service. |
| 1.2 Health check endpoint | Create `GET /api/job-search/health` in v2 that calls `deploymentHealthCheck()` and returns status for orchestrator/load balancer. |
| 1.3 Migration runner script | Add `scripts/deploy-migrate.ts` that: validates env → runs `db:migrate` → runs `migrationChecklist()` steps → verifies indexes → exits 0/1. Idempotent. |
| 1.4 Environment validation CLI | `bun run validate-env` script calling `validateEnvVars()` with clear output for CI/CD. |
| 1.5 Backup/restore verification | Extend `v2/scripts/backup/` to include job-search tables; add `scripts/restore-verify.ts` that restores to scratch DB and runs migration. |
| 1.6 Rollout/rollback procedure | Document in `DEPLOYMENT.md`: blue-green via Compose profiles, DB migration order, worker drain, rollback triggers. |
| 1.7 Secrets provisioning | Document required secrets (BRAVE_SEARCH_API_KEY, ENCRYPTION_KEY ≥32 chars, REDIS_HOST/PORT, AUTH_SECRET) in `.env.production.example`. |

**Acceptance:** `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d` starts app + 4 workers + redis; `/api/job-search/health` returns `{"status":"ready"}`; migration script exits 0 on fresh DB.

---

### 2. Job Discovery Frontend (SvelteKit Pages)
**Goal:** Full PWA dashboard matching existing v2 design (paper/ink palette, 3px borders, JetBrains Mono, hard shadows, card hover translate(2px,2px)).

| Route | Purpose | Key Components |
|-------|---------|----------------|
| `/job-discovery` | Overview dashboard | New qualified count, monitored employers, avg score, duplicate rate, source distribution, next/last run, degraded status banner |
| `/job-discovery/runs` | Run history table | Start/end, queries planned/completed, discovered/dup/unverified/geo-rejected/qual-rejected/qualified/imported, cost, duration, retries; manual trigger button |
| `/job-discovery/runs/[correlationId]` | Run detail | Per-provider breakdown, query list, errors, cost breakdown, timeline |
| `/job-discovery/matches` | Qualified jobs list | Filterable table: score, title, employer, location, arrangement, salary, closing date; row click → detail |
| `/job-discovery/matches/[jobId]` | Match detail | Requirement-by-requirement evidence (met/partial/not_met/unknown), geographic eligibility evidence, recommendation, original URL, fingerprint |
| `/job-discovery/preferences` | Settings wizard | Occupation families (multi-select with synonyms), editable polygon map, included/excluded cities, remote rules, employment types, salary floor, threshold, travel, industries, employer watchlists, schedule, notification prefs, AI provider, budgets |
| `/job-discovery/employers` | Employer registry | Table: name, domain, ATS, board ID, priority, scan interval, health, last scan, yield; add/edit/remove; quarantine badge |

**Design compliance checklist:**
- [ ] Colors: `--paper` `#f5efe0`, `--ink` `#10100d`, `--green` `#7cff6b`, `--rust` `#b9482e`, `--gold` `#e2ad30`, `--denim` `#244d67`, `--muted` `#625d50`
- [ ] Typography: `h1–h3` = JetBrains Mono, uppercase kickers (`letter-spacing: 0.18em`), body = system UI
- [ ] Surfaces: `.panel` (3px ink border, `box-shadow: 4px 4px 0 var(--ink)`), `.card` hover `translate(2px,2px)` shadow `2px 2px 0 var(--ink)`
- [ ] Buttons: `.btn` 42px min-height, 3px ink border, hover translate(2px,2px), primary = `--green`, danger = `#f3c4ba`
- [ ] Badges: `.badge` pill 2px ink border, state colors (lead/preparing/applied/interviewing/decision/due/soon/ok)
- [ ] Mobile: bottom nav with 5th "Tools" entry → sheet; sidebar collapsed on <880px
- [ ] Animations: 0.16–0.18s ease on hover/active; page transitions via Svelte transitions
- [ ] Accessibility: focus-visible 3px rust outline, aria labels, semantic HTML

**Acceptance:** All 7 routes render, responsive 375px–1440px, zero console errors, design token audit passes.

---

### 3. v1 ↔ v2 Integration Bridge
**Goal:** Seamless experience — user stays in main Career Groove app (Next.js at `/app`), job discovery feels native.

| Task | Details |
|------|---------|
| 3.1 Shared authentication | v2 `better-auth` reads same `AUTH_SECRET`, same cookie domain. v1 `/app/api/auth/[...nextauth]` and v2 `/signin` share session. |
| 3.2 Navigation integration | Add "Discovery" to v1 sidebar (`app/(dashboard)/layout.tsx` or equivalent) linking to v2 `/job-discovery`. |
| 3.3 API proxy layer | v1 `/api/job-discovery/*` proxies to v2 `/api/job-search/*` (or mount v2 as sub-app). Avoid CORS; same origin. |
| 3.4 Shared types package | Extract `job-search/contracts` to `@careergroove/job-search-contracts` (npm workspace) used by both v1 and v2. |
| 3.5 Unified environment | Single `.env` at repo root; both apps read `DATABASE_URL`, `REDIS_URL`, `AUTH_SECRET`, provider keys. |
| 3.6 Worker deployment | v2 workers run as separate Compose services (see 1.1); v1 unaffected. |

**Acceptance:** Signed-in user clicks "Discovery" in v1 nav → lands on v2 `/job-discovery` with session intact; API calls work; no double-login.

---

### 4. Full Validation Suite
**Goal:** Zero red in CI; confidence to deploy.

| Check | Command | Must Pass |
|-------|---------|-----------|
| Unit tests | `cd v2 && bun test` | 37+ tests ✅ |
| TypeScript strict | `cd v2 && bun x tsc --noEmit` | 0 errors |
| Svelte check | `cd v2 && bun run check` | 0 errors |
| Build | `cd v2 && bun run build` | Succeeds, outputs `build/` |
| Migration dry-run | `cd v2 && DATABASE_URL=postgresql://... bun run db:migrate` | Clean on fresh DB |
| Migration idempotent | Run twice | Second run exits 0 |
| Health endpoint | `curl /api/job-search/health` | `{"status":"ready"}` |
| Env validation | `cd v2 && bun run validate-env` | Lists missing, exits 1 if invalid |
| E2E smoke | `cd v2 && bun run smoke.sh` | All workers start, process test job |

**Acceptance:** All 9 checks pass in clean environment.

---

### 5. Documentation & Operations
**Goal:** New engineer can deploy, operate, debug without tribal knowledge.

| Doc | Location | Contents |
|-----|----------|----------|
| `DEPLOYMENT.md` | `docs/job-search/` | Prerequisites, `docker compose` commands, env vars, migration order, blue-green rollout, rollback, worker scaling |
| `OPERATIONS.md` | `docs/job-search/` | Daily ops: run schedule, health checks, budget alerts, log locations, common failures (provider 429, Redis OOM, Brave quota), runbook links |
| `USER_GUIDE.md` | `docs/job-search/` | User-facing: preferences wizard, understanding scores, geographic rules, rejected jobs, notifications, employer management |
| `ENV_SETUP.md` | `docs/job-search/` | Every env var, where to get keys (Brave, Greenhouse, etc.), minimum lengths, rotation procedure |
| `ARCHITECTURE.md` | `docs/job-search/` | Module diagram, data flow (discover→verify→extract→assess→import→notify), queue topology, state machine |

**Acceptance:** All 5 docs exist, reviewed, linked from `README.md`.

---

## Execution Order & Dependencies

```
Week 1:  1.1–1.3 (Docker workers, health endpoint, migration runner)
         2.1–2.3 (Overview + Runs + Run Detail pages)

Week 2:  2.4–2.7 (Matches, Match Detail, Preferences, Employers)
         3.1–3.3 (Auth bridge, nav link, API proxy)

Week 3:  1.4–1.7 (Env CLI, backup/restore, rollout docs, secrets)
         4.1–4.9 (All validation checks in CI)

Week 4:  5.1–5.5 (All 5 docs)
         Polish: design token audit, accessibility, mobile testing
```

**Parallelizable:** 1.x, 2.x, 3.x can run concurrently by different agents. 4.x gates deploy. 5.x can start after 1.1–1.3.

---

## Definition of Done (All Must Be True)

- [ ] `docker compose up -d` starts app + 4 workers + redis + postgres; health endpoint returns ready
- [ ] All 7 Job Discovery routes render, match design tokens exactly, work on mobile/desktop
- [ ] User navigates from v1 app to v2 discovery without re-auth
- [ ] `bun test && bun run check && bun run build && bun run db:migrate` all pass in CI
- [ ] 5 operations docs published and accurate
- [ ] Zero critical/security findings from `bug-hunter` scan
- [ ] Manual smoke: trigger run → see jobs appear in matches → open detail → see requirement evidence

---

## Risk Mitigation

| Risk | Mitigation |
|------|------------|
| v2 design tokens drift from v1 | Single `app.css` + `tailwind.config.ts` at repo root; both apps import |
| Brave API quota exceeded in tests | Use fixtures for CI; live key only in staging/prod |
| Migration fails on existing v1 DB | Test against restored production snapshot in staging first |
| Worker memory leaks | Set `--max-old-space-size=512` in Compose; monitor RSS in health check |
| Duplicate job imports | Run dedupe acceptance test (Epic 13) against concurrent imports |

---

## File Tree After Completion

```
career_groove/
├── v2/
│   ├── src/
│   │   ├── routes/
│   │   │   ├── (app)/job-discovery/
│   │   │   │   ├── +page.svelte          # Overview
│   │   │   │   ├── +page.server.ts
│   │   │   │   ├── runs/
│   │   │   │   │   ├── +page.svelte
│   │   │   │   │   ├── +page.server.ts
│   │   │   │   │   └── [correlationId]/
│   │   │   │   │       ├── +page.svelte
│   │   │   │   │       └── +page.server.ts
│   │   │   │   ├── matches/
│   │   │   │   │   ├── +page.svelte
│   │   │   │   │   ├── +page.server.ts
│   │   │   │   │   └── [jobId]/
│   │   │   │   │       ├── +page.svelte
│   │   │   │   │       └── +page.server.ts
│   │   │   │   ├── preferences/
│   │   │   │   │   ├── +page.svelte
│   │   │   │   │   └── +page.server.ts
│   │   │   │   └── employers/
│   │   │   │       ├── +page.svelte
│   │   │   │       └── +page.server.ts
│   │   │   └── api/job-search/
│   │   │       ├── health/+server.ts     # NEW
│   │   │       ├── run/...
│   │   │       └── ...
│   │   ├── lib/components/               # Shared UI (Card, Table, Badge, MapPicker, etc.)
│   │   └── scripts/
│   │       ├── validate-env.ts           # NEW
│   │       ├── deploy-migrate.ts         # NEW
│   │       ├── restore-verify.ts         # NEW
│   │       └── smoke.sh                  # EXTEND
├── docs/job-search/
│   ├── DEPLOYMENT.md                     # NEW
│   ├── OPERATIONS.md                     # NEW
│   ├── USER_GUIDE.md                     # NEW
│   ├── ENV_SETUP.md                      # NEW
│   ├── ARCHITECTURE.md                   # NEW
│   ├── EPIC-0-AUDIT.md
│   └── MASTER_DEVELOPMENT_PLAN.md
├── docker-compose.yml                    # EXTEND with 4 worker services
├── docker-compose.prod.yml               # NEW (prod overrides)
└── .env.production.example               # NEW
```

---

## Quick Start After Plan Execution

```bash
# 1. Clone & configure
cp .env.production.example .env
# Edit .env with real keys (BRAVE_SEARCH_API_KEY, ENCRYPTION_KEY≥32, etc.)

# 2. Deploy
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d

# 3. Verify
curl http://localhost:3000/api/job-search/health
# → {"status":"ready","checks":[...],"envValidation":{"valid":true}}

# 4. Use
open http://localhost:3000/job-discovery
# Click "Run Now" → watch matches appear
```

---

**Plan Status:** Ready for implementation. Each workstream is independently testable. No speculative code — all builds on existing Epic 1–16 contracts.