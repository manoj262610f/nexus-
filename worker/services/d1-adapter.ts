import type {
  AITriageResult,
  ApprovalRecord,
  AuditLogRecord,
  DiagnosticLogRecord,
  ExecutionRecord,
  ITTicket,
  Incident,
  IncidentDetailBundle,
  IncidentNote,
  IntegrationStatusReport,
  InvestigationRecord,
  QBiteIntegrationMode,
  QBiteOperationalEventRecord,
  RecoveryPlan,
  RunbookRecord,
  SimulationEnvironmentMode,
  SystemEventRecord,
} from '../../src/types/nexus';
import type { D1Database } from '../types/env';
import { ensureCompleteInvestigationRecord } from './gemini';
import { buildScenarioBaselineData, createDemoSeedBundle, QBITE_SCENARIOS } from './seed';
import type { StorageAdapter } from './storage';
import { createTicketForIncident } from './ticket-engine';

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
  return ensureCompleteInvestigationRecord({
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
  });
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
    runbookId: row.runbook_id ? String(row.runbook_id) : null,
    simulated: true,
    status: row.status as ExecutionRecord['status'],
    cancelled: Number(row.cancelled || 0) === 1,
    rolledBack: Number(row.rolled_back || 0) === 1,
    startedAt: String(row.started_at),
    completedAt: String(row.completed_at),
    stepResults: JSON.parse(String(row.step_results_json || '[]')),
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

function mapRunbookRow(row: Record<string, unknown>): RunbookRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description),
    category: row.category as RunbookRecord['category'],
    targetServices: JSON.parse(String(row.target_services_json || '[]')),
    triggerConditions: JSON.parse(String(row.trigger_conditions_json || '[]')),
    preconditions: JSON.parse(String(row.preconditions_json || '[]')),
    diagnosticSteps: JSON.parse(String(row.diagnostic_steps_json || '[]')),
    recoveryActions: JSON.parse(String(row.recovery_actions_json || '[]')),
    actionType: row.action_type as RunbookRecord['actionType'],
    riskLevel: row.risk_level as RunbookRecord['riskLevel'],
    approvalPolicy: String(row.approval_policy),
    expectedResults: String(row.expected_results),
    verificationCriteria: JSON.parse(String(row.verification_criteria_json || '[]')),
    rollbackInstructions: String(row.rollback_instructions),
    isCustom: Number(row.is_custom || 0) === 1,
    updatedAt: String(row.updated_at),
  };
}

function mapTriageRow(row: Record<string, unknown>): AITriageResult {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    detectedIssue: String(row.detected_issue),
    category: row.category as AITriageResult['category'],
    severity: row.severity as AITriageResult['severity'],
    priority: row.priority as AITriageResult['priority'],
    affectedService: String(row.affected_service),
    businessImpact: String(row.business_impact),
    confidenceScore: Number(row.confidence_score),
    evidenceSummary: String(row.evidence_summary),
    recommendedNextAction: String(row.recommended_next_action),
    recommendedRunbookId: row.recommended_runbook_id ? String(row.recommended_runbook_id) : null,
    provider: row.provider as AITriageResult['provider'],
    autoProcessed: Number(row.auto_processed || 0) === 1,
    createdAt: String(row.created_at),
  };
}

function mapTicketRow(row: Record<string, unknown>): ITTicket {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    title: String(row.title),
    description: String(row.description),
    category: row.category as ITTicket['category'],
    severity: row.severity as ITTicket['severity'],
    priority: row.priority as ITTicket['priority'],
    status: row.status as ITTicket['status'],
    assignedTeam: String(row.assigned_team),
    assignedOperator: String(row.assigned_operator),
    affectedService: String(row.affected_service),
    aiDiagnosis: row.ai_diagnosis ? String(row.ai_diagnosis) : null,
    selectedRunbookId: row.selected_runbook_id ? String(row.selected_runbook_id) : null,
    selectedRunbookName: row.selected_runbook_name ? String(row.selected_runbook_name) : null,
    approvalStatus: row.approval_status as ITTicket['approvalStatus'],
    executionStatus: row.execution_status as ITTicket['executionStatus'],
    verificationResult: row.verification_result ? (String(row.verification_result) as ITTicket['verificationResult']) : null,
    resolutionNotes: row.resolution_notes ? String(row.resolution_notes) : null,
    activityHistory: JSON.parse(String(row.activity_history_json || '[]')),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapQBiteEventRow(row: Record<string, unknown>): QBiteOperationalEventRecord {
  return {
    ingestId: String(row.ingest_id),
    eventId: String(row.event_id),
    sourceId: String(row.source_id),
    authMethod: row.auth_method as QBiteOperationalEventRecord['authMethod'],
    eventType: row.event_type as QBiteOperationalEventRecord['eventType'],
    service: row.service as QBiteOperationalEventRecord['service'],
    severity: row.severity as QBiteOperationalEventRecord['severity'],
    occurredAt: String(row.occurred_at),
    receivedAt: String(row.received_at),
    summary: String(row.summary),
    metrics: JSON.parse(String(row.metrics_json || '{}')),
    simulated: false,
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
    for (const rb of bundle.runbooks) await this.saveRunbook(rb);
    for (const inc of bundle.incidents) await this.createIncident(inc);
    for (const note of bundle.notes) await this.addNote(note);
    for (const log of bundle.logs) await this.addLog(log);
    for (const inv of bundle.investigations) await this.addInvestigation(inv);
    for (const plan of bundle.recoveryPlans) await this.addRecoveryPlan(plan);
    for (const apr of bundle.approvals) await this.addApproval(apr);
    for (const exe of bundle.executions) await this.addExecution(exe);
    for (const tri of bundle.triageResults) await this.addTriageResult(tri);
    for (const tkt of bundle.tickets) await this.upsertTicket(tkt);
    for (const aud of bundle.auditLogs) await this.addAuditLog(aud);
    for (const evt of bundle.systemEvents) await this.addSystemEvent(evt);
    await this.setEnvironmentMode(bundle.environmentMode);
  }

  public async resetDemoData(actor: string): Promise<void> {
    await this.db.batch([
      this.db.prepare('DELETE FROM tickets'),
      this.db.prepare('DELETE FROM triage_results'),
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
      this.db.prepare('DELETE FROM tickets WHERE incident_id = ?').bind(incidentId),
      this.db.prepare('DELETE FROM triage_results WHERE incident_id = ?').bind(incidentId),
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
    await this.upsertTicket(
      createTicketForIncident({
        incident: baseline.incident,
        actor,
        plan: baseline.recoveryPlan || null,
        approval: baseline.approval || null,
        execution: baseline.execution || null,
        aiDiagnosis: baseline.investigation?.report?.primaryRootCause || null,
      })
    );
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

  public async injectQBiteScenario(
    scenarioId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null }> {
    const baseline = await buildScenarioBaselineData(scenarioId, { forceOpenInjected: true });
    if (!baseline) return { ok: false, incident: null };

    await this.db.batch([
      this.db.prepare('DELETE FROM tickets WHERE incident_id = ?').bind(scenarioId),
      this.db.prepare('DELETE FROM triage_results WHERE incident_id = ?').bind(scenarioId),
      this.db.prepare('DELETE FROM execution_records WHERE incident_id = ?').bind(scenarioId),
      this.db.prepare('DELETE FROM approvals WHERE incident_id = ?').bind(scenarioId),
      this.db.prepare('DELETE FROM recovery_plans WHERE incident_id = ?').bind(scenarioId),
      this.db.prepare('DELETE FROM investigations WHERE incident_id = ?').bind(scenarioId),
      this.db.prepare('DELETE FROM diagnostic_logs WHERE incident_id = ?').bind(scenarioId),
      this.db.prepare('DELETE FROM incident_notes WHERE incident_id = ?').bind(scenarioId),
      this.db.prepare('DELETE FROM incidents WHERE id = ?').bind(scenarioId),
    ]);

    await this.createIncident(baseline.incident);
    await this.addLog(baseline.log);
    await this.upsertTicket(createTicketForIncident({ incident: baseline.incident, actor }));
    await this.setEnvironmentMode('INCIDENT');
    await this.addAuditLog({
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId: scenarioId,
      eventType: 'QBITE_INCIDENT_INJECTED',
      actor,
      description: `Injected QBite incident ${scenarioId} (${baseline.incident.affectedService}) in D1.`,
      metadata: { scenarioId },
      createdAt: new Date().toISOString(),
    });
    return { ok: true, incident: baseline.incident };
  }

  public async resetQBiteScenario(
    scenarioId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null }> {
    const res = await this.resetScenario(scenarioId, actor);
    if (!res.ok || !res.incident) return res;
    const now = new Date().toISOString();
    const cleared = await this.updateIncident(scenarioId, {
      status: 'RESOLVED',
      resolvedAt: now,
    });
    return { ok: true, incident: cleared };
  }

  public async resetAllQBiteScenarios(actor: string): Promise<void> {
    for (const sc of QBITE_SCENARIOS) {
      await this.resetQBiteScenario(sc.incidentId, actor);
    }
  }

  private d1IntegrationMode: QBiteIntegrationMode = 'SIMULATION';
  private d1LastTestResult: IntegrationStatusReport['lastTestResult'] = null;

  public async getIntegrationMode(): Promise<QBiteIntegrationMode> {
    return this.d1IntegrationMode;
  }

  public async setIntegrationMode(mode: QBiteIntegrationMode): Promise<QBiteIntegrationMode> {
    this.d1IntegrationMode = mode;
    return mode;
  }

  public async getLastIntegrationTest(): Promise<IntegrationStatusReport['lastTestResult']> {
    return this.d1LastTestResult;
  }

  public async setLastIntegrationTest(result: IntegrationStatusReport['lastTestResult']): Promise<void> {
    this.d1LastTestResult = result;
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
    const [notesRes, logs, investigations, recoveryPlans, approvals, executions, auditLogs, ticket, triageList] = await Promise.all([
      this.db.prepare('SELECT * FROM incident_notes WHERE incident_id = ? ORDER BY created_at ASC').bind(id).all(),
      this.listLogs(id),
      this.listInvestigations(id),
      this.listRecoveryPlans(id),
      this.listApprovals(id),
      this.listExecutions(id),
      this.listAuditLogs(id),
      this.getTicketByIncident(id),
      this.listTriageResults(id),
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
      ticket,
      latestTriage: triageList[0] || null,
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

  public async getExecution(executionId: string): Promise<ExecutionRecord | null> {
    await this.ensureInitialized();
    const row = await this.db.prepare('SELECT * FROM execution_records WHERE id = ?').bind(executionId).first();
    return row ? mapExecutionRow(row) : null;
  }

  public async addExecution(exe: ExecutionRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO execution_records (id, incident_id, recovery_plan_id, approval_id, action_type, runbook_id, simulated, status, cancelled, rolled_back, started_at, completed_at, step_results_json, execution_logs_json, verification_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        exe.id,
        exe.incidentId,
        exe.recoveryPlanId,
        exe.approvalId,
        exe.actionType,
        exe.runbookId || null,
        1,
        exe.status,
        exe.cancelled ? 1 : 0,
        exe.rolledBack ? 1 : 0,
        exe.startedAt,
        exe.completedAt,
        JSON.stringify(exe.stepResults || []),
        JSON.stringify(exe.executionLogs),
        JSON.stringify(exe.verification)
      )
      .run();
  }

  public async updateExecution(executionId: string, patch: Partial<ExecutionRecord>): Promise<void> {
    const current = await this.getExecution(executionId);
    if (!current) return;
    const updated: ExecutionRecord = { ...current, ...patch };
    await this.db
      .prepare(
        `UPDATE execution_records SET status = ?, cancelled = ?, rolled_back = ?, completed_at = ?, step_results_json = ?, execution_logs_json = ?, verification_json = ? WHERE id = ?`
      )
      .bind(
        updated.status,
        updated.cancelled ? 1 : 0,
        updated.rolledBack ? 1 : 0,
        updated.completedAt,
        JSON.stringify(updated.stepResults || []),
        JSON.stringify(updated.executionLogs),
        JSON.stringify(updated.verification),
        executionId
      )
      .run();
  }

  public async listRunbooks(): Promise<RunbookRecord[]> {
    const res = await this.db.prepare('SELECT * FROM runbooks ORDER BY id ASC').all();
    return res.results.map(mapRunbookRow);
  }

  public async getRunbook(id: string): Promise<RunbookRecord | null> {
    const row = await this.db.prepare('SELECT * FROM runbooks WHERE id = ?').bind(id).first();
    return row ? mapRunbookRow(row) : null;
  }

  public async saveRunbook(rb: RunbookRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO runbooks (id, name, description, category, target_services_json, trigger_conditions_json, preconditions_json, diagnostic_steps_json, recovery_actions_json, action_type, risk_level, approval_policy, expected_results, verification_criteria_json, rollback_instructions, is_custom, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, category = excluded.category, target_services_json = excluded.target_services_json, trigger_conditions_json = excluded.trigger_conditions_json, preconditions_json = excluded.preconditions_json, diagnostic_steps_json = excluded.diagnostic_steps_json, recovery_actions_json = excluded.recovery_actions_json, action_type = excluded.action_type, risk_level = excluded.risk_level, approval_policy = excluded.approval_policy, expected_results = excluded.expected_results, verification_criteria_json = excluded.verification_criteria_json, rollback_instructions = excluded.rollback_instructions, is_custom = excluded.is_custom, updated_at = excluded.updated_at`
      )
      .bind(
        rb.id,
        rb.name,
        rb.description,
        rb.category,
        JSON.stringify(rb.targetServices),
        JSON.stringify(rb.triggerConditions),
        JSON.stringify(rb.preconditions),
        JSON.stringify(rb.diagnosticSteps),
        JSON.stringify(rb.recoveryActions),
        rb.actionType,
        rb.riskLevel,
        rb.approvalPolicy,
        rb.expectedResults,
        JSON.stringify(rb.verificationCriteria),
        rb.rollbackInstructions,
        rb.isCustom ? 1 : 0,
        rb.updatedAt
      )
      .run();
  }

  public async listTriageResults(incidentId?: string): Promise<AITriageResult[]> {
    const res = incidentId
      ? await this.db.prepare('SELECT * FROM triage_results WHERE incident_id = ? ORDER BY created_at DESC').bind(incidentId).all()
      : await this.db.prepare('SELECT * FROM triage_results ORDER BY created_at DESC').all();
    return res.results.map(mapTriageRow);
  }

  public async addTriageResult(tri: AITriageResult): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO triage_results (id, incident_id, detected_issue, category, severity, priority, affected_service, business_impact, confidence_score, evidence_summary, recommended_next_action, recommended_runbook_id, provider, auto_processed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        tri.id,
        tri.incidentId,
        tri.detectedIssue,
        tri.category,
        tri.severity,
        tri.priority,
        tri.affectedService,
        tri.businessImpact,
        tri.confidenceScore,
        tri.evidenceSummary,
        tri.recommendedNextAction,
        tri.recommendedRunbookId,
        tri.provider,
        tri.autoProcessed ? 1 : 0,
        tri.createdAt
      )
      .run();
  }

  public async listTickets(): Promise<ITTicket[]> {
    await this.ensureInitialized();
    const res = await this.db.prepare('SELECT * FROM tickets ORDER BY updated_at DESC').all();
    return res.results.map(mapTicketRow);
  }

  public async getTicket(ticketId: string): Promise<ITTicket | null> {
    const row = await this.db.prepare('SELECT * FROM tickets WHERE id = ?').bind(ticketId).first();
    return row ? mapTicketRow(row) : null;
  }

  public async getTicketByIncident(incidentId: string): Promise<ITTicket | null> {
    const row = await this.db.prepare('SELECT * FROM tickets WHERE incident_id = ?').bind(incidentId).first();
    return row ? mapTicketRow(row) : null;
  }

  public async upsertTicket(tkt: ITTicket): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO tickets (id, incident_id, title, description, category, severity, priority, status, assigned_team, assigned_operator, affected_service, ai_diagnosis, selected_runbook_id, selected_runbook_name, approval_status, execution_status, verification_result, resolution_notes, activity_history_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(incident_id) DO UPDATE SET title = excluded.title, description = excluded.description, category = excluded.category, severity = excluded.severity, priority = excluded.priority, status = excluded.status, assigned_team = excluded.assigned_team, assigned_operator = excluded.assigned_operator, affected_service = excluded.affected_service, ai_diagnosis = excluded.ai_diagnosis, selected_runbook_id = excluded.selected_runbook_id, selected_runbook_name = excluded.selected_runbook_name, approval_status = excluded.approval_status, execution_status = excluded.execution_status, verification_result = excluded.verification_result, resolution_notes = excluded.resolution_notes, activity_history_json = excluded.activity_history_json, updated_at = excluded.updated_at`
      )
      .bind(
        tkt.id,
        tkt.incidentId,
        tkt.title,
        tkt.description,
        tkt.category,
        tkt.severity,
        tkt.priority,
        tkt.status,
        tkt.assignedTeam,
        tkt.assignedOperator,
        tkt.affectedService,
        tkt.aiDiagnosis,
        tkt.selectedRunbookId,
        tkt.selectedRunbookName,
        tkt.approvalStatus,
        tkt.executionStatus,
        tkt.verificationResult,
        tkt.resolutionNotes,
        JSON.stringify(tkt.activityHistory),
        tkt.createdAt,
        tkt.updatedAt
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

  public async recordQBiteEvent(event: QBiteOperationalEventRecord): Promise<{
    accepted: boolean;
    duplicate: boolean;
    event: QBiteOperationalEventRecord;
  }> {
    const existing = await this.db
      .prepare('SELECT * FROM qbite_events WHERE source_id = ? AND event_id = ?')
      .bind(event.sourceId, event.eventId)
      .first();

    if (existing) {
      return {
        accepted: false,
        duplicate: true,
        event: mapQBiteEventRow(existing),
      };
    }

    const res = await this.db
      .prepare(
        `INSERT OR IGNORE INTO qbite_events (ingest_id, event_id, source_id, auth_method, event_type, service, severity, occurred_at, received_at, summary, metrics_json, simulated)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      )
      .bind(
        event.ingestId,
        event.eventId,
        event.sourceId,
        event.authMethod,
        event.eventType,
        event.service,
        event.severity,
        event.occurredAt,
        event.receivedAt,
        event.summary,
        JSON.stringify(event.metrics)
      )
      .run();

    const changes = Number((res.meta as { changes?: number } | undefined)?.changes ?? 1);
    if (changes === 0) {
      const raced = await this.db
        .prepare('SELECT * FROM qbite_events WHERE source_id = ? AND event_id = ?')
        .bind(event.sourceId, event.eventId)
        .first();
      return {
        accepted: false,
        duplicate: true,
        event: raced ? mapQBiteEventRow(raced) : event,
      };
    }

    return {
      accepted: true,
      duplicate: false,
      event,
    };
  }

  public async listQBiteEvents(limit = 50): Promise<QBiteOperationalEventRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    const res = await this.db
      .prepare('SELECT * FROM qbite_events ORDER BY received_at DESC LIMIT ?')
      .bind(safeLimit)
      .all();
    return res.results.map(mapQBiteEventRow);
  }

  public async checkAndConsumeRateLimit(params: {
    key: string;
    limit: number;
    windowSeconds: number;
    nowMs?: number;
  }): Promise<{
    allowed: boolean;
    limit: number;
    remaining: number;
    resetAtEpochSec: number;
    retryAfterSeconds: number;
  }> {
    const nowMs = params.nowMs ?? Date.now();
    const safeLimit = Math.max(1, Math.round(params.limit));
    const windowMs = Math.max(1, Math.round(params.windowSeconds)) * 1000;
    const nowIso = new Date(nowMs).toISOString();

    const upsertStmt = this.db
      .prepare(
        `INSERT INTO rate_limits (rate_key, window_start_ms, request_count, updated_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(rate_key) DO UPDATE SET
           request_count = CASE
             WHEN (? - rate_limits.window_start_ms) >= ? THEN 1
             ELSE rate_limits.request_count + 1
           END,
           window_start_ms = CASE
             WHEN (? - rate_limits.window_start_ms) >= ? THEN ?
             ELSE rate_limits.window_start_ms
           END,
           updated_at = excluded.updated_at`
      )
      .bind(
        params.key,
        nowMs,
        nowIso,
        nowMs,
        windowMs,
        nowMs,
        windowMs,
        nowMs
      );

    const selectStmt = this.db
      .prepare('SELECT window_start_ms, request_count FROM rate_limits WHERE rate_key = ?')
      .bind(params.key);

    const batchResults = (await this.db.batch([upsertStmt, selectStmt])) as unknown[];
    const selectRes = batchResults[1] as {
      results?: { window_start_ms: number; request_count: number }[];
    };
    const row = selectRes?.results?.[0];

    const windowStartMs = Number(row?.window_start_ms ?? nowMs);
    const count = Number(row?.request_count ?? 1);
    const resetMs = windowStartMs + windowMs;
    const resetAtEpochSec = Math.ceil(resetMs / 1000);
    const retryAfterSeconds = Math.max(1, Math.ceil((resetMs - nowMs) / 1000));
    const remaining = Math.max(0, safeLimit - count);

    return {
      allowed: count <= safeLimit,
      limit: safeLimit,
      remaining,
      resetAtEpochSec,
      retryAfterSeconds,
    };
  }
}
