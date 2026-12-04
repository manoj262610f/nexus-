-- NEXUS AI — Cloudflare D1 Compatible SQLite Schema
-- Autonomous Enterprise Operations Intelligence (NEXUS MART Simulation)

PRAGMA foreign_keys = ON;

-- 1. Incidents
CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('APPLICATION', 'DATABASE', 'NETWORK', 'SERVER', 'SECURITY', 'CLOUD', 'STORAGE', 'OTHER')),
  severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'INVESTIGATING', 'AWAITING_APPROVAL', 'RESOLVING', 'RESOLVED', 'CLOSED', 'FAILED')),
  affected_application TEXT NOT NULL,
  affected_service TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'demo-staging',
  source TEXT NOT NULL DEFAULT 'manual',
  reporter TEXT NOT NULL DEFAULT 'Demo Operator',
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  synthetic_telemetry_json TEXT,
  acknowledged_at TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
CREATE INDEX IF NOT EXISTS idx_incidents_severity ON incidents(severity);
CREATE INDEX IF NOT EXISTS idx_incidents_category ON incidents(category);
CREATE INDEX IF NOT EXISTS idx_incidents_created_at ON incidents(created_at DESC);

-- 1b. Incident Investigation Notes
CREATE TABLE IF NOT EXISTS incident_notes (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL,
  author TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_incident_notes_incident ON incident_notes(incident_id);

-- 2. Diagnostic Logs (original raw text preserved separately from parsed analysis)
CREATE TABLE IF NOT EXISTS diagnostic_logs (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL,
  source_name TEXT NOT NULL DEFAULT 'pasted-log',
  raw_content TEXT NOT NULL,
  parsed_entries_json TEXT NOT NULL DEFAULT '[]',
  analysis_summary_json TEXT NOT NULL DEFAULT '{}',
  entry_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  warning_count INTEGER NOT NULL DEFAULT 0,
  submitted_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_diagnostic_logs_incident ON diagnostic_logs(incident_id);
CREATE INDEX IF NOT EXISTS idx_diagnostic_logs_created ON diagnostic_logs(created_at DESC);

-- 3. AI Investigations & Root-Cause Analysis
CREATE TABLE IF NOT EXISTS investigations (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('GEMINI', 'DEMO_DETERMINISTIC')),
  model_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('COMPLETED', 'INSUFFICIENT_EVIDENCE', 'ERROR')),
  stages_json TEXT NOT NULL,
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_investigations_incident ON investigations(incident_id);
CREATE INDEX IF NOT EXISTS idx_investigations_created ON investigations(created_at DESC);

-- 4. Recovery Plans
CREATE TABLE IF NOT EXISTS recovery_plans (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL,
  investigation_id TEXT,
  action_type TEXT NOT NULL CHECK (action_type IN (
    'SIMULATED_RESTART',
    'SIMULATED_WORKLOAD_THROTTLE',
    'SIMULATED_CACHE_CLEAR',
    'SIMULATED_CONNECTION_RETRY',
    'SIMULATED_KITCHEN_RESYNC',
    'SIMULATED_MENU_SYNC_REFRESH',
    'SIMULATED_NOTIFICATION_RETRY',
    'SIMULATED_LATENCY_MITIGATION',
    'SIMULATED_HEALTH_CHECK',
    'SIMULATED_AVAILABILITY_VERIFY',
    'SIMULATED_MONITOR_ONLY'
  )),
  action_name TEXT NOT NULL,
  action_description TEXT NOT NULL,
  expected_result TEXT NOT NULL,
  rationale TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  required_permissions TEXT NOT NULL,
  pre_checks_json TEXT NOT NULL DEFAULT '[]',
  post_checks_json TEXT NOT NULL DEFAULT '[]',
  steps_json TEXT NOT NULL DEFAULT '[]',
  rollback_recommendation TEXT NOT NULL,
  approval_required INTEGER NOT NULL DEFAULT 1 CHECK (approval_required IN (0, 1)),
  plan_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'EXECUTED', 'SUPERSEDED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  FOREIGN KEY (investigation_id) REFERENCES investigations(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_recovery_plans_incident ON recovery_plans(incident_id);
CREATE INDEX IF NOT EXISTS idx_recovery_plans_status ON recovery_plans(status);

-- 5. Human Approvals
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL,
  recovery_plan_id TEXT NOT NULL,
  requested_action TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  plan_hash_at_request TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'MORE_EVIDENCE_REQUESTED', 'EXPIRED')),
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_by TEXT,
  decision_note TEXT,
  decided_at TEXT,
  FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  FOREIGN KEY (recovery_plan_id) REFERENCES recovery_plans(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_approvals_incident ON approvals(incident_id);
CREATE INDEX IF NOT EXISTS idx_approvals_plan ON approvals(recovery_plan_id);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals(status);

-- 6. Simulated Execution & Verification Records
CREATE TABLE IF NOT EXISTS execution_records (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL,
  recovery_plan_id TEXT NOT NULL,
  approval_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  runbook_id TEXT,
  simulated INTEGER NOT NULL DEFAULT 1 CHECK (simulated = 1),
  status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'FAILED', 'PARTIAL_SUCCESS', 'CANCELLED', 'ROLLED_BACK')),
  cancelled INTEGER NOT NULL DEFAULT 0,
  rolled_back INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  step_results_json TEXT NOT NULL DEFAULT '[]',
  execution_logs_json TEXT NOT NULL DEFAULT '[]',
  verification_json TEXT NOT NULL,
  FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  FOREIGN KEY (recovery_plan_id) REFERENCES recovery_plans(id) ON DELETE CASCADE,
  FOREIGN KEY (approval_id) REFERENCES approvals(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_execution_records_incident ON execution_records(incident_id);
CREATE INDEX IF NOT EXISTS idx_execution_records_plan ON execution_records(recovery_plan_id);

-- 7. Append-Only Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  incident_id TEXT,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  description TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_incident ON audit_logs(incident_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

-- 8. System Events
CREATE TABLE IF NOT EXISTS system_events (
  id TEXT PRIMARY KEY,
  component TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'ERROR')),
  message TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_events_created ON system_events(created_at DESC);

-- 9. Enterprise Simulation State
CREATE TABLE IF NOT EXISTS enterprise_state (
  id TEXT PRIMARY KEY,
  environment_mode TEXT NOT NULL CHECK (environment_mode IN ('NORMAL', 'INCIDENT', 'RECOVERED')),
  updated_at TEXT NOT NULL
);

-- 10. Predefined & Admin Runbook Library (PS 2.1)
CREATE TABLE IF NOT EXISTS runbooks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  target_services_json TEXT NOT NULL DEFAULT '[]',
  trigger_conditions_json TEXT NOT NULL DEFAULT '[]',
  preconditions_json TEXT NOT NULL DEFAULT '[]',
  diagnostic_steps_json TEXT NOT NULL DEFAULT '[]',
  recovery_actions_json TEXT NOT NULL DEFAULT '[]',
  action_type TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  approval_policy TEXT NOT NULL,
  expected_results TEXT NOT NULL,
  verification_criteria_json TEXT NOT NULL DEFAULT '[]',
  rollback_instructions TEXT NOT NULL,
  is_custom INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- 11. AI Triage Records (PS 2.1)
CREATE TABLE IF NOT EXISTS triage_results (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL,
  detected_issue TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  priority TEXT NOT NULL,
  affected_service TEXT NOT NULL,
  business_impact TEXT NOT NULL,
  confidence_score INTEGER NOT NULL,
  evidence_summary TEXT NOT NULL,
  recommended_next_action TEXT NOT NULL,
  recommended_runbook_id TEXT,
  provider TEXT NOT NULL,
  auto_processed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_triage_incident ON triage_results(incident_id);

-- 12. IT Tickets with Automatic Workflow Sync (PS 2.1)
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  priority TEXT NOT NULL,
  status TEXT NOT NULL,
  assigned_team TEXT NOT NULL,
  assigned_operator TEXT NOT NULL,
  affected_service TEXT NOT NULL,
  ai_diagnosis TEXT,
  selected_runbook_id TEXT,
  selected_runbook_name TEXT,
  approval_status TEXT NOT NULL,
  execution_status TEXT NOT NULL,
  verification_result TEXT,
  resolution_notes TEXT,
  activity_history_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_priority ON tickets(priority);

-- 13. Ingested QBite Operational Events (Stage 3B Push Ingestion)
CREATE TABLE IF NOT EXISTS qbite_events (
  ingest_id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  auth_method TEXT NOT NULL CHECK (auth_method IN ('FIREBASE_ID_TOKEN', 'HMAC_SHA256')),
  event_type TEXT NOT NULL,
  service TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  occurred_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  summary TEXT NOT NULL,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  simulated INTEGER NOT NULL DEFAULT 0 CHECK (simulated = 0),
  UNIQUE (source_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_qbite_events_received ON qbite_events(received_at DESC);
CREATE INDEX IF NOT EXISTS idx_qbite_events_service ON qbite_events(service);

-- 14. Persistent Window Rate Limits (Production D1 multi-isolate rate limiting)
CREATE TABLE IF NOT EXISTS rate_limits (
  rate_key TEXT PRIMARY KEY,
  window_start_ms INTEGER NOT NULL,
  request_count INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_updated ON rate_limits(updated_at);

