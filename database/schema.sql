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
  simulated INTEGER NOT NULL DEFAULT 1 CHECK (simulated = 1),
  status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'FAILED', 'PARTIAL_SUCCESS')),
  started_at TEXT NOT NULL,
  completed_at TEXT NOT NULL,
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
