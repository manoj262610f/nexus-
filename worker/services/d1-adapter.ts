import type {
  ApprovalRecord,
  AuditLogRecord,
  DiagnosticLogRecord,
  ExecutionRecord,
  Incident,
  IncidentDetailBundle,
  IncidentNote,
  InvestigationRecord,
  RecoveryPlan,
  SimulationEnvironmentMode,
  SystemEventRecord,
} from '../../src/types/nexus';
import type { D1Database } from '../types/env';
import { buildScenarioBaselineData, createDemoSeedBundle } from './seed';
import type { StorageAdapter } from './storage';

function mapIncidentRow(row: Record<string, unknown>): Incident {
  let syntheticTelemetry: Incident['syntheticTelemetry'] = null;
  if (row.synthetic_telemetry_json) {
    try {
      syntheticTelemetry = JSON.parse(String(row.synthetic_telemetry_json));
    } catch {
      syntheticTelemetry = null;
    }
  }
  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description),
    category: row.category as Incident['category'],
    severity: row.severity as Incident['severity'],
    status: row.status as Incident['status'],
    affectedApplication: String(row.affected_application),
    affectedService: String(row.affected_service),
    environment: String(row.environment),
    source: String(row.source),
    reporter: String(row.reporter),
    isDemo: Number(row.is_demo) === 1,
    syntheticTelemetry,
    acknowledgedAt: row.acknowledged_at ? String(row.acknowledged_at) : null,
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapLogRow(row: Record<string, unknown>): DiagnosticLogRecord {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    sourceName: String(row.source_name),
    rawContent: String(row.raw_content),
    parsedEntries: JSON.parse(String(row.parsed_entries_json || '[]')),
    analysisSummary: JSON.parse(String(row.analysis_summary_json || '{}')),
    entryCount: Number(row.entry_count),
    errorCount: Number(row.error_count),
    warningCount: Number(row.warning_count),
    submittedBy: String(row.submitted_by),
    createdAt: String(row.created_at),
  };
}

function mapInvestigationRow(row: Record<string, unknown>): InvestigationRecord {
  const provider = row.provider as InvestigationRecord['provider'];
  const status = row.status as InvestigationRecord['status'];
  const incidentId = String(row.incident_id);
  const parsedReport = JSON.parse(String(row.report_json || '{}')) as InvestigationRecord['report'];
  const evidenceCompleteness =
    parsedReport?.evidenceSufficiency || (status === 'INSUFFICIENT_EVIDENCE' ? 'INSUFFICIENT' : 'PARTIAL');
  return {
    id: String(row.id),
    incidentId,
    provider,
    engineName: provider === 'GEMINI' ? 'GEMINI AI' : 'DETERMINISTIC DEMO ANALYZER',
    modelName: String(row.model_name),
    status,
    apiStatus: provider === 'GEMINI' ? 'SUCCESS' : 'DEMO_FALLBACK',
    apiStatusDetail:
      provider === 'GEMINI'
        ? `Restored Gemini API investigation record (${String(row.model_name)}).`
        : 'Restored deterministic demo investigation record.',
    fallbackUsed: provider !== 'GEMINI',
    logsAnalyzedCount: Array.isArray(parsedReport?.evidenceReferences) ? parsedReport.evidenceReferences.length : 0,
    logBundlesCount: Array.isArray(parsedReport?.evidenceReferences) ? parsedReport.evidenceReferences.length : 0,
    evidenceCompleteness,
    stages: JSON.parse(String(row.stages_json || '[]')),
    report: {
      ...parsedReport,
      incidentId: parsedReport?.incidentId || incidentId,
    },
    createdAt: String(row.created_at),
  };
}

function mapPlanRow(row: Record<string, unknown>): RecoveryPlan {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    investigationId: row.investigation_id ? String(row.investigation_id) : null,
    actionType: row.action_type as RecoveryPlan['actionType'],
    actionName: String(row.action_name),
    actionDescription: String(row.action_description),
    expectedResult: String(row.expected_result),
    rationale: String(row.rationale),
    riskLevel: row.risk_level as RecoveryPlan['riskLevel'],
    requiredPermissions: String(row.required_permissions),
    preChecks: JSON.parse(String(row.pre_checks_json || '[]')),
    postChecks: JSON.parse(String(row.post_checks_json || '[]')),
    steps: JSON.parse(String(row.steps_json || '[]')),
    rollbackRecommendation: String(row.rollback_recommendation),
    approvalRequired: Number(row.approval_required) === 1,
    planHash: String(row.plan_hash),
    status: row.status as RecoveryPlan['status'],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapApprovalRow(row: Record<string, unknown>): ApprovalRecord {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    recoveryPlanId: String(row.recovery_plan_id),
    requestedAction: String(row.requested_action),
    riskLevel: row.risk_level as ApprovalRecord['riskLevel'],
    planHashAtRequest: String(row.plan_hash_at_request),
    status: row.status as ApprovalRecord['status'],
    requestedBy: String(row.requested_by),
    requestedAt: String(row.requested_at),
    expiresAt: String(row.expires_at),
    decidedBy: row.decided_by ? String(row.decided_by) : null,
    decisionNote: row.decision_note ? String(row.decision_note) : null,
    decidedAt: row.decided_at ? String(row.decided_at) : null,
  };
}

function mapExecutionRow(row: Record<string, unknown>): ExecutionRecord {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    recoveryPlanId: String(row.recovery_plan_id),
    approvalId: String(row.approval_id),
    actionType: row.action_type as ExecutionRecord['actionType'],
    simulated: true,
    status: row.status as ExecutionRecord['status'],
    startedAt: String(row.started_at),
    completedAt: String(row.completed_at),
    executionLogs: JSON.parse(String(row.execution_logs_json || '[]')),
    verification: JSON.parse(String(row.verification_json || '{}')),
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditLogRecord {
  return {
    id: String(row.id),
    incidentId: row.incident_id ? String(row.incident_id) : null,
    eventType: row.event_type as AuditLogRecord['eventType'],
    actor: String(row.actor),
    description: String(row.description),
    metadata: JSON.parse(String(row.metadata_json || '{}')),
    createdAt: String(row.created_at),
  };
}

export class D1StorageAdapter implements StorageAdapter {
  public readonly mode = 'CLOUDFLARE_D1' as const;
  private db: D1Database;
  private initialized = false;

  constructor(db: D1Database) {
    this.db = db;
  }

  public async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    const countRow = await this.db.prepare('SELECT COUNT(*) as cnt FROM incidents').first<{ cnt: number }>();
    if (!countRow || Number(countRow.cnt) === 0) {
      await this.seedIntoD1();
    }
    this.initialized = true;
  }

  private async seedIntoD1(): Promise<void> {
    const bundle = await createDemoSeedBundle();
    for (const inc of bundle.incidents) await this.createIncident(inc);
    for (const note of bundle.notes) await this.addNote(note);
    for (const log of bundle.logs) await this.addLog(log);
    for (const inv of bundle.investigations) await this.addInvestigation(inv);
    for (const plan of bundle.recoveryPlans) await this.addRecoveryPlan(plan);
    for (const apr of bundle.approvals) await this.addApproval(apr);
    for (const exe of bundle.executions) await this.addExecution(exe);
    for (const aud of bundle.auditLogs) await this.addAuditLog(aud);
    for (const evt of bundle.systemEvents) await this.addSystemEvent(evt);
    await this.setEnvironmentMode(bundle.environmentMode);
  }

  public async resetDemoData(actor: string): Promise<void> {
    await this.db.batch([
      this.db.prepare('DELETE FROM execution_records'),
      this.db.prepare('DELETE FROM approvals'),
      this.db.prepare('DELETE FROM recovery_plans'),
      this.db.prepare('DELETE FROM investigations'),
      this.db.prepare('DELETE FROM diagnostic_logs'),
      this.db.prepare('DELETE FROM incident_notes'),
      this.db.prepare('DELETE FROM incidents'),
    ]);
    await this.seedIntoD1();
    await this.addAuditLog({
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId: null,
      eventType: 'DEMO_DATA_RESET',
      actor,
      description: 'Full NEXUS MART demo dataset reset in Cloudflare D1.',
      metadata: { demoReset: true },
      createdAt: new Date().toISOString(),
    });
  }

  public async resetScenario(
    incidentId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null }> {
    const baseline = await buildScenarioBaselineData(incidentId);
    if (!baseline) return { ok: false, incident: null };

    await this.db.batch([
      this.db.prepare('DELETE FROM execution_records WHERE incident_id = ?').bind(incidentId),
      this.db.prepare('DELETE FROM approvals WHERE incident_id = ?').bind(incidentId),
      this.db.prepare('DELETE FROM recovery_plans WHERE incident_id = ?').bind(incidentId),
      this.db.prepare('DELETE FROM investigations WHERE incident_id = ?').bind(incidentId),
      this.db.prepare('DELETE FROM diagnostic_logs WHERE incident_id = ?').bind(incidentId),
      this.db.prepare('DELETE FROM incident_notes WHERE incident_id = ?').bind(incidentId),
      this.db.prepare('DELETE FROM incidents WHERE id = ?').bind(incidentId),
    ]);

    await this.createIncident(baseline.incident);
    await this.addLog(baseline.log);
    if (baseline.note) await this.addNote(baseline.note);
    if (baseline.investigation) await this.addInvestigation(baseline.investigation);
    if (baseline.recoveryPlan) await this.addRecoveryPlan(baseline.recoveryPlan);
    if (baseline.approval) await this.addApproval(baseline.approval);
    if (baseline.execution) await this.addExecution(baseline.execution);
    await this.setEnvironmentMode('INCIDENT');

    await this.addAuditLog({
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId,
      eventType: 'SCENARIO_RESET',
      actor,
      description: `Scenario ${incidentId} reset to baseline synthetic state in Cloudflare D1; unrelated incidents and audit history preserved.`,
      metadata: { scenarioId: incidentId },
      createdAt: new Date().toISOString(),
    });

    return { ok: true, incident: baseline.incident };
  }

  public async getEnvironmentMode(): Promise<SimulationEnvironmentMode> {
    try {
      const row = await this.db
        .prepare("SELECT environment_mode FROM enterprise_state WHERE id = 'default'")
        .first<{ environment_mode: SimulationEnvironmentMode }>();
      return row?.environment_mode || 'INCIDENT';
    } catch {
      return 'INCIDENT';
    }
  }

  public async setEnvironmentMode(mode: SimulationEnvironmentMode): Promise<SimulationEnvironmentMode> {
    try {
      await this.db
        .prepare(
          `INSERT INTO enterprise_state (id, environment_mode, updated_at) VALUES ('default', ?, ?)
           ON CONFLICT(id) DO UPDATE SET environment_mode = excluded.environment_mode, updated_at = excluded.updated_at`
        )
        .bind(mode, new Date().toISOString())
        .run();
    } catch {
      // Ignore if optional enterprise_state table not yet migrated
    }
    return mode;
  }

  public async checkConnectivity(): Promise<{ ok: boolean; detail: string }> {
    try {
      await this.db.prepare('SELECT 1 as ok').first();
      return { ok: true, detail: 'Connected to Cloudflare D1 SQLite database.' };
    } catch (err) {
      return {
        ok: false,
        detail: err instanceof Error ? err.message : 'Cloudflare D1 connectivity check failed.',
      };
    }
  }

  public async listIncidents(): Promise<Incident[]> {
    await this.ensureInitialized();
    const res = await this.db.prepare('SELECT * FROM incidents ORDER BY created_at DESC').all();
    return res.results.map(mapIncidentRow);
  }

  public async getIncident(id: string): Promise<Incident | null> {
    await this.ensureInitialized();
    const row = await this.db.prepare('SELECT * FROM incidents WHERE id = ?').bind(id).first();
    return row ? mapIncidentRow(row) : null;
  }

  public async getIncidentBundle(id: string): Promise<IncidentDetailBundle | null> {
    const incident = await this.getIncident(id);
    if (!incident) return null;
    const [notesRes, logs, investigations, recoveryPlans, approvals, executions, auditLogs] = await Promise.all([
      this.db.prepare('SELECT * FROM incident_notes WHERE incident_id = ? ORDER BY created_at ASC').bind(id).all(),
      this.listLogs(id),
      this.listInvestigations(id),
      this.listRecoveryPlans(id),
      this.listApprovals(id),
      this.listExecutions(id),
      this.listAuditLogs(id),
    ]);
    const notes: IncidentNote[] = notesRes.results.map((r) => ({
      id: String(r.id),
      incidentId: String(r.incident_id),
      author: String(r.author),
      content: String(r.content),
      createdAt: String(r.created_at),
    }));
    return {
      incident,
      notes,
      logs,
      investigations,
      recoveryPlans,
      approvals,
      executions,
      auditLogs,
    };
  }

  public async nextIncidentId(): Promise<string> {
    const res = await this.db.prepare('SELECT id FROM incidents').all<{ id: string }>();
    const maxNum = res.results.reduce((max, row) => {
      const m = String(row.id).match(/^INC-(\d+)$/);
      return Math.max(max, m ? parseInt(m[1], 10) : 1000);
    }, 1000);
    return `INC-${maxNum + 1}`;
  }

  public async createIncident(inc: Incident): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO incidents (id, title, description, category, severity, status, affected_application, affected_service, environment, source, reporter, is_demo, synthetic_telemetry_json, acknowledged_at, resolved_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        inc.id,
        inc.title,
        inc.description,
        inc.category,
        inc.severity,
        inc.status,
        inc.affectedApplication,
        inc.affectedService,
        inc.environment,
        inc.source,
        inc.reporter,
        inc.isDemo ? 1 : 0,
        inc.syntheticTelemetry ? JSON.stringify(inc.syntheticTelemetry) : null,
        inc.acknowledgedAt,
        inc.resolvedAt,
        inc.createdAt,
        inc.updatedAt
      )
      .run();
  }

  public async updateIncident(id: string, patch: Partial<Incident>): Promise<Incident | null> {
    const current = await this.getIncident(id);
    if (!current) return null;
    const updated: Incident = { ...current, ...patch, updatedAt: new Date().toISOString() };
    await this.db
      .prepare(
        `UPDATE incidents SET title = ?, description = ?, category = ?, severity = ?, status = ?, affected_application = ?, affected_service = ?, environment = ?, synthetic_telemetry_json = ?, acknowledged_at = ?, resolved_at = ?, updated_at = ? WHERE id = ?`
      )
      .bind(
        updated.title,
        updated.description,
        updated.category,
        updated.severity,
        updated.status,
        updated.affectedApplication,
        updated.affectedService,
        updated.environment,
        updated.syntheticTelemetry ? JSON.stringify(updated.syntheticTelemetry) : null,
        updated.acknowledgedAt,
        updated.resolvedAt,
        updated.updatedAt,
        id
      )
      .run();
    return updated;
  }

  public async addNote(note: IncidentNote): Promise<void> {
    await this.db
      .prepare('INSERT INTO incident_notes (id, incident_id, author, content, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(note.id, note.incidentId, note.author, note.content, note.createdAt)
      .run();
  }

  public async listLogs(incidentId?: string): Promise<DiagnosticLogRecord[]> {
    await this.ensureInitialized();
    const res = incidentId
      ? await this.db.prepare('SELECT * FROM diagnostic_logs WHERE incident_id = ? ORDER BY created_at DESC').bind(incidentId).all()
      : await this.db.prepare('SELECT * FROM diagnostic_logs ORDER BY created_at DESC').all();
    return res.results.map(mapLogRow);
  }

  public async addLog(log: DiagnosticLogRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO diagnostic_logs (id, incident_id, source_name, raw_content, parsed_entries_json, analysis_summary_json, entry_count, error_count, warning_count, submitted_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        log.id,
        log.incidentId,
        log.sourceName,
        log.rawContent,
        JSON.stringify(log.parsedEntries),
        JSON.stringify(log.analysisSummary),
        log.entryCount,
        log.errorCount,
        log.warningCount,
        log.submittedBy,
        log.createdAt
      )
      .run();
  }

  public async listInvestigations(incidentId?: string): Promise<InvestigationRecord[]> {
    await this.ensureInitialized();
    const res = incidentId
      ? await this.db.prepare('SELECT * FROM investigations WHERE incident_id = ? ORDER BY created_at DESC').bind(incidentId).all()
      : await this.db.prepare('SELECT * FROM investigations ORDER BY created_at DESC').all();
    return res.results.map(mapInvestigationRow);
  }

  public async addInvestigation(inv: InvestigationRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO investigations (id, incident_id, provider, model_name, status, stages_json, report_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        inv.id,
        inv.incidentId,
        inv.provider,
        inv.modelName,
        inv.status,
        JSON.stringify(inv.stages),
        JSON.stringify(inv.report),
        inv.createdAt
      )
      .run();
  }

  public async listRecoveryPlans(incidentId?: string): Promise<RecoveryPlan[]> {
    await this.ensureInitialized();
    const res = incidentId
      ? await this.db.prepare('SELECT * FROM recovery_plans WHERE incident_id = ? ORDER BY created_at DESC').bind(incidentId).all()
      : await this.db.prepare('SELECT * FROM recovery_plans ORDER BY created_at DESC').all();
    return res.results.map(mapPlanRow);
  }

  public async getRecoveryPlan(planId: string): Promise<RecoveryPlan | null> {
    const row = await this.db.prepare('SELECT * FROM recovery_plans WHERE id = ?').bind(planId).first();
    return row ? mapPlanRow(row) : null;
  }

  public async addRecoveryPlan(plan: RecoveryPlan): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO recovery_plans (id, incident_id, investigation_id, action_type, action_name, action_description, expected_result, rationale, risk_level, required_permissions, pre_checks_json, post_checks_json, steps_json, rollback_recommendation, approval_required, plan_hash, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        plan.id,
        plan.incidentId,
        plan.investigationId,
        plan.actionType,
        plan.actionName,
        plan.actionDescription,
        plan.expectedResult,
        plan.rationale,
        plan.riskLevel,
        plan.requiredPermissions,
        JSON.stringify(plan.preChecks),
        JSON.stringify(plan.postChecks),
        JSON.stringify(plan.steps),
        plan.rollbackRecommendation,
        plan.approvalRequired ? 1 : 0,
        plan.planHash,
        plan.status,
        plan.createdAt,
        plan.updatedAt
      )
      .run();
  }

  public async updateRecoveryPlan(planId: string, patch: Partial<RecoveryPlan>): Promise<void> {
    const current = await this.getRecoveryPlan(planId);
    if (!current) return;
    const updated = { ...current, ...patch, updatedAt: new Date().toISOString() };
    await this.db
      .prepare('UPDATE recovery_plans SET status = ?, plan_hash = ?, updated_at = ? WHERE id = ?')
      .bind(updated.status, updated.planHash, updated.updatedAt, planId)
      .run();
  }

  public async listApprovals(incidentId?: string): Promise<ApprovalRecord[]> {
    await this.ensureInitialized();
    const res = incidentId
      ? await this.db.prepare('SELECT * FROM approvals WHERE incident_id = ? ORDER BY requested_at DESC').bind(incidentId).all()
      : await this.db.prepare('SELECT * FROM approvals ORDER BY requested_at DESC').all();
    return res.results.map(mapApprovalRow);
  }

  public async getApproval(approvalId: string): Promise<ApprovalRecord | null> {
    const row = await this.db.prepare('SELECT * FROM approvals WHERE id = ?').bind(approvalId).first();
    return row ? mapApprovalRow(row) : null;
  }

  public async addApproval(apr: ApprovalRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO approvals (id, incident_id, recovery_plan_id, requested_action, risk_level, plan_hash_at_request, status, requested_by, requested_at, expires_at, decided_by, decision_note, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        apr.id,
        apr.incidentId,
        apr.recoveryPlanId,
        apr.requestedAction,
        apr.riskLevel,
        apr.planHashAtRequest,
        apr.status,
        apr.requestedBy,
        apr.requestedAt,
        apr.expiresAt,
        apr.decidedBy,
        apr.decisionNote,
        apr.decidedAt
      )
      .run();
  }

  public async updateApproval(approvalId: string, patch: Partial<ApprovalRecord>): Promise<void> {
    const current = await this.getApproval(approvalId);
    if (!current) return;
    const updated = { ...current, ...patch };
    await this.db
      .prepare('UPDATE approvals SET status = ?, decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ?')
      .bind(updated.status, updated.decidedBy, updated.decisionNote, updated.decidedAt, approvalId)
      .run();
  }

  public async listExecutions(incidentId?: string): Promise<ExecutionRecord[]> {
    await this.ensureInitialized();
    const res = incidentId
      ? await this.db.prepare('SELECT * FROM execution_records WHERE incident_id = ? ORDER BY started_at DESC').bind(incidentId).all()
      : await this.db.prepare('SELECT * FROM execution_records ORDER BY started_at DESC').all();
    return res.results.map(mapExecutionRow);
  }

  public async addExecution(exe: ExecutionRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO execution_records (id, incident_id, recovery_plan_id, approval_id, action_type, simulated, status, started_at, completed_at, execution_logs_json, verification_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        exe.id,
        exe.incidentId,
        exe.recoveryPlanId,
        exe.approvalId,
        exe.actionType,
        1,
        exe.status,
        exe.startedAt,
        exe.completedAt,
        JSON.stringify(exe.executionLogs),
        JSON.stringify(exe.verification)
      )
      .run();
  }

  public async listAuditLogs(incidentId?: string): Promise<AuditLogRecord[]> {
    await this.ensureInitialized();
    const res = incidentId
      ? await this.db.prepare('SELECT * FROM audit_logs WHERE incident_id = ? ORDER BY created_at DESC').bind(incidentId).all()
      : await this.db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC').all();
    return res.results.map(mapAuditRow);
  }

  public async addAuditLog(audit: AuditLogRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO audit_logs (id, incident_id, event_type, actor, description, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        audit.id,
        audit.incidentId,
        audit.eventType,
        audit.actor,
        audit.description,
        JSON.stringify(audit.metadata),
        audit.createdAt
      )
      .run();
  }

  public async listSystemEvents(limit = 25): Promise<SystemEventRecord[]> {
    const res = await this.db
      .prepare('SELECT * FROM system_events ORDER BY created_at DESC LIMIT ?')
      .bind(limit)
      .all();
    return res.results.map((r) => ({
      id: String(r.id),
      component: String(r.component),
      severity: r.severity as SystemEventRecord['severity'],
      message: String(r.message),
      details: JSON.parse(String(r.details_json || '{}')),
      createdAt: String(r.created_at),
    }));
  }

  public async addSystemEvent(event: SystemEventRecord): Promise<void> {
    await this.db
      .prepare('INSERT INTO system_events (id, component, severity, message, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(event.id, event.component, event.severity, event.message, JSON.stringify(event.details), event.createdAt)
      .run();
  }
}
