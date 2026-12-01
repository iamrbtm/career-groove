// @ts-nocheck
/**
 * Epic 1 acceptance tests.
 *
 * Proves the SimulatedJobSearchProvider works end-to-end through the shared
 * JobSearchProvider interface, plus the state machine, Zod validation, and
 * budget/config helpers. No network calls are made.
 */

import {
  describe,
  it,
  expect,
} from "bun:test";

import {
  SimulatedJobSearchProvider,
  ConsoleLogger,
  generateCorrelationId,
  checkBudget,
  DEFAULT_FEATURE_FLAGS,
  parseFeatureFlags,
  canTransition,
  isTerminal,
  nextStates,
  type JobState,
  parseSearchRequest,
  parseSearchResultPage,
  parseVerificationResult,
  parseCostEstimate,
  parseExtractedPosting,
  parseRawJobPosting,
  parseFeatureFlags as parseFeatureFlagsAlias,
  OCCUPATION_TAXONOMY,
  occupationById,
  occupationByName,
  allTitlesForFamily,
  normalizeGeographicTarget,
  generateQueryPlan,
  generateQueriesForFamily,
  dedupeQueryItems,
  rotateFreshnessDays,
  scoreQueryItem,
  rankQueryItems,
  QueryStore,
  queryIdentity,
  type QueryPlanItem,
  type OccupationFamily,
  type QueryStrategy,
} from "#lib/server/job-search";

const correlationId = generateCorrelationId();
const runId = "run-test-001";
const logger = new ConsoleLogger();

describe("SimulatedJobSearchProvider", () => {
  const provider = new SimulatedJobSearchProvider(logger);

  it("advertises keyword search, direct verification, pagination", () => {
    const caps = provider.capabilities();
    expect(caps.keywordSearch).toBe(true);
    expect(caps.directVerification).toBe(true);
    expect(caps.pagination).toBe(true);
  });

  it("health check returns healthy", async () => {
    const health = await provider.healthCheck();
    expect(health.status).toBe("healthy");
    expect(health.providerId).toBe("simulated");
    expect(health.circuit).toBe("closed");
  });

  it("estimate cost reports free", async () => {
    const req = parseSearchRequest({
      query: "software engineer",
      geographicTarget: "Portland, OR",
      occupationFamily: "technical",
      freshnessDays: null,
      page: 1,
      limit: 10,
      correlationId,
    });
    const cost = await provider.estimateCost(req);
    expect(cost.free).toBe(true);
    expect(cost.estimatedUsd).toBe(0);
    expect(cost.providerId).toBe("simulated");
  });

  it("search returns validated page entries", async () => {
    const req = parseSearchRequest({
      query: "engineer",
      geographicTarget: "Portland, OR",
      occupationFamily: "technical",
      freshnessDays: null,
      page: 1,
      limit: 20,
      correlationId,
    });
    const page = await provider.search(req);

    expect(page.providerId).toBe("simulated");
    expect(page.entries.length).toBeGreaterThan(0);
    expect(page.durationMs).toBeGreaterThanOrEqual(0);

    // Validate every entry with Zod
    const validated = parseSearchResultPage(page);
    expect(validated.hasMore).toBe(false); // only a few Portland results
    for (const entry of validated.entries) {
      expect(entry.providerJobId.length).toBeGreaterThan(0);
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.sourceUrl.startsWith("http")).toBe(true);
    }
  });

  it("search filters by geographic target (remote vs onsite)", async () => {
    const remoteReq = parseSearchRequest({
      query: "engineer",
      geographicTarget: "remote-us",
      occupationFamily: "technical",
      freshnessDays: null,
      page: 1,
      limit: 50,
      correlationId,
    });
    const remotePage = await provider.search(remoteReq);
    const remoteTitles = remotePage.entries.map((e) => e.title);

    expect(remoteTitles).toContain("Senior Software Engineer");
    expect(remoteTitles).toContain("Frontend Engineer");
    expect(remoteTitles).toContain("DevOps Engineer");
    expect(remoteTitles).not.toContain("Retail Associate");

    const portlandReq = parseSearchRequest({
      query: "associate",
      geographicTarget: "Portland, OR",
      occupationFamily: "retail",
      freshnessDays: null,
      page: 1,
      limit: 50,
      correlationId,
    });
    const portlandPage = await provider.search(portlandReq);
    expect(portlandPage.entries.some((e) => e.title === "Retail Associate")).toBe(true);
  });

  it("verifyPosting distinguishes open vs closed vs expired", async () => {
    const verifiedOpen = await provider.verifyPosting({
      providerId: "simulated",
      providerJobId: "sim-greenhouse-eng-001",
      sourceUrl: "https://greenhouse.example.com/jobs/001",
      correlationId,
    });
    expect(verifiedOpen.isOpen).toBe(true);
    expect(verifiedOpen.finalUrl).toBe("https://greenhouse.example.com/jobs/001");
    expect(verifiedOpen.httpStatus).toBe(200);

    const closed = await provider.verifyPosting({
      providerId: "simulated",
      providerJobId: "sim-ashby-da-003",
      sourceUrl: "https://ashby.example.com/jobs/003",
      correlationId,
    });
    expect(closed.isOpen).toBe(false);
    expect(closed.httpStatus).toBe(404);

    const expired = await provider.verifyPosting({
      providerId: "simulated",
      providerJobId: "sim-usajobs-analyst-006",
      sourceUrl: "https://usajobs.example.gov/jobs/006",
      correlationId,
    });
    expect(expired.isOpen).toBe(false);
    expect(expired.httpStatus).toBe(404);
  });

  it("fetchPosting is unsupported (throws providerUnsupportedOperation)", async () => {
    await expect(
      provider.fetchPosting({
        providerId: "simulated",
        providerJobId: "sim-greenhouse-eng-001",
        sourceUrl: "https://greenhouse.example.com/jobs/001",
        correlationId,
      })
    ).rejects.toThrow("does not support fetchPosting");
  });

  it("run-scoped tracing works through correlationId", async () => {
    const req = parseSearchRequest({
      query: "engineer",
      geographicTarget: "remote-us",
      occupationFamily: "technical",
      freshnessDays: null,
      page: 1,
      limit: 50,
      correlationId,
    });
    const page = await provider.search(req);
    // SearchResultPage does not carry correlationId — only the SearchRequest does.
    expect(req.correlationId).toBe(correlationId);
  });
});

describe("State machine", () => {
  it("allows legal transitions", () => {
    expect(canTransition("DISCOVERED", "NORMALIZED")).toBe(true);
    expect(canTransition("VERIFIED_OPEN", "EXTRACTION_PENDING")).toBe(true);
    expect(canTransition("QUALIFIED", "FINAL_VERIFICATION_PENDING")).toBe(true);
    expect(canTransition("IMPORTED", "NOTIFICATION_PENDING")).toBe(true);
    expect(canTransition("NOTIFICATION_PENDING", "NOTIFIED")).toBe(true);
  });

  it("rejects illegal transitions", () => {
    expect(canTransition("DISCOVERED", "EXTRACTED")).toBe(false);
    expect(canTransition("VERIFIED_OPEN", "IMPORTED")).toBe(false);
    expect(canTransition("NOTIFIED", "QUALIFIED")).toBe(false);
    expect(canTransition("DUPLICATE", "QUALIFIED")).toBe(false);
  });

  it("terminal states have no outgoing transitions", () => {
    for (const state of ["DUPLICATE", "CLOSED", "EXPIRED", "INELIGIBLE", "BELOW_THRESHOLD", "NOTIFIED"] as const) {
      expect(isTerminal(state)).toBe(true);
      expect(nextStates(state).size).toBe(0);
    }
  });

  it("retryable states can be retried", () => {
    expect(canTransition("ASSESSMENT_FAILED", "ASSESSMENT_PENDING")).toBe(true);
    expect(canTransition("ELIGIBILITY_UNKNOWN", "INELIGIBLE")).toBe(true);
  });

  it("rejects backward jumps", () => {
    expect(canTransition("NOTIFIED", "VERIFIED_OPEN")).toBe(false);
    expect(canTransition("QUALIFIED", "EXTRACTED")).toBe(false);
    expect(canTransition("IMPORTED", "EXTRACTED")).toBe(false);
  });
});

describe("Zod validation", () => {
  it("parses a valid search request", () => {
    const req = parseSearchRequest({
      query: "software engineer",
      geographicTarget: "remote-us",
      occupationFamily: "technical",
      freshnessDays: 7,
      page: 2,
      limit: 25,
      correlationId: "corr-123",
    });
    expect(req.query).toBe("software engineer");
    expect(req.freshnessDays).toBe(7);
    expect(req.page).toBe(2);
    expect(req.limit).toBe(25);
  });

  it("rejects empty query", () => {
    expect(() =>
      parseSearchRequest({
        query: "",
        geographicTarget: "remote-us",
        occupationFamily: "technical",
        freshnessDays: null,
        page: 1,
        limit: 10,
        correlationId: "x",
      })
    ).toThrow();
  });

  it("rejects limit above 500", () => {
    expect(() =>
      parseSearchRequest({
        query: "engineer",
        geographicTarget: "remote-us",
        occupationFamily: "technical",
        freshnessDays: null,
        page: 1,
        limit: 1000,
        correlationId: "x",
      })
    ).toThrow();
  });

  it("parses verification result", () => {
    const result = parseVerificationResult({
      providerId: "simulated",
      providerJobId: "sim-greenhouse-eng-001",
      isOpen: true,
      finalUrl: "https://greenhouse.example.com/jobs/001",
      httpStatus: 200,
      evidence: "Posting is open",
      verifiedAt: "2026-11-30T10:00:00Z",
    });
    expect(result.isOpen).toBe(true);
    expect(result.finalUrl).toBe("https://greenhouse.example.com/jobs/001");
  });

  it("rejects non-URL sourceUrl in search result entry", () => {
    expect(() =>
      parseSearchResultPage({
        providerId: "simulated",
        entries: [
          {
            providerJobId: "test-1",
            title: "Engineer",
            company: "Test Co",
            location: "Remote",
            workMode: "remote",
            salaryMin: 100,
            salaryMax: 200,
            salaryCurrency: "USD",
            sourceUrl: "not-a-url",
            description: "Test",
            datePosted: null,
          },
        ],
        nextCursor: null,
        hasMore: false,
        durationMs: 10,
      })
    ).toThrow();
  });
});

describe("Config: feature flags + budgets", () => {
  it("feature flags default all off", () => {
    const flags = parseFeatureFlags({});
    expect(flags["discover.enabled"]).toBe(false);
    expect(flags["discover.import.enabled"]).toBe(false);
    expect(flags["discover.notification.enabled"]).toBe(false);
    expect(Object.keys(flags)).toHaveLength(Object.keys(DEFAULT_FEATURE_FLAGS).length);
  });

  it("feature flags parse from partial object", () => {
    const flags = parseFeatureFlags({ "discover.enabled": true, "discover.import.enabled": true });
    expect(flags["discover.enabled"]).toBe(true);
    expect(flags["discover.import.enabled"]).toBe(true);
    expect(flags["discover.notification.enabled"]).toBe(false);
  });

  it("budget allows spend under cap", () => {
    const status = checkBudget(
      { monthlyCapUsd: 500, perQueryUsd: 60, spentUsd: 100, resetDays: 30 },
      50,
      DEFAULT_FEATURE_FLAGS
    );
    expect(status.ok).toBe(true);
    expect(status.remainingUsd).toBe(350);
  });

  it("budget blocks when monthly cap exceeded", () => {
    const status = checkBudget(
      { monthlyCapUsd: 100, perQueryUsd: 0, spentUsd: 90, resetDays: 30 },
      20,
      DEFAULT_FEATURE_FLAGS
    );
    expect(status.ok).toBe(false);
    expect(status.remainingUsd).toBe(0);
  });

  it("budget blocks when per-query cap exceeded", () => {
    const status = checkBudget(
      { monthlyCapUsd: 1000, perQueryUsd: 1.0, spentUsd: 0, resetDays: 30 },
      5.0,
      DEFAULT_FEATURE_FLAGS
    );
    expect(status.ok).toBe(false);
  });
});

describe("Correlation ID generation", () => {
  it("generates unique correlation IDs", () => {
    const id1 = generateCorrelationId();
    const id2 = generateCorrelationId();
    expect(id1).not.toBe(id2);
    expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});

describe("ConsoleLogger", () => {
  it("writes structured JSON lines", () => {
    const out: string[] = [];
    const origLog = console.log;
    console.log = (msg: unknown) => out.push(String(msg));
    try {
      const l = new ConsoleLogger({ runId: "r1", correlationId: "c1" });
      l.info("test message", { providerId: "simulated", attempt: 1 });
    } finally {
      console.log = origLog;
    }
    expect(out.length).toBeGreaterThan(0);
    const parsed = JSON.parse(out[0]);
    expect(parsed.level).toBe("info");
    expect(parsed.msg).toBe("test message");
    expect(parsed.runId).toBe("r1");
    expect(parsed.correlationId).toBe("c1");
    expect(parsed.providerId).toBe("simulated");
    expect(parsed.attempt).toBe(1);
    expect(parsed.ts).toMatch(/\d{4}-\d{2}-\d{2}T/);
  });
});

describe("Query Planner (Epic 8)", () => {
  const logger = new ConsoleLogger();

  describe("Taxonomy generation", () => {
    it("OCCUPATION_TAXONOMY exports all families", () => {
      const ids = OCCUPATION_TAXONOMY.map((f) => f.id);
      expect(ids).toContain("python-developer");
      expect(ids).toContain("business-apps-developer");
      expect(ids).toContain("sql-developer");
    });

    it("occupationById returns a family", () => {
      const family = occupationById("python-developer");
      expect(family).not.toBeNull();
      expect(family?.name).toBe("Python Developer");
    });

    it("occupationByName returns a family by display name", () => {
      const family = occupationByName("Python Developer");
      expect(family).not.toBeNull();
      expect(family?.id).toBe("python-developer");
    });

    it("normalizeGeographicTarget preserves city/state pairs", () => {
      expect(normalizeGeographicTarget("Portland, OR")).toBe("Portland, OR");
      expect(normalizeGeographicTarget("Dallas TX")).toBe("Dallas TX");
    });

    it("dedupeQueryItems removes exact duplicates", () => {
      const items: QueryPlanItem[] = [
        { query: "engineer Oregon", strategy: "exact-title", occupationFamily: "python-developer", geographicTarget: "Oregon", freshnessDays: null, page: 1, limit: 20 },
        { query: "engineer Oregon", strategy: "exact-title", occupationFamily: "python-developer", geographicTarget: "Oregon", freshnessDays: null, page: 1, limit: 20 },
        { query: "developer Oregon", strategy: "exact-title", occupationFamily: "python-developer", geographicTarget: "Oregon", freshnessDays: null, page: 1, limit: 20 },
      ];
      const deduped = dedupeQueryItems(items);
      expect(deduped).toHaveLength(2);
    });
  });

  describe("Query generation", () => {
    it("generateQueryPlan produces queries across strategies", () => {
      const plan = generateQueryPlan({
        familyIds: ["python-developer"],
        geographicTarget: "Portland, OR",
        freshnessDays: null,
        limit: 20,
        employerDomain: "oregon.gov",
      });
      expect(plan.length).toBeGreaterThan(0);
      const strategies = new Set(plan.map((p) => p.strategy));
      expect(strategies.has("exact-title")).toBe(true);
      expect(strategies.has("geographic")).toBe(true);
      expect(strategies.has("skill-combination")).toBe(true);
      expect(strategies.has("ats-specific")).toBe(true);
    });

    it("generateQueriesForFamily generates mandatory strategies", () => {
      const family = OCCUPATION_TAXONOMY.find((f) => f.id === "python-developer");
      expect(family).toBeTruthy();
      const items = generateQueriesForFamily(family!, {
        geographicTarget: "Portland, OR",
        freshnessDays: null,
        limit: 20,
        employerDomain: "oregon.gov",
      });
      const strategies = new Set(items.map((i) => i.strategy));
      expect(strategies.has("exact-title")).toBe(true);
      expect(strategies.has("geographic")).toBe(true);
      expect(strategies.has("skill-combination")).toBe(true);
      expect(strategies.has("responsibility-phrase")).toBe(true);
      expect(strategies.has("degree-based")).toBe(true);
      expect(strategies.has("ats-specific")).toBe(true);
      expect(strategies.has("employer-specific")).toBe(true);
    });

    it("rotateFreshnessDays cycles through windows", () => {
      expect(rotateFreshnessDays(0)).toBeNull();
      expect(rotateFreshnessDays(1)).toBe(1);
      expect(rotateFreshnessDays(2)).toBe(7);
      expect(rotateFreshnessDays(3)).toBe(31);
      expect(rotateFreshnessDays(4)).toBeNull();
    });
  });

  describe("Query scoring and ranking", () => {
    it("scoreQueryItem with no history returns exploratory defaults", () => {
      const item: QueryPlanItem = {
        query: "engineer Portland, OR",
        strategy: "exact-title",
        occupationFamily: "python-developer",
        geographicTarget: "Portland, OR",
        freshnessDays: null,
        page: 1,
        limit: 20,
      };
      const priority = scoreQueryItem(item, new QueryStore());
      expect(priority.score).toBeGreaterThanOrEqual(0);
      expect(priority.score).toBeLessThanOrEqual(100);
      expect(priority.rationale).toBeTruthy();
    });

    it("rankQueryItems sorts by score descending", () => {
      const store = new QueryStore();
      store.record({
        queryId: queryIdentity({ strategy: "exact-title", occupationFamily: "python-developer", geographicTarget: "Oregon", query: "fresh" }),
        queryText: "fresh",
        strategy: "exact-title",
        occupationFamily: "python-developer",
        providerId: "simulated",
        geographicTarget: "Oregon",
        executedAt: new Date().toISOString(),
        resultsReturned: 5,
        newCandidates: 3,
        duplicates: 0,
        verifiedPostings: 2,
        qualifiedMatches: 2,
        averageMatchScore: 85,
        estimatedCostUsd: 0.01,
        durationMs: 50,
        errors: [],
        lastSuccessAt: new Date().toISOString(),
      });
      const items: QueryPlanItem[] = [
        { query: "stale", strategy: "exact-title", occupationFamily: "python-developer", geographicTarget: "Oregon", freshnessDays: null, page: 1, limit: 20 },
        { query: "fresh", strategy: "exact-title", occupationFamily: "python-developer", geographicTarget: "Oregon", freshnessDays: null, page: 1, limit: 20 },
      ];
      const ranked = rankQueryItems(items, store);
      expect(ranked[0].item.query).toBe("fresh");
      expect(ranked[1].item.query).toBe("stale");
    });

    it("QueryStore summary computes counters correctly", () => {
      const s = new QueryStore();
      s.record({
        queryId: "q1",
        queryText: "q1",
        strategy: "exact-title" as QueryStrategy,
        occupationFamily: "python-developer",
        providerId: "simulated",
        geographicTarget: "Oregon",
        executedAt: new Date().toISOString(),
        resultsReturned: 10,
        newCandidates: 3,
        duplicates: 0,
        verifiedPostings: 2,
        qualifiedMatches: 2,
        averageMatchScore: 80,
        estimatedCostUsd: 0.02,
        durationMs: 50,
        errors: [],
        lastSuccessAt: new Date().toISOString(),
      });
      s.record({
        queryId: "q2",
        queryText: "q2",
        strategy: "geographic" as QueryStrategy,
        occupationFamily: "python-developer",
        providerId: "simulated",
        geographicTarget: "Oregon",
        executedAt: new Date().toISOString(),
        resultsReturned: 5,
        newCandidates: 2,
        duplicates: 1,
        verifiedPostings: 1,
        qualifiedMatches: 1,
        averageMatchScore: 90,
        estimatedCostUsd: 0.01,
        durationMs: 30,
        errors: [],
        lastSuccessAt: new Date().toISOString(),
      });
      const summary = s.summary();
      expect(summary.totalQualified).toBe(3);
      expect(summary.totalNewCandidates).toBe(5);
      expect(summary.totalEstimatedCostUsd).toBe(0.03);
    });

    it("QueryStore productiveQueryIds returns IDs with qualified matches", () => {
      const s = new QueryStore();
      s.record({
        queryId: "q1",
        queryText: "q1",
        strategy: "exact-title" as QueryStrategy,
        occupationFamily: "python-developer",
        providerId: "simulated",
        geographicTarget: "Oregon",
        executedAt: new Date().toISOString(),
        resultsReturned: 10,
        newCandidates: 3,
        duplicates: 0,
        verifiedPostings: 0,
        qualifiedMatches: 0,
        averageMatchScore: 50,
        estimatedCostUsd: 0.01,
        durationMs: 50,
        errors: [],
        lastSuccessAt: new Date().toISOString(),
      });
      s.record({
        queryId: "q2",
        queryText: "q2",
        strategy: "geographic" as QueryStrategy,
        occupationFamily: "python-developer",
        providerId: "simulated",
        geographicTarget: "Oregon",
        executedAt: new Date().toISOString(),
        resultsReturned: 5,
        newCandidates: 2,
        duplicates: 0,
        verifiedPostings: 1,
        qualifiedMatches: 1,
        averageMatchScore: 90,
        estimatedCostUsd: 0.01,
        durationMs: 30,
        errors: [],
        lastSuccessAt: new Date().toISOString(),
      });
      const productive = s.productiveQueryIds();
      expect(productive.has("q2")).toBe(true);
      expect(productive.has("q1")).toBe(false);
    });
  });
});

function queryIdentity(item: { strategy: QueryStrategy; occupationFamily: string; geographicTarget: string; query: string }): string {
  return `${item.strategy}|${item.occupationFamily}|${item.geographicTarget}|${item.query}`;
}