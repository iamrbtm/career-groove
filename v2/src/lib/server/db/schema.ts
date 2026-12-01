import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ */
/* better-auth                                                          */
/* ------------------------------------------------------------------ */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  isAdmin: boolean("is_admin").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});

/* ------------------------------------------------------------------ */
/* Career data                                                          */
/* ------------------------------------------------------------------ */

export const profiles = pgTable("profiles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name"),
  phone: text("phone"),
  linkedin: text("linkedin"),
  github: text("github"),
  portfolio: text("portfolio"),
  twitter: text("twitter"),
  website: text("website"),
  desiredTitles: jsonb("desired_titles").$type<string[]>().default([]).notNull(),
  workModes: jsonb("work_modes").$type<string[]>().default([]).notNull(),
  salaryTarget: integer("salary_target"),
  locationPreference: text("location_preference"),
  industries: jsonb("industries").$type<string[]>().default([]).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    company: text("company").notNull(),
    title: text("title").notNull(),
    location: text("location"),
    startedOn: text("started_on"),
    endedOn: text("ended_on"),
    current: boolean("current").default(false).notNull(),
    description: text("description"),
    highlights: jsonb("highlights").$type<string[]>().default([]).notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("jobs_user_idx").on(t.userId)],
);

export const residences = pgTable("residences", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  label: text("label"),
  street: text("street"),
  city: text("city"),
  region: text("region"),
  country: text("country"),
  postalCode: text("postal_code"),
  startedOn: text("started_on"),
  endedOn: text("ended_on"),
  notes: text("notes"),
});

export const credentials = pgTable("credentials", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  issuer: text("issuer"),
  issuedOn: text("issued_on"),
  expiresOn: text("expires_on"),
  url: text("url"),
  notes: text("notes"),
});

export const skills = pgTable(
  "skills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category").default("other").notNull(),
    proficiency: integer("proficiency").default(3).notNull(),
    notes: text("notes"),
  },
  (t) => [index("skills_user_idx").on(t.userId)],
);

export const jobSkills = pgTable(
  "job_skills",
  {
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.skillId] })],
);

/* ------------------------------------------------------------------ */
/* Workflow                                                             */
/* ------------------------------------------------------------------ */

export const applications = pgTable(
  "applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    company: text("company").notNull(),
    title: text("title").notNull(),
    location: text("location"),
    workMode: text("work_mode"),
    salaryMin: integer("salary_min"),
    salaryMax: integer("salary_max"),
    salaryCurrency: text("salary_currency").default("USD").notNull(),
    sourceUrl: text("source_url"),
    jobDescription: text("job_description"),
    stage: text("stage").default("lead").notNull(),
    outcome: text("outcome"),
    nextActionType: text("next_action_type"),
    nextActionDueAt: timestamp("next_action_due_at", { withTimezone: true }),
    nextActionNote: text("next_action_note"),
    fitSummary: text("fit_summary"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [index("applications_user_stage_idx").on(t.userId, t.stage)],
);

export const applicationEvents = pgTable(
  "application_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("events_user_app_idx").on(t.userId, t.applicationId, t.occurredAt)],
);

export const contacts = pgTable("contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  company: text("company"),
  role: text("role"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const applicationContacts = pgTable(
  "application_contacts",
  {
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    relationship: text("relationship"),
    notes: text("notes"),
  },
  (t) => [primaryKey({ columns: [t.applicationId, t.contactId] })],
);

export const documents = pgTable("documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  applicationId: uuid("application_id").references(() => applications.id, {
    onDelete: "set null",
  }),
  kind: text("kind").default("resume").notNull(),
  title: text("title").notNull(),
  bodyMarkdown: text("body_markdown").default("").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const interviews = pgTable("interviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  applicationId: uuid("application_id").references(() => applications.id, {
    onDelete: "set null",
  }),
  round: text("round").default("screen").notNull(),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  location: text("location"),
  meetingUrl: text("meeting_url"),
  interviewerName: text("interviewer_name"),
  interviewerEmail: text("interviewer_email"),
  prepNotes: text("prep_notes"),
  status: text("status").default("scheduled").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const researchNotes = pgTable("research_notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  applicationId: uuid("application_id").references(() => applications.id, {
    onDelete: "set null",
  }),
  company: text("company"),
  title: text("title").notNull(),
  body: text("body").default("").notNull(),
  sourceUrl: text("source_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const followUps = pgTable("follow_ups", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  applicationId: uuid("application_id").references(() => applications.id, {
    onDelete: "cascade",
  }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
  dueAt: timestamp("due_at", { withTimezone: true }),
  status: text("status").default("draft").notNull(),
  subject: text("subject"),
  body: text("body"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const emailLog = pgTable("email_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  applicationId: uuid("application_id").references(() => applications.id, {
    onDelete: "set null",
  }),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  provider: text("provider"),
  status: text("status").default("sent").notNull(),
  error: text("error"),
  sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  valueEncrypted: text("value_encrypted").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const jobDiscoveries = pgTable(
  "job_discoveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    fingerprint: text("fingerprint").notNull(),
    title: text("title").notNull(),
    company: text("company").notNull(),
    location: text("location"),
    workMode: text("work_mode"),
    salaryMin: integer("salary_min"),
    salaryMax: integer("salary_max"),
    salaryCurrency: text("salary_currency").default("USD").notNull(),
    sourceUrl: text("source_url"),
    source: text("source"),
    summary: text("summary").default("").notNull(),
    fit: integer("fit").default(0).notNull(),
    status: text("status").default("reviewed").notNull(),
    applicationId: uuid("application_id").references(() => applications.id, {
      onDelete: "set null",
    }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("job_discoveries_user_fingerprint_key").on(t.userId, t.fingerprint),
    index("job_discoveries_user_status_idx").on(t.userId, t.status),
  ],
);

/* ------------------------------------------------------------------ */
/* Job Search Engine (Epic 2+)                                         */
/* ------------------------------------------------------------------ */

export const jobSearchPreferences = pgTable(
  "job_search_preferences",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    occupationFamilies: jsonb("occupation_families").$type<string[]>().default([]).notNull(),
    geographicPolygon: jsonb("geographic_polygon"),
    geographicTargets: jsonb("geographic_targets").$type<string[]>().default([]).notNull(),
    remoteRules: jsonb("remote_rules").$type<Record<string, unknown>>().default({}).notNull(),
    salaryTarget: integer("salary_target"),
    salaryFloor: integer("salary_floor"),
    minScoreThreshold: integer("min_score_threshold").default(70).notNull(),
    employmentTypes: jsonb("employment_types").$type<string[]>().default([]).notNull(),
    excludedEmployers: jsonb("excluded_employers").$type<string[]>().default([]).notNull(),
    includedEmployers: jsonb("included_employers").$type<string[]>().default([]).notNull(),
    watchlistEmployers: jsonb("watchlist_employers").$type<string[]>().default([]).notNull(),
    excludedCities: jsonb("excluded_cities").$type<string[]>().default([]).notNull(),
    travelWillingness: text("travel_willingness"),
    aiProvider: text("ai_provider"),
    aiModel: text("ai_model"),
    searchBudgetUsd: integer("search_budget_usd").default(500).notNull(),
    aiBudgetUsd: integer("ai_budget_usd").default(100).notNull(),
    explorationLevel: integer("exploration_level").default(1).notNull(),
    notificationSettings: jsonb("notification_settings").$type<Record<string, unknown>>().default({}).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
);

export const jobSearchSchedules = pgTable(
  "job_search_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    cronExpression: text("cron_expression"),
    timezone: text("timezone").default("America/Los_Angeles").notNull(),
    occupationFamilies: jsonb("occupation_families").$type<string[]>().default([]).notNull(),
    geographicTargets: jsonb("geographic_targets").$type<string[]>().default([]).notNull(),
    isEnabled: boolean("is_enabled").default(true).notNull(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_search_schedules_user_idx").on(t.userId), index("job_search_schedules_next_run_idx").on(t.nextRunAt)],
);

export const jobSearchRuns = pgTable(
  "job_search_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    scheduleId: uuid("schedule_id").references(() => jobSearchSchedules.id, { onDelete: "set null" }),
    correlationId: text("correlation_id").notNull(),
    status: text("status").default("queued").notNull(),
    occupationFamilies: jsonb("occupation_families").$type<string[]>().default([]).notNull(),
    geographicTargets: jsonb("geographic_targets").$type<string[]>().default([]).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    candidatesDiscovered: integer("candidates_discovered").default(0).notNull(),
    candidatesVerified: integer("candidates_verified").default(0).notNull(),
    candidatesQualified: integer("candidates_qualified").default(0).notNull(),
    candidatesImported: integer("candidates_imported").default(0).notNull(),
    estimatedCostUsd: integer("estimated_cost_usd").default(0).notNull(),
    actualCostUsd: integer("actual_cost_usd").default(0).notNull(),
    failureReason: text("failure_reason"),
    label: text("label"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("job_search_runs_user_idx").on(t.userId),
    index("job_search_runs_correlation_idx").on(t.correlationId),
    index("job_search_runs_status_idx").on(t.status),
  ],
);

export const jobSearchTasks = pgTable(
  "job_search_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => jobSearchRuns.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    status: text("status").default("pending").notNull(),
    correlationId: text("correlation_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().default({}).notNull(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    attempts: integer("attempts").default(0).notNull(),
    maxAttempts: integer("max_attempts").default(3).notNull(),
    lastError: text("last_error"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("job_search_tasks_run_idx").on(t.runId),
    index("job_search_tasks_lease_idx").on(t.leaseOwner, t.leaseExpiresAt),
    index("job_search_tasks_status_idx").on(t.status),
    index("job_search_tasks_scheduled_idx").on(t.scheduledAt),
  ],
);

export const jobSearchProviders = pgTable(
  "job_search_providers",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    type: text("type").notNull(),
    isEnabled: boolean("is_enabled").default(true).notNull(),
    config: jsonb("config").$type<Record<string, unknown>>().default({}).notNull(),
    capabilities: jsonb("capabilities").$type<Record<string, boolean>>().default({}).notNull(),
    costModel: jsonb("cost_model").$type<Record<string, unknown>>().default({}).notNull(),
    rateLimitPerMinute: integer("rate_limit_per_minute").default(60).notNull(),
    priority: integer("priority").default(100).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
);

export const jobSearchProviderHealth = pgTable(
  "job_search_provider_health",
  {
    providerId: text("provider_id")
      .primaryKey()
      .references(() => jobSearchProviders.id, { onDelete: "cascade" }),
    status: text("status").default("unknown").notNull(),
    circuit: text("circuit").default("closed").notNull(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }).defaultNow().notNull(),
    consecutiveFailures: integer("consecutive_failures").default(0).notNull(),
    lastError: text("last_error"),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
);

export const jobSearchQueries = pgTable(
  "job_search_queries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    queryText: text("query_text").notNull(),
    strategy: text("strategy").notNull(),
    occupationFamily: text("occupation_family").notNull(),
    geographicTarget: text("geographic_target").notNull(),
    providerIds: jsonb("provider_ids").$type<string[]>().default([]).notNull(),
    freshnessDays: integer("freshness_days"),
    isEnabled: boolean("is_enabled").default(true).notNull(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_search_queries_user_idx").on(t.userId)],
);

export const jobSearchQueryRuns = pgTable(
  "job_search_query_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    queryId: uuid("query_id")
      .notNull()
      .references(() => jobSearchQueries.id, { onDelete: "cascade" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => jobSearchRuns.id, { onDelete: "cascade" }),
    providerId: text("provider_id")
      .notNull()
      .references(() => jobSearchProviders.id, { onDelete: "cascade" }),
    resultsReturned: integer("results_returned").default(0).notNull(),
    newCandidates: integer("new_candidates").default(0).notNull(),
    duplicates: integer("duplicates").default(0).notNull(),
    verifiedPostings: integer("verified_postings").default(0).notNull(),
    qualifiedMatches: integer("qualified_matches").default(0).notNull(),
    averageMatchScore: integer("average_match_score"),
    costUsd: integer("cost_usd").default(0).notNull(),
    durationMs: integer("duration_ms").default(0).notNull(),
    errors: jsonb("errors").$type<string[]>().default([]).notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_search_query_runs_query_idx").on(t.queryId), index("job_search_query_runs_run_idx").on(t.runId)],
);

export const jobSearchEmployers = pgTable(
  "job_search_employers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    domain: text("domain"),
    careerUrls: jsonb("career_urls").$type<string[]>().default([]).notNull(),
    atsType: text("ats_type"),
    atsIds: jsonb("ats_ids").$type<Record<string, string>>().default({}).notNull(),
    isMonitored: boolean("is_monitored").default(true).notNull(),
    scanIntervalMinutes: integer("scan_interval_minutes").default(1440).notNull(),
    lastScannedAt: timestamp("last_scanned_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    consecutiveFailures: integer("consecutive_failures").default(0).notNull(),
    isQuarantined: boolean("is_quarantined").default(false).notNull(),
    quarantineReason: text("quarantine_reason"),
    priority: integer("priority").default(100).notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("job_search_employers_user_idx").on(t.userId),
    uniqueIndex("job_search_employers_user_name_key").on(t.userId, t.normalizedName),
  ],
);

export const jobSearchEmployerBoards = pgTable(
  "job_search_employer_boards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employerId: uuid("employer_id")
      .notNull()
      .references(() => jobSearchEmployers.id, { onDelete: "cascade" }),
    boardType: text("board_type").notNull(),
    boardId: text("board_id").notNull(),
    boardUrl: text("board_url"),
    isActive: boolean("is_active").default(true).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    lastEnumeratedAt: timestamp("last_enumerated_at", { withTimezone: true }),
    requisitionCount: integer("requisition_count").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("job_search_employer_boards_employer_idx").on(t.employerId),
    uniqueIndex("job_search_employer_boards_type_id_key").on(t.boardType, t.boardId),
  ],
);

export const jobSearchDiscoveries = pgTable(
  "job_search_discoveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => jobSearchRuns.id, { onDelete: "set null" }),
    providerId: text("provider_id").references(() => jobSearchProviders.id, { onDelete: "set null" }),
    providerJobId: text("provider_job_id").notNull(),
    title: text("title").notNull(),
    company: text("company").notNull(),
    location: text("location"),
    workMode: text("work_mode"),
    salaryMin: integer("salary_min"),
    salaryMax: integer("salary_max"),
    salaryCurrency: text("salary_currency").default("USD").notNull(),
    sourceUrl: text("source_url").notNull(),
    occupationFamily: text("occupation_family"),
    geographicTarget: text("geographic_target"),
    state: text("state").default("DISCOVERED").notNull(),
    previousState: text("previous_state"),
    transitionReason: text("transition_reason"),
    attempt: integer("attempt").default(0).notNull(),
    correlationId: text("correlation_id").notNull(),
    isRediscovery: boolean("is_rediscovery").default(false).notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("job_search_discoveries_user_idx").on(t.userId),
    index("job_search_discoveries_run_idx").on(t.runId),
    index("job_search_discoveries_state_idx").on(t.state),
    index("job_search_discoveries_correlation_idx").on(t.correlationId),
    uniqueIndex("job_search_discoveries_provider_job_key").on(t.providerId, t.providerJobId),
  ],
);

export const jobSearchSourceRefs = pgTable(
  "job_search_source_refs",
  {
    discoveryId: uuid("discovery_id")
      .notNull()
      .references(() => jobSearchDiscoveries.id, { onDelete: "cascade" }),
    providerId: text("provider_id")
      .notNull()
      .references(() => jobSearchProviders.id, { onDelete: "cascade" }),
    providerJobId: text("provider_job_id").notNull(),
    sourceUrl: text("source_url").notNull(),
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).defaultNow().notNull(),
    isPrimary: boolean("is_primary").default(false).notNull(),
    confidence: integer("confidence").default(100).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.discoveryId, t.providerId, t.providerJobId] })],
);

export const jobSearchPostingVersions = pgTable(
  "job_search_posting_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    discoveryId: uuid("discovery_id")
      .notNull()
      .references(() => jobSearchDiscoveries.id, { onDelete: "cascade" }),
    contentFingerprint: text("content_fingerprint").notNull(),
    parserVersion: text("parser_version").notNull(),
    rawDescription: text("raw_description").notNull(),
    structuredData: jsonb("structured_data").$type<Record<string, unknown>>(),
    normalizedDescription: jsonb("normalized_description").$type<Record<string, unknown>>(),
    geographicIntelligence: jsonb("geographic_intelligence").$type<Record<string, unknown>>(),
    extractedAt: timestamp("extracted_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_search_posting_versions_discovery_idx").on(t.discoveryId)],
);

export const jobSearchVerifications = pgTable(
  "job_search_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    discoveryId: uuid("discovery_id")
      .notNull()
      .references(() => jobSearchDiscoveries.id, { onDelete: "cascade" }),
    providerId: text("provider_id")
      .notNull()
      .references(() => jobSearchProviders.id, { onDelete: "cascade" }),
    isOpen: boolean("is_open").notNull(),
    finalUrl: text("final_url"),
    httpStatus: integer("http_status"),
    redirectChain: jsonb("redirect_chain").$type<string[]>().default([]).notNull(),
    evidence: text("evidence").notNull(),
    verificationMethod: text("verification_method").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).defaultNow().notNull(),
    nextVerifyAt: timestamp("next_verify_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_search_verifications_discovery_idx").on(t.discoveryId)],
);

export const jobSearchRequirements = pgTable(
  "job_search_requirements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    discoveryId: uuid("discovery_id")
      .notNull()
      .references(() => jobSearchDiscoveries.id, { onDelete: "cascade" }),
    postingVersionId: uuid("posting_version_id")
      .notNull()
      .references(() => jobSearchPostingVersions.id, { onDelete: "cascade" }),
    requirementId: text("requirement_id").notNull(),
    category: text("category").notNull(),
    importance: text("importance").notNull(),
    statement: text("statement").notNull(),
    alternatives: jsonb("alternatives").$type<Record<string, unknown>[]>().default([]).notNull(),
    sourceSection: text("source_section"),
    sourceEvidence: text("source_evidence"),
    confidence: integer("confidence").default(100).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_search_requirements_discovery_idx").on(t.discoveryId)],
);

export const candidateProfileVersions = pgTable(
  "candidate_profile_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    fingerprint: text("fingerprint").notNull(),
    skills: jsonb("skills").$type<Record<string, unknown>[]>().default([]).notNull(),
    chapters: jsonb("chapters").$type<Record<string, unknown>[]>().default([]).notNull(),
    profileData: jsonb("profile_data").$type<Record<string, unknown>>().default({}).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("candidate_profile_versions_user_idx").on(t.userId),
    uniqueIndex("candidate_profile_versions_user_version_key").on(t.userId, t.version),
  ],
);

export const jobMatchAssessments = pgTable(
  "job_match_assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    discoveryId: uuid("discovery_id")
      .notNull()
      .references(() => jobSearchDiscoveries.id, { onDelete: "cascade" }),
    profileVersionId: uuid("profile_version_id")
      .notNull()
      .references(() => candidateProfileVersions.id, { onDelete: "cascade" }),
    correlationId: text("correlation_id").notNull(),
    overallScore: integer("overall_score").notNull(),
    mandatoryMet: boolean("mandatory_met").notNull(),
    allMandatoryMet: boolean("all_mandatory_met").notNull(),
    meetsThreshold: boolean("meets_threshold").notNull(),
    status: text("status").notNull(),
    recommendation: text("recommendation").notNull(),
    rationale: text("rationale").notNull(),
    mandatoryCount: integer("mandatory_count").default(0).notNull(),
    mandatoryMetCount: integer("mandatory_met_count").default(0).notNull(),
    aiProvider: text("ai_provider"),
    aiModel: text("ai_model"),
    scoringPolicyVersion: text("scoring_policy_version"),
    assessedAt: timestamp("assessed_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("job_match_assessments_user_idx").on(t.userId),
    index("job_match_assessments_discovery_idx").on(t.discoveryId),
    index("job_match_assessments_status_idx").on(t.status),
  ],
);

export const jobMatchRequirementResults = pgTable(
  "job_match_requirement_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assessmentId: uuid("assessment_id")
      .notNull()
      .references(() => jobMatchAssessments.id, { onDelete: "cascade" }),
    requirementId: text("requirement_id").notNull(),
    category: text("category").notNull(),
    importance: text("importance").notNull(),
    status: text("status").notNull(),
    evidence: jsonb("evidence").$type<string[]>().default([]).notNull(),
    confidence: integer("confidence").default(100).notNull(),
    isMandatory: boolean("is_mandatory").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_match_requirement_results_assessment_idx").on(t.assessmentId)],
);

export const jobSearchRejections = pgTable(
  "job_search_rejections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    discoveryId: uuid("discovery_id").references(() => jobSearchDiscoveries.id, { onDelete: "set null" }),
    providerId: text("provider_id"),
    providerJobId: text("provider_job_id"),
    sourceUrl: text("source_url"),
    title: text("title"),
    company: text("company"),
    reason: text("reason").notNull(),
    reasonCode: text("reason_code").notNull(),
    state: text("state").notNull(),
    evidence: jsonb("evidence").$type<Record<string, unknown>>().default({}).notNull(),
    correlationId: text("correlation_id"),
    runId: uuid("run_id").references(() => jobSearchRuns.id, { onDelete: "set null" }),
    isQuarantined: boolean("is_quarantined").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_search_rejections_user_idx").on(t.userId), index("job_search_rejections_reason_idx").on(t.reasonCode)],
);

export const jobSearchCostEvents = pgTable(
  "job_search_cost_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => jobSearchRuns.id, { onDelete: "set null" }),
    providerId: text("provider_id").references(() => jobSearchProviders.id, { onDelete: "set null" }),
    eventType: text("event_type").notNull(),
    amountUsd: integer("amount_usd").notNull(),
    currency: text("currency").default("USD").notNull(),
    description: text("description"),
    reservationId: text("reservation_id"),
    correlationId: text("correlation_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_search_cost_events_user_idx").on(t.userId), index("job_search_cost_events_run_idx").on(t.runId)],
);

export const jobSearchNotificationOutbox = pgTable(
  "job_search_notification_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => jobSearchRuns.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    recipient: text("recipient").notNull(),
    applicationIds: jsonb("application_ids").$type<string[]>().default([]).notNull(),
    discoveryIds: jsonb("discovery_ids").$type<string[]>().default([]).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("job_search_notification_outbox_user_idx").on(t.userId),
    index("job_search_notification_outbox_status_idx").on(t.status),
    uniqueIndex("job_search_notification_outbox_idempotency_key").on(t.idempotencyKey),
  ],
);

export const jobSearchAuditEvents = pgTable(
  "job_search_audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    oldState: jsonb("old_state").$type<Record<string, unknown>>(),
    newState: jsonb("new_state").$type<Record<string, unknown>>(),
    correlationId: text("correlation_id"),
    runId: uuid("run_id").references(() => jobSearchRuns.id, { onDelete: "set null" }),
    actor: text("actor").default("system").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_search_audit_events_user_idx").on(t.userId), index("job_search_audit_events_entity_idx").on(t.entityType, t.entityId)],
);

export const jobSearchBenchmarks = pgTable(
  "job_search_benchmarks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    referenceRunId: uuid("reference_run_id").references(() => jobSearchRuns.id, { onDelete: "set null" }),
    candidateRunId: uuid("candidate_run_id").references(() => jobSearchRuns.id, { onDelete: "set null" }),
    referenceSource: text("reference_source").notNull(),
    comparisonWindowStart: timestamp("comparison_window_start", { withTimezone: true }).notNull(),
    comparisonWindowEnd: timestamp("comparison_window_end", { withTimezone: true }).notNull(),
    qualifiedReferenceJobs: integer("qualified_reference_jobs").default(0).notNull(),
    qualifiedCandidateJobs: integer("qualified_candidate_jobs").default(0).notNull(),
    coveragePct: integer("coverage_pct").default(0).notNull(),
    uniqueDiscoveries: integer("unique_discoveries").default(0).notNull(),
    precisionPct: integer("precision_pct").default(0).notNull(),
    missedReasons: jsonb("missed_reasons").$type<Record<string, number>>().default({}).notNull(),
    costPerQualifiedJob: integer("cost_per_qualified_job"),
    runSuccessRate: integer("run_success_rate"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("job_search_benchmarks_user_idx").on(t.userId)],
);
