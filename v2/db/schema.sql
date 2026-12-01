CREATE TABLE IF NOT EXISTS "user" (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  email_verified BOOLEAN NOT NULL DEFAULT false,
  image TEXT,
  is_admin BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS session_user_idx ON session(user_id);

CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  access_token TEXT,
  refresh_token TEXT,
  id_token TEXT,
  access_token_expires_at TIMESTAMPTZ,
  refresh_token_expires_at TIMESTAMPTZ,
  scope TEXT,
  password TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS account_user_idx ON account(user_id);

CREATE TABLE IF NOT EXISTS verification (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  name TEXT,
  phone TEXT,
  linkedin TEXT,
  github TEXT,
  portfolio TEXT,
  twitter TEXT,
  website TEXT,
  desired_titles JSONB NOT NULL DEFAULT '[]',
  work_modes JSONB NOT NULL DEFAULT '[]',
  salary_target INTEGER,
  location_preference TEXT,
  industries JSONB NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  company TEXT NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  started_on TEXT,
  ended_on TEXT,
  current BOOLEAN NOT NULL DEFAULT false,
  description TEXT,
  highlights JSONB NOT NULL DEFAULT '[]',
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_user_idx ON jobs(user_id);

CREATE TABLE IF NOT EXISTS residences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  label TEXT,
  street TEXT,
  city TEXT,
  region TEXT,
  country TEXT,
  postal_code TEXT,
  started_on TEXT,
  ended_on TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  issuer TEXT,
  issued_on TEXT,
  expires_on TEXT,
  url TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS skills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  proficiency INTEGER NOT NULL DEFAULT 3,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS skills_user_idx ON skills(user_id);

CREATE TABLE IF NOT EXISTS job_skills (
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  skill_id UUID NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  PRIMARY KEY (job_id, skill_id)
);

CREATE TABLE IF NOT EXISTS applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  company TEXT NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  work_mode TEXT,
  salary_min INTEGER,
  salary_max INTEGER,
  salary_currency TEXT NOT NULL DEFAULT 'USD',
  source_url TEXT,
  job_description TEXT,
  stage TEXT NOT NULL DEFAULT 'lead',
  outcome TEXT,
  next_action_type TEXT,
  next_action_due_at TIMESTAMPTZ,
  next_action_note TEXT,
  fit_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at TIMESTAMPTZ,
  CONSTRAINT applications_stage_check CHECK (stage IN ('lead','preparing','applied','interviewing','decision')),
  CONSTRAINT applications_outcome_check CHECK (outcome IS NULL OR outcome IN ('offer','rejected','withdrawn','accepted','declined')),
  CONSTRAINT applications_next_action_check CHECK (next_action_type IS NULL OR next_action_type IN ('research','decide_fit','tailor_documents','apply','follow_up','prep_interview','review_offer','close'))
);
CREATE INDEX IF NOT EXISTS applications_user_stage_idx ON applications(user_id, stage);

CREATE TABLE IF NOT EXISTS application_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_user_app_idx ON application_events(user_id, application_id, occurred_at);

CREATE TABLE IF NOT EXISTS contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  company TEXT,
  role TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS application_contacts (
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  relationship TEXT,
  notes TEXT,
  PRIMARY KEY (application_id, contact_id)
);

CREATE TABLE IF NOT EXISTS documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  application_id UUID REFERENCES applications(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'resume',
  title TEXT NOT NULL,
  body_markdown TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS interviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  application_id UUID REFERENCES applications(id) ON DELETE SET NULL,
  round TEXT NOT NULL DEFAULT 'screen',
  scheduled_at TIMESTAMPTZ,
  location TEXT,
  meeting_url TEXT,
  interviewer_name TEXT,
  interviewer_email TEXT,
  prep_notes TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS research_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  application_id UUID REFERENCES applications(id) ON DELETE SET NULL,
  company TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  source_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS follow_ups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  application_id UUID REFERENCES applications(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  due_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'draft',
  subject TEXT,
  body TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  application_id UUID REFERENCES applications(id) ON DELETE SET NULL,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  provider TEXT,
  status TEXT NOT NULL DEFAULT 'sent',
  error TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_encrypted TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS job_discoveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  location TEXT,
  work_mode TEXT,
  salary_min INTEGER,
  salary_max INTEGER,
  salary_currency TEXT NOT NULL DEFAULT 'USD',
  source_url TEXT,
  source TEXT,
  summary TEXT NOT NULL DEFAULT '',
  fit INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'reviewed',
  application_id UUID REFERENCES applications(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT job_discoveries_status_check CHECK (status IN ('reviewed','accepted','dismissed')),
  CONSTRAINT job_discoveries_user_fingerprint_key UNIQUE (user_id, fingerprint)
);
CREATE INDEX IF NOT EXISTS job_discoveries_user_status_idx ON job_discoveries(user_id, status);

/* ------------------------------------------------------------------ */
/* Job Search Engine (Epic 2+)                                         */
/* ------------------------------------------------------------------ */

CREATE TABLE IF NOT EXISTS job_search_preferences (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  occupation_families JSONB NOT NULL DEFAULT '[]',
  geographic_polygon JSONB,
  geographic_targets JSONB NOT NULL DEFAULT '[]',
  remote_rules JSONB NOT NULL DEFAULT '{}',
  salary_target INTEGER,
  salary_floor INTEGER,
  min_score_threshold INTEGER NOT NULL DEFAULT 70,
  employment_types JSONB NOT NULL DEFAULT '[]',
  excluded_employers JSONB NOT NULL DEFAULT '[]',
  included_employers JSONB NOT NULL DEFAULT '[]',
  watchlist_employers JSONB NOT NULL DEFAULT '[]',
  excluded_cities JSONB NOT NULL DEFAULT '[]',
  travel_willingness TEXT,
  ai_provider TEXT,
  ai_model TEXT,
  search_budget_usd INTEGER NOT NULL DEFAULT 500,
  ai_budget_usd INTEGER NOT NULL DEFAULT 100,
  exploration_level INTEGER NOT NULL DEFAULT 1,
  notification_settings JSONB NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS job_search_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cron_expression TEXT,
  timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  occupation_families JSONB NOT NULL DEFAULT '[]',
  geographic_targets JSONB NOT NULL DEFAULT '[]',
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  last_run_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_schedules_user_idx ON job_search_schedules(user_id);
CREATE INDEX IF NOT EXISTS job_search_schedules_next_run_idx ON job_search_schedules(next_run_at);

CREATE TABLE IF NOT EXISTS job_search_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  schedule_id UUID REFERENCES job_search_schedules(id) ON DELETE SET NULL,
  correlation_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  occupation_families JSONB NOT NULL DEFAULT '[]',
  geographic_targets JSONB NOT NULL DEFAULT '[]',
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  candidates_discovered INTEGER NOT NULL DEFAULT 0,
  candidates_verified INTEGER NOT NULL DEFAULT 0,
  candidates_qualified INTEGER NOT NULL DEFAULT 0,
  candidates_imported INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd INTEGER NOT NULL DEFAULT 0,
  actual_cost_usd INTEGER NOT NULL DEFAULT 0,
  failure_reason TEXT,
  label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_runs_user_idx ON job_search_runs(user_id);
CREATE INDEX IF NOT EXISTS job_search_runs_correlation_idx ON job_search_runs(correlation_id);
CREATE INDEX IF NOT EXISTS job_search_runs_status_idx ON job_search_runs(status);

CREATE TABLE IF NOT EXISTS job_search_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES job_search_runs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  correlation_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}',
  result JSONB,
  lease_owner TEXT,
  lease_expires_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_tasks_run_idx ON job_search_tasks(run_id);
CREATE INDEX IF NOT EXISTS job_search_tasks_lease_idx ON job_search_tasks(lease_owner, lease_expires_at);
CREATE INDEX IF NOT EXISTS job_search_tasks_status_idx ON job_search_tasks(status);
CREATE INDEX IF NOT EXISTS job_search_tasks_scheduled_idx ON job_search_tasks(scheduled_at);

CREATE TABLE IF NOT EXISTS job_search_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  config JSONB NOT NULL DEFAULT '{}',
  capabilities JSONB NOT NULL DEFAULT '{}',
  cost_model JSONB NOT NULL DEFAULT '{}',
  rate_limit_per_minute INTEGER NOT NULL DEFAULT 60,
  priority INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS job_search_provider_health (
  provider_id TEXT PRIMARY KEY REFERENCES job_search_providers(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'unknown',
  circuit TEXT NOT NULL DEFAULT 'closed',
  last_checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_success_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS job_search_queries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  query_text TEXT NOT NULL,
  strategy TEXT NOT NULL,
  occupation_family TEXT NOT NULL,
  geographic_target TEXT NOT NULL,
  provider_ids JSONB NOT NULL DEFAULT '[]',
  freshness_days INTEGER,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  last_run_at TIMESTAMPTZ,
  last_success_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_queries_user_idx ON job_search_queries(user_id);

CREATE TABLE IF NOT EXISTS job_search_query_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  query_id UUID NOT NULL REFERENCES job_search_queries(id) ON DELETE CASCADE,
  run_id UUID NOT NULL REFERENCES job_search_runs(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES job_search_providers(id) ON DELETE CASCADE,
  results_returned INTEGER NOT NULL DEFAULT 0,
  new_candidates INTEGER NOT NULL DEFAULT 0,
  duplicates INTEGER NOT NULL DEFAULT 0,
  verified_postings INTEGER NOT NULL DEFAULT 0,
  qualified_matches INTEGER NOT NULL DEFAULT 0,
  average_match_score INTEGER,
  cost_usd INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  errors JSONB NOT NULL DEFAULT '[]',
  executed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_query_runs_query_idx ON job_search_query_runs(query_id);
CREATE INDEX IF NOT EXISTS job_search_query_runs_run_idx ON job_search_query_runs(run_id);

CREATE TABLE IF NOT EXISTS job_search_employers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  domain TEXT,
  career_urls JSONB NOT NULL DEFAULT '[]',
  ats_type TEXT,
  ats_ids JSONB NOT NULL DEFAULT '{}',
  is_monitored BOOLEAN NOT NULL DEFAULT true,
  scan_interval_minutes INTEGER NOT NULL DEFAULT 1440,
  last_scanned_at TIMESTAMPTZ,
  last_success_at TIMESTAMPTZ,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  is_quarantined BOOLEAN NOT NULL DEFAULT false,
  quarantine_reason TEXT,
  priority INTEGER NOT NULL DEFAULT 100,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_employers_user_idx ON job_search_employers(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS job_search_employers_user_name_key ON job_search_employers(user_id, normalized_name);

CREATE TABLE IF NOT EXISTS job_search_employer_boards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id UUID NOT NULL REFERENCES job_search_employers(id) ON DELETE CASCADE,
  board_type TEXT NOT NULL,
  board_id TEXT NOT NULL,
  board_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  verified_at TIMESTAMPTZ,
  last_enumerated_at TIMESTAMPTZ,
  requisition_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_employer_boards_employer_idx ON job_search_employer_boards(employer_id);
CREATE UNIQUE INDEX IF NOT EXISTS job_search_employer_boards_type_id_key ON job_search_employer_boards(board_type, board_id);

CREATE TABLE IF NOT EXISTS job_search_source_refs (
  discovery_id UUID NOT NULL REFERENCES job_discoveries(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES job_search_providers(id) ON DELETE CASCADE,
  provider_job_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_primary BOOLEAN NOT NULL DEFAULT false,
  confidence INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (discovery_id, provider_id, provider_job_id)
);

CREATE TABLE IF NOT EXISTS job_search_posting_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  discovery_id UUID NOT NULL REFERENCES job_discoveries(id) ON DELETE CASCADE,
  content_fingerprint TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  raw_description TEXT NOT NULL,
  structured_data JSONB,
  normalized_description JSONB,
  geographic_intelligence JSONB,
  extracted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_posting_versions_discovery_idx ON job_search_posting_versions(discovery_id);

CREATE TABLE IF NOT EXISTS job_search_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  discovery_id UUID NOT NULL REFERENCES job_discoveries(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES job_search_providers(id) ON DELETE CASCADE,
  is_open BOOLEAN NOT NULL,
  final_url TEXT,
  http_status INTEGER,
  redirect_chain JSONB NOT NULL DEFAULT '[]',
  evidence TEXT NOT NULL,
  verification_method TEXT NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  next_verify_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_verifications_discovery_idx ON job_search_verifications(discovery_id);

CREATE TABLE IF NOT EXISTS job_search_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  discovery_id UUID NOT NULL REFERENCES job_discoveries(id) ON DELETE CASCADE,
  posting_version_id UUID NOT NULL REFERENCES job_search_posting_versions(id) ON DELETE CASCADE,
  requirement_id TEXT NOT NULL,
  category TEXT NOT NULL,
  importance TEXT NOT NULL,
  statement TEXT NOT NULL,
  alternatives JSONB NOT NULL DEFAULT '[]',
  source_section TEXT,
  source_evidence TEXT,
  confidence INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_requirements_discovery_idx ON job_search_requirements(discovery_id);

CREATE TABLE IF NOT EXISTS candidate_profile_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  skills JSONB NOT NULL DEFAULT '[]',
  chapters JSONB NOT NULL DEFAULT '[]',
  profile_data JSONB NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS candidate_profile_versions_user_idx ON candidate_profile_versions(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS candidate_profile_versions_user_version_key ON candidate_profile_versions(user_id, version);

CREATE TABLE IF NOT EXISTS job_match_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  discovery_id UUID NOT NULL REFERENCES job_discoveries(id) ON DELETE CASCADE,
  profile_version_id UUID NOT NULL REFERENCES candidate_profile_versions(id) ON DELETE CASCADE,
  correlation_id TEXT NOT NULL,
  overall_score INTEGER NOT NULL,
  mandatory_met BOOLEAN NOT NULL,
  all_mandatory_met BOOLEAN NOT NULL,
  meets_threshold BOOLEAN NOT NULL,
  status TEXT NOT NULL,
  recommendation TEXT NOT NULL,
  rationale TEXT NOT NULL,
  mandatory_count INTEGER NOT NULL DEFAULT 0,
  mandatory_met_count INTEGER NOT NULL DEFAULT 0,
  ai_provider TEXT,
  ai_model TEXT,
  scoring_policy_version TEXT,
  assessed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_match_assessments_user_idx ON job_match_assessments(user_id);
CREATE INDEX IF NOT EXISTS job_match_assessments_discovery_idx ON job_match_assessments(discovery_id);
CREATE INDEX IF NOT EXISTS job_match_assessments_status_idx ON job_match_assessments(status);

CREATE TABLE IF NOT EXISTS job_match_requirement_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES job_match_assessments(id) ON DELETE CASCADE,
  requirement_id TEXT NOT NULL,
  category TEXT NOT NULL,
  importance TEXT NOT NULL,
  status TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '[]',
  confidence INTEGER NOT NULL DEFAULT 100,
  is_mandatory BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_match_requirement_results_assessment_idx ON job_match_requirement_results(assessment_id);

CREATE TABLE IF NOT EXISTS job_search_rejections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  discovery_id UUID REFERENCES job_discoveries(id) ON DELETE SET NULL,
  provider_id TEXT,
  provider_job_id TEXT,
  source_url TEXT,
  title TEXT,
  company TEXT,
  reason TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  state TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '{}',
  correlation_id TEXT,
  run_id UUID REFERENCES job_search_runs(id) ON DELETE SET NULL,
  is_quarantined BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_rejections_user_idx ON job_search_rejections(user_id);
CREATE INDEX IF NOT EXISTS job_search_rejections_reason_idx ON job_search_rejections(reason_code);

CREATE TABLE IF NOT EXISTS job_search_cost_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  run_id UUID REFERENCES job_search_runs(id) ON DELETE SET NULL,
  provider_id TEXT REFERENCES job_search_providers(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  amount_usd INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  description TEXT,
  reservation_id TEXT,
  correlation_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_cost_events_user_idx ON job_search_cost_events(user_id);
CREATE INDEX IF NOT EXISTS job_search_cost_events_run_idx ON job_search_cost_events(run_id);

CREATE TABLE IF NOT EXISTS job_search_notification_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  run_id UUID REFERENCES job_search_runs(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  recipient TEXT NOT NULL,
  application_ids JSONB NOT NULL DEFAULT '[]',
  discovery_ids JSONB NOT NULL DEFAULT '[]',
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TIMESTAMPTZ,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_notification_outbox_user_idx ON job_search_notification_outbox(user_id);
CREATE INDEX IF NOT EXISTS job_search_notification_outbox_status_idx ON job_search_notification_outbox(status);
CREATE UNIQUE INDEX IF NOT EXISTS job_search_notification_outbox_idempotency_key ON job_search_notification_outbox(idempotency_key);

CREATE TABLE IF NOT EXISTS job_search_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  old_state JSONB,
  new_state JSONB,
  correlation_id TEXT,
  run_id UUID REFERENCES job_search_runs(id) ON DELETE SET NULL,
  actor TEXT NOT NULL DEFAULT 'system',
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_audit_events_user_idx ON job_search_audit_events(user_id);
CREATE INDEX IF NOT EXISTS job_search_audit_events_entity_idx ON job_search_audit_events(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS job_search_benchmarks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  reference_run_id UUID REFERENCES job_search_runs(id) ON DELETE SET NULL,
  candidate_run_id UUID REFERENCES job_search_runs(id) ON DELETE SET NULL,
  reference_source TEXT NOT NULL,
  comparison_window_start TIMESTAMPTZ NOT NULL,
  comparison_window_end TIMESTAMPTZ NOT NULL,
  qualified_reference_jobs INTEGER NOT NULL DEFAULT 0,
  qualified_candidate_jobs INTEGER NOT NULL DEFAULT 0,
  coverage_pct INTEGER NOT NULL DEFAULT 0,
  unique_discoveries INTEGER NOT NULL DEFAULT 0,
  precision_pct INTEGER NOT NULL DEFAULT 0,
  missed_reasons JSONB NOT NULL DEFAULT '{}',
  cost_per_qualified_job INTEGER,
  run_success_rate INTEGER,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_search_benchmarks_user_idx ON job_search_benchmarks(user_id);
