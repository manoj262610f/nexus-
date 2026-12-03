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

export interface StorageAdapter {
  readonly mode: 'CLOUDFLARE_D1' | 'DEMO_ADAPTER';
  ensureInitialized(): Promise<void>;
  resetDemoData(actor: string): Promise<void>;
  resetScenario(incidentId: string, actor: string): Promise<{ ok: boolean; incident: Incident | null }>;
  checkConnectivity(): Promise<{ ok: boolean; detail: string }>;

  getEnvironmentMode(): Promise<SimulationEnvironmentMode>;
  setEnvironmentMode(mode: SimulationEnvironmentMode): Promise<SimulationEnvironmentMode>;

  listIncidents(): Promise<Incident[]>;
  getIncident(id: string): Promise<Incident | null>;
  getIncidentBundle(id: string): Promise<IncidentDetailBundle | null>;
  createIncident(incident: Incident): Promise<void>;
  updateIncident(id: string, patch: Partial<Incident>): Promise<Incident | null>;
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
  addExecution(execution: ExecutionRecord): Promise<void>;

  listAuditLogs(incidentId?: string): Promise<AuditLogRecord[]>;
  addAuditLog(audit: AuditLogRecord): Promise<void>;

  listSystemEvents(limit?: number): Promise<SystemEventRecord[]>;
  addSystemEvent(event: SystemEventRecord): Promise<void>;
}
