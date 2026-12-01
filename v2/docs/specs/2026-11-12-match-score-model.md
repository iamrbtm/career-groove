# The CareerGroove Match score: how the number gets its meaning

Date: 2026-11-12
Status: proposed
Supersedes: the `fit` score in `src/lib/server/opportunity-search.ts` (referred to
below as **the legacy score**).

---

## 1. What this score has to do

> A number out of 100 where 100 means you match the job perfectly. A 40 means
> "I am not a good fit for this position". An 88 means "I may have a chance".
> The strengths and gaps must give the reason each time. The number must be
> quantifiable, explainable every time it is reached, and it must move when the
> user's profile moves.

That is the whole requirement. The rest of this document is how to get there.

### 1.1 The one sentence that defines the number

> **Match = of everything this posting asks for, how much can this person show
> evidence for?**

Two consequences follow, and they are the entire design:

- **Every component is a ratio against the posting's own requirement** — never a
  count against the user's inventory. A posting that asks for 4 skills is
  scored on those 4 skills. If it asks for 12, it is scored on those 12. The
  user having 135 skills must not help or hurt a posting that asks for 4.
- **Every point must be traceable to a specific profile fact** — a named skill,
  a dated work chapter, a credential, a stated preference. No points for
  vibes, no points for "has a resume".

### 1.2 Why the legacy score cannot be saved

The legacy score is `30 + min(skillHits,6)×8 + min(titleHits,2)×14 +
min(jobTitleHits,2)×10`. Measured against 276 live postings in this user's
target lane:

```
mean 41.5   p50 40   p75 48   p90 56   max 80
```

Four defects, all visible in the data:

| Defect | Effect |
|---|---|
| Title credit requires *every* token of a desired title | "Application Support Analyst" needs *application* + *support* + *analyst*. "IT Service Desk Analyst" scores zero title credit. |
| Skill credit needs the literal skill string in the posting | The saved list contains `Gmail`, `Reception`, `Package Delivery` — these never appear in a professional posting, so the biggest component of the score is close to dead. |
| Skill credit is measured against the user's inventory, not the posting's needs | A user with 135 skills and a posting with 4 requirements are not comparable. |
| A thin posting is punished twice (`description.length < 180` → −12 fit, +22 risk) | Adzuna descriptions routinely trip this, so real postings get scored as if they were low quality. |

Net effect: at the proposed threshold of 80 the legacy score auto-imports
**0.4%** of realistic postings. The alert would fire on 275 of 276. A number
that cannot reach 80 on a good job cannot be trusted to say 40 on a bad one.

---

## 2. The model

### 2.1 Shape

```
Match = 25·RoleFit + 30·SkillCoverage + 20·Experience + 10·Credentials + 15·Practical
        − penalties
```

Each component returns a **percentage (0–1)** of what the posting asked for.
The weights convert percentages into points. The result is clamped to 0–100.

| Component | Weight | Question it answers |
|---|---|---|
| Role fit | 25 | Is this the kind of job they are aiming at? |
| Skill coverage | 30 | Do they have the skills it asks for — and can they prove it? |
| Experience depth | 20 | Do they have the depth and seniority it asks for? |
| Credentials & education | 10 | Do they have the paperwork? |
| Practical fit | 15 | Will the practical terms work — pay, arrangement, type? |
| Penalties | −0 to −20 | Are there disqualifiers or deal-breakers? |

### 2.2 Component 1 — Role fit (25)

| Sub-signal | Points | Rule |
|---|---|---|
| Title proximity | 0–12 | Best score across the user's desired titles: token overlap, with a role-family synonym map (`support` ↔ `service desk` ↔ `help desk` ↔ `technical support`; `analyst` ↔ `specialist` ↔ `coordinator`; `implementation` ↔ `deployment` ↔ `onboarding` ↔ `solutions consultant`). Partial credit for 2 of 3 tokens. |
| Role family | 0–5 | The posting title's family vs. the families of the desired titles. "Customer Support Specialist" is family `support`; it matches `Application Support Specialist`. |
| Work mode | 0–4 | Remote / hybrid / on-site vs. the user's stated `work_modes`. Unknown posting mode = half credit, not zero. |
| Location | 0–4 | Posting location vs. `location_preference` + residences. Remote postings pass automatically. |

### 2.3 Component 2 — Skill coverage (30) — the core

This is where the legacy model fails worst, so it gets the most care.

**Step 1 — the posting's requirements are extracted, not guessed.** Each posting
yields two lists: `requiredSkills` (from a Requirements / Qualifications /
"Must have" section) and `preferredSkills` (from "Nice to have" / "Preferred" /
"Bonus" / "Plus"). If the posting has no such sections, all detected skills are
treated as required.

**Step 2 — each required skill is resolved against the user's skills**, with
alias matching (`SQL` ↔ `PostgreSQL` ↔ `database`; `Excel reporting` ↔
`Microsoft Excel`; `ServiceNow` ↔ `ITSM`).

**Step 3 — evidence strength weights the credit.** A skill the user merely
listed is a claim; a skill attached to a dated work chapter with highlights is
proof. This user's profile already carries that structure: 135 skills, 16 work
chapters, 110 skill↔chapter links, and each chapter has `highlights` bullets
and a `dayToDay` narrative.

| Evidence | Credit |
|---|---|
| Skill linked to a work chapter (has highlights / day-to-day) | 1.0 |
| Skill listed, no chapter link | 0.6 |
| Skill implied by a category the user demonstrably has | 0.3 |
| Not held | 0 |

**Step 4 — coverage is a ratio.**

```
requiredCoverage  = Σ weight(required skill) × evidence(user)  /  Σ weight(required skill)
preferredCoverage = Σ weight(preferred skill) × evidence(user) /  Σ weight(preferred skill)
skillComponent    = 30 × (0.75·requiredCoverage + 0.25·preferredCoverage)
```

Required skills are worth 3× preferred ones. **A posting with no detectable
skill requirements scores full marks here** — and the UI says so ("this posting
doesn't list specific skills, so skill coverage could not be verified"). That
honesty matters more than a number.

**Step 5 — the missing list is the output.** The gap text is generated from the
same arithmetic that produced the score: "You have 6 of 9 required skills.
Missing: Salesforce, ServiceNow, VBA. Partial: SQL (Database Design instead)."

### 2.4 Component 3 — Experience depth (20)

| Sub-signal | Points | Rule |
|---|---|---|
| Years | 0–8 | Relevant years vs. the posting's stated minimum ("5+ years"). Ratio `userYears / requiredYears`, capped at 1.0. If the posting states no minimum, fall back to the median of the user's target roles and say so. |
| Seniority alignment | 0–6 | Posting seniority vs. the user's demonstrated level. "Senior"/"Lead"/"Manager" vs. a history of coordinator/assistant/specialist → partial credit, with the gap named. |
| Domain adjacency | 0–6 | Industry overlap between the posting and the user's 16 target industries, plus employer adjacency (Apple, a university, a bank, a print business → transferable evidence for support roles). |

**Relevant years** are computed from the work history, not from a flat total:
the user's 22-year span contains 4 years of customer-facing tech work (Apple
Family Room Specialist, 2014–2017), a front-desk support role with a custom
software build (2025–), and 9 years of customer service / accounts / office
operations. The model must see the *target-family* years and the *transferable*
years, not "22 years" and not "0 years".

### 2.5 Component 4 — Credentials & education (10)

| Sub-signal | Points |
|---|---|
| Degree requirement met | 0–6 — this user holds a Bachelor's in Information Systems and an Associate in Computer Information Systems |
| Named certifications / licences | 0–4 |

### 2.6 Component 5 — Practical fit (15)

| Sub-signal | Points | Rule |
|---|---|---|
| Pay | 0–8 | Posting band vs. the $65,000 target. At or above target = full; below = scaled down. Missing salary = half credit, flagged. |
| Employment type | 0–4 | Full-time, contract, permanent |
| Practical terms | 0–3 | Remote, travel, hours, benefits mentioned |

### 2.7 Penalties (subtract, floor at 0)

| Penalty | Points | Trigger |
|---|---|---|
| Red flags | −15 | Unpaid, commission-only, "training fee", crypto/Telegram asks — the existing `redFlagTerms` list |
| Cannot evaluate | −5 | The posting body is too thin to read any requirements from |
| Contradiction | −10 | The posting explicitly contradicts a stated preference (e.g. on-site only when only remote is acceptable) |

### 2.8 The bands

| Band | Range | Plain reading |
|---|---|---|
| Excellent match | 85–100 | Apply now — this is a very good fit |
| Strong match | 70–84 | Worth your time |
| Partial match | 55–69 | Stretch, but doable |
| Weak match | 40–54 | Be careful here |
| Poor match | 0–39 | Likely a no |

This is the mapping the product needs: **40 reads as "I am not a good fit for
this position" and 88 reads as "I may have a chance"** — and because the bands
are fixed, the number and the sentence can never contradict each other.

### 2.9 The summary line

Every score ships with one sentence, generated from the components:

> **62/100 — Partial match.** You cover 6 of 9 required skills and have 18
> months of adjacent support work, but this posting wants 5+ years in
> application support and lists Salesforce and ServiceNow, which your profile
> does not show.

---

## 3. The two inputs the score depends on

### 3.1 The profile snapshot — what makes the number fluid

Every capture builds a fresh snapshot from the database:

```
ProfileSnapshot {
  skills:     [{ name, category, proficiency, evidenceChapters[], evidenceStrength }]
  experience: [{ family, title, company, from, to, months, industries, relevance }]
  totals:     { totalYears, yearsByFamily, targetFamilyYears, transferableYears, maxSeniority }
  credentials:[{ kind, name, issuer }]
  preferences:{ desiredTitles, workModes, salaryTarget, locationPreference, industries }
  contacts:   [{ name, company }]
  documents:  [{ kind, title }]        // used by readiness, NOT by fit — see §6
}
```

**The number moves when the profile moves, automatically** — add a skill, link
it to a work chapter, add a chapter, change a desired title, raise the salary
target, add a contact, and the next capture reflects it. There is no separate
"recalculate" step, because the score is never stored as a constant: it is
recomputed from the snapshot at capture time and stored *with its inputs*.

**Performance**: the snapshot is assembled from 5 indexed queries (the legacy
`loadTrackerContext` shape). Cache it for 5 minutes and invalidate on any
profile write, so a capture stays in the tens of milliseconds.

### 3.2 The posting facts — what makes the number reproducible

```
PostingFacts {
  title, company, location, workMode, salaryMin, salaryMax, seniority, minYears,
  requiredSkills[], preferredSkills[], industry, employmentType,
  applyInstructions[], screeningQuestions[], descriptionText
}
```

Extraction is two-stage:

1. **Deterministic rules first** — v1's `lib/job-post-parser.ts` is the base
   (salary bands, location patterns, section splitting, red flags) and needs
   extending with required-vs-preferred separation and a years-of-experience
   extractor.
2. **AI assist for what rules cannot get** — the `requiredSkills`,
   `preferredSkills`, `minYears` and `seniority` fields. The provider is
   already configured in `app_settings` (`ai.provider`, `ai.model`, `ai.apiKey`
   are set) and a live test against a sample posting returns correct JSON.

**Reproducibility rule:** the extracted facts are **cached per posting URL**
(hash of canonical URL + content fingerprint). The same posting always yields
the same facts, so the same posting always yields the same score. The AI is
allowed to be variable; the cache is not. The facts are also **shown in the
card** ("What we read from this posting"), so a bad extraction is visible and
correctable rather than silently baked into a number.

---

## 4. Explainability contract

The score is not a number the user has to trust. Every score carries its own
arithmetic:

```jsonc
{
  "total": 62,
  "band": "partial_match",
  "version": "match-v1",
  "components": [
    { "key": "role_fit",       "label": "Role fit",          "earned": 18.5, "max": 25, "detail": "..." },
    { "key": "skill_coverage", "label": "Skill coverage",    "earned": 20.0, "max": 30, "detail": "6 of 9 required skills" },
    { "key": "experience",     "label": "Experience",        "earned": 11.0, "max": 20, "detail": "18 months adjacent" },
    { "key": "credentials",    "label": "Credentials",       "earned":  8.0, "max": 10, "detail": "Bachelor's in Information Systems" },
    { "key": "practical",      "label": "Practical fit",     "earned":  4.5, "max": 15, "detail": "pay $55k vs $65k target" }
  ],
  "reasons": ["You cover 6 of 9 required skills", "4 years of customer-facing tech work at Apple"],
  "gaps":    ["Posting asks 5+ years application support; you have 18 months adjacent",
              "Salesforce and ServiceNow are not in your profile"],
  "improvements": ["Link SQL to a work chapter — you list Database Design",
                   "Surface your Apple Family Room role; it is customer-facing tech support"],
  "confidence": "high" | "medium" | "low"
}
```

Three rules make this real rather than decorative:

1. **Every reason and gap names its source** — the posting's words and the
   profile's facts, never a paraphrase.
2. **Every gap is actionable** — it resolves to one of: *a skill to learn*, *a
   work chapter to surface*, *a preference to revisit*. A gap the user cannot
   act on is a bug.
3. **The sum is checkable** — `Σ earned = total`, and `earned ≤ max` for every
   component. A unit test asserts the arithmetic for every fixture.

**Confidence** exists because a number without a reliability flag is a
liability. It is derived from what could be measured: were the posting's
requirements readable? Were the skill lists extractable? Was there a salary
range? A thin posting produces a low-confidence score, and the card says so.

---

## 5. Validation — how we know the number means anything

A score is only meaningful if it (a) discriminates, (b) is reproducible,
(c) is explainable, and (d) predicts something.

| # | Test | Method | Pass condition |
|---|---|---|---|
| 1 | **Arithmetic** | Unit tests on every component, golden fixtures | `Σ earned = total`; `earned ≤ max`; no NaN |
| 2 | **Determinism** | Score the same posting URL 10 times | Identical every time (facts are cached) |
| 3 | **Discrimination** | Run the model over the cached 276-posting target-lane corpus | `p10 ≈ 25`, `p50 ≈ 55–65`, `p90 ≈ 88–95`, and **15–25% above 85**. A flat distribution means the weights are wrong. |
| 4 | **Anchoring** | Hand-written fixtures: a posting that matches everything; a posting in an unrelated field; a posting asking for 10 years against 1.5 years of evidence | ≥85, ≤40, and the third one produces a named gap |
| 5 | **Explanation quality** | For 20 sampled postings, a human checks that every stated reason is true and every gap is actionable and correct | 100% of reasons true, 100% of gaps actionable |
| 6 | **Outcome validation** | Once 30+ applications exist, compute interview rate by band | Interview rate must increase monotonically with the band. If it does not, the weights change and the model version increments. |
| 7 | **Fluid behaviour** | Change one profile fact, re-score the same posting | The score moves, in the expected direction, by a sensible amount |

Test 3 already has tooling: `scripts/calibrate/targeted-corpus.ts` and
`scripts/calibrate/score-variants.ts` fetch and cache the corpus; the new
model slots in as another variant and the same script reports its distribution.

---

## 6. Decisions taken, and one deliberately refused

**Taken:**

- *Fit and readiness are separate.* "I am a great match but have no tailored
  resume" is a different problem from "I am a poor match". The legacy score
  folded `documents` into readiness and then into fit, which is why its scale
  was unreadable. The new score is **fit only**; readiness ("your resume is
  from 2019") is shown separately next to it.
- *The score is versioned.* Every stored score carries `version`. The model can
  change without rewriting history, and old scores stay explainable.
- *The score is stored with its inputs.* Components, reasons, gaps and the
  posting facts snapshot travel with the score, so any score can be re-explained
  years later.
- *Weights are configuration, not constants.* Stored in `app_settings` under
  `match.weights`, versioned. Recalibration becomes a decision, not a rewrite.

**Refused:**

- *No black-box model.* No "AI says 62". The AI may extract facts from a
  posting; it never produces the number. A number a user cannot be shown the
  arithmetic for is exactly what the user asked us to avoid.

---

## 7. Build plan

| Phase | Work | Size | Gate |
|---|---|---|---|
| **0** | This spec; agree the bands and weights | — | Signed off |
| **1** | `ProfileSnapshot` builder (`src/lib/server/match/profile.ts`) — skills with evidence, experience timeline, target-family and transferable years | ~200 lines | Snapshot reflects this profile correctly (18 months adjacent support, 22-year span, BS + Associate) |
| **2** | `PostingFacts` extractor (`src/lib/server/match/posting-facts.ts`) — deterministic rules + AI assist, cached per URL | ~250 lines | Same posting → same facts, twice |
| **3** | Scoring engine (`src/lib/server/match/score.ts`) — pure function, 5 components, penalties, reasons, gaps, improvements, confidence | ~350 lines | Unit tests green: arithmetic, determinism, anchoring |
| **4** | Calibrate: run the corpus, adjust weights, lock `match-v1` | ~1 iteration | Distribution test passes; 15–25% above 85 |
| **5** | Storage + API — `match_scores` table, `POST /api/capture`, `POST /api/capture/[id]/resolve` | ~250 lines | Capture → score → import or dismiss, end to end |
| **6** | UI — the extension's alert card (number, band, component bars, strengths, gaps, what-would-raise-this) and the score in the app's application list | ~400 lines | A 40 reads as "not a fit" and an 88 as "a real chance", out loud, every time |
| **7** | Feedback loop — outcome tracking per band, periodic recalibration | ongoing | Interview rate rises with the band |

Phases 1–4 are self-contained and testable without the extension; phase 5 is
the API the extension needs; phase 6 is the popup.

---

## 8. Open questions for the product owner

1. **Bands.** The five bands in §2.8 map "40 → not a fit" and "88 → a chance".
   Is that the reading you want, and where should the auto-import line sit —
   85 (excellent only) or 80?
2. **Weighting sanity.** 30 points to skills, 20 to experience, 25 to role, 10 to
   credentials, 15 to practical. Is the emphasis right for support and
   operations roles, where *practical* terms and *tenure* often decide?
3. **The profile's framing.** The desired titles are application-support roles;
   the work history is operations, banking, retail and customer service, with
   genuine support-adjacent evidence (Apple Family Room Specialist, a custom
   front-desk software build, Database Design, a Bachelor's in Information
   Systems). The model deliberately credits transferable evidence — but it may
   be worth adding the target roles' aliases to the work-chapter titles, or
   tagging chapters with the family they support, so the history reads in the
   user's own terms.
4. **Outcome data.** Test 6 needs real applications. Should the extension
   record the score on every capture (including skipped ones), so that
   "skipped at 38" and "imported at 88" can be compared over time?
