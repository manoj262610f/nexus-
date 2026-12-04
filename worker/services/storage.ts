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

export interface StorageAdapter {
  readonly mode: 'FIRESTORE' | 'DEMO_ADAPTER';
  ensureInitialized(): Promise<void>;
  resetDemoData(actor: string): Promise<void>;
  resetScenario(incidentId: string, actor: string): Promise<{ ok: boolean; incident: Incident | null }>;
  injectQBiteScenario(scenarioId: string, actor: string): Promise<{ ok: boolean; incident: Incident | null }>;
  resetQBiteScenario(scenarioId: string, actor: string): Promise<{ ok: boolean; incident: Incident | null }>;
  resetAllQBiteScenarios(actor: string): Promise<void>;
  checkConnectivity(): Promise<{ ok: boolean; detail: string }>;

  getEnvironmentMode(): Promise<SimulationEnvironmentMode>;
  setEnvironmentMode(mode: SimulationEnvironmentMode): Promise<SimulationEnvironmentMode>;

  getIntegrationMode(): Promise<QBiteIntegrationMode>;
  setIntegrationMode(mode: QBiteIntegrationMode): Promise<QBiteIntegrationMode>;
  getLastIntegrationTest(): Promise<IntegrationStatusReport['lastTestResult']>;
  setLastIntegrationTest(result: IntegrationStatusReport['lastTestResult']): Promise<void>;

  listIncidents(): Promise<Incident[]>;
  getIncident(id: string): Promise<Incident | null>;
  getIncidentBundle(id: string): Promise<IncidentDetailBundle | null>;
  createIncident(incident: Incident): Promise<void>;
  updateIncident(id: string, patch: Partial<Incident>): Promise<Incident | null>;
  deleteIncident(id: string): Promise<boolean>;
  nextIncidentId(): Promise<string>;

  addNote(note: IncidentNote): Promise<void>;
  listLogs(incidentId?: string): Promise<DiagnosticLogRecord[]>;
  addLog(log: DiagnosticLogRecord): Promise<void>;

  listInvestigations(incidentId?: string): Promise<InvestigationRecord[]>;
  addInvestigation(investigation: InvestigationRecord): Promise<void>;

  listRecoveryPlans(incidentId?: string): Promise<RecoveryPlan[]>;
  getRecoveryPlan(planId: string): Promise<RecoveryPlan | null>;
  addRecoveryPlan(plan: RecoveryPlan): Promise<void>;
  updateRecoveryPlan(planId: string, patch: Partial<RecoveryPlan>): Promise<void>;

  listApprovals(incidentId?: string): Promise<ApprovalRecord[]>;
  getApproval(approvalId: string): Promise<ApprovalRecord | null>;
  addApproval(approval: ApprovalRecord): Promise<void>;
  updateApproval(approvalId: string, patch: Partial<ApprovalRecord>): Promise<void>;

  listExecutions(incidentId?: string): Promise<ExecutionRecord[]>;
  getExecution(executionId: string): Promise<ExecutionRecord | null>;
  addExecution(execution: ExecutionRecord): Promise<void>;
  updateExecution(executionId: string, patch: Partial<ExecutionRecord>): Promise<void>;

  listRunbooks(): Promise<RunbookRecord[]>;
  getRunbook(id: string): Promise<RunbookRecord | null>;
  saveRunbook(runbook: RunbookRecord): Promise<void>;
  deleteRunbook(id: string): Promise<boolean>;

  listTriageResults(incidentId?: string): Promise<AITriageResult[]>;
  addTriageResult(triage: AITriageResult): Promise<void>;

  listTickets(): Promise<ITTicket[]>;
  getTicket(ticketId: string): Promise<ITTicket | null>;
  getTicketByIncident(incidentId: string): Promise<ITTicket | null>;
  upsertTicket(ticket: ITTicket): Promise<void>;

  listAuditLogs(incidentId?: string): Promise<AuditLogRecord[]>;
  addAuditLog(audit: AuditLogRecord): Promise<void>;

  listSystemEvents(limit?: number): Promise<SystemEventRecord[]>;
  addSystemEvent(event: SystemEventRecord): Promise<void>;

  recordQBiteEvent(event: QBiteOperationalEventRecord): Promise<{
    accepted: boolean;
    duplicate: boolean;
    event: QBiteOperationalEventRecord;
  }>;
  listQBiteEvents(limit?: number): Promise<QBiteOperationalEventRecord[]>;

  checkAndConsumeRateLimit(params: {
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
  }>;
}
