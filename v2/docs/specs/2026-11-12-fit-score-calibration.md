# Fit-score calibration and the extension's auto-import threshold

Date: 2026-11-12
Scope: choosing the threshold that decides "auto-import" vs "show the alert"
for the browser extension.

## The question

The intended behaviour: the user clicks the extension on a job posting, the
posting is scored 0–100, and if the score is **below 80** an alert appears with
the full result (why it scored what it did, what is strong, what is missing)
and asks whether to import anyway. At 80 or above, the role imports silently.

So 80 has to mean something. This document measures what the score actually
does before we commit to it.

## Method

The real scoring engine (`computeScore` in
`src/lib/server/opportunity-search.ts`) was run over live job postings using
the real saved profile (Jeremy Guill — 135 skills, 8 work chapters, 4 target
titles, 0 contacts).

Two corpora were used, because they answer different questions:

| Corpus | n | What it represents |
|---|---|---|
| Board pool | 150 | Everything the job boards serve (Remotive, Jobicy, RemoteOK, VirtualVocations, Adzuna) |
| Target lane | 276 | Postings in the roles this profile actually targets, pulled from Adzuna with the saved target titles plus adjacent roles |

The target-lane corpus is the relevant one for the extension: the user clicks
the extension on postings they are already reading, which are postings in
their area.

## Results

### Target-lane corpus (the relevant one)

```
n=276  min=30  max=80  mean=41.5
p10=30  p25=35  p50=40  p75=48  p90=56
```

| Auto-import threshold | Auto-imports | Shows the alert |
|---|---|---|
| 50 | 21.8% | 78.2% |
| 60 | 6.9% | 93.1% |
| 70 | 1.4% | 98.6% |
| 80 | **0.4%** | **99.6%** |

**A literal threshold of 80 fires the alert on 275 of 276 realistic postings.**
It is not a gate; it is a nag screen with a button.

### Board pool (the biased one)

```
n=150  min=30  max=93  mean=60.5
p10=35  p25=43  p50=59  p75=80  p90=85
```

At 80 this corpus auto-imports 26% — which looks perfect and is an artefact:
those boards skew tech and sales, and a tech posting mentions more of the
saved skill list than an administration posting does. Choosing 80 from this
corpus would be choosing it from the wrong population.

## Why the score cannot reach 80 today

`fit = 30 + min(skillMatches, 6) × 8 + min(preferredTitleMatches, 2) × 14 + min(jobTitleMatches, 2) × 10`

- **Skill matching needs the literal skill name in the posting.** The saved
  list contains 135 entries including `Gmail`, `Reception`, `Administrative
  Support`, `Package Delivery`. Those rarely appear in a professional
  posting, so matches are scarce and the fit term stays small.
- **Title matching needs *every* token of a desired title.** "Application
  Support Analyst" needs *application* AND *support* AND *analyst* in the
  title. "IT Service Desk Analyst" and "Customer Support Specialist" — both
  plausible targets — earn nothing.
- **A thin posting is punished twice.** `description.length < 180` costs
  12 fit and 22 risk. Adzuna descriptions are routinely shorter than that.
- **Base fit is 30 with no credit for being the right kind of job.**

The consequence: `readiness` is 88 for every listing (it is driven by profile
completeness, not by the posting), so the whole score is decided by a handful
of skill hits and an all-or-nothing title test.

## Recalibration options, measured

`scripts/calibrate/score-variants.ts` replays the same corpus through
alternative formulations:

| Variant | mean | p50 | p75 | auto-import @80 | alert @80 |
|---|---|---|---|---|---|
| Current | 41.5 | 40 | 48 | 0.4% | 99.6% |
| V1 — partial title proximity + role family | 51.5 | 46 | 60 | 3.3% | 96.7% |
| V2 — rebalanced skills + title proximity + family + salary | 59.4 | 57 | 67 | 5.1% | 94.9% |

V2 moves the top of the list to the right places — `Customer Support
Specialist - Appliances` (77), `Account Support Specialist` (85),
`Application & Technical Support Specialist III` (83) — and pushes the
bottom down. But it still leaves only 5% of postings above 80.

## Recommendation

**1. Recalibrate the score so the scale is honest.** Adopt V2's structure
(skill count, *partial* title-token proximity, role-family credit, salary
target) with the thin-posting penalty applied only when nothing matched. A
number of 80 should mean "strong match", not "the only posting this month
that mentions SQL".

**2. Set the threshold from the alert rate, not from a round number.** The
question the threshold answers is "how often should this interrupt me?" —
and the answer that keeps the extension fast is roughly one interruption in
four postings.

| Scale | Threshold for a ~25% alert rate |
|---|---|
| Current scoring | ~44 |
| V2 recalibrated | ~52 |

**3. Make the threshold a setting, not a constant.** `app_settings` key
`capture.threshold`, defaulting to the calibrated value, so the user can move
it once the profile is fuller. A fuller profile (more contacts, more work
chapters, a written salary target) moves the distribution, and a hardcoded
number will drift out of calibration within weeks.

**4. Keep the `apply_first` label visible in the alert card.** It fires on
only 1.8%–4% of postings, so it is too strict to be the gate, but it is a
useful "this one is worth your time" signal.

## Open questions

- The target-lane corpus is a proxy for "postings the user browses". Once the
  extension is live, the honest corpus is the user's own capture history —
  re-run the calibration against `job_discoveries` rows the extension created.
- Contacts are 0 in this profile, so the `network_first` label and the
  "you already know someone here" reason can never fire. If the user adds
  contacts, fit and the alert content both improve.
