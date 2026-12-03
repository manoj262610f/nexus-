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
import {
  buildScenarioBaselineData,
  createDemoSeedBundle,
  SEED_VERSION,
  type SeedBundle,
} from './seed';
import type { StorageAdapter } from './storage';

export interface DemoSnapshotHooks {
  loadSnapshot?: () => SeedBundle | null;
  saveSnapshot?: (bundle: SeedBundle) => void;
}

export class DemoStorageAdapter implements StorageAdapter {
  public readonly mode = 'DEMO_ADAPTER' as const;
  private store: SeedBundle | null = null;
  private initPromise: Promise<void> | null = null;
  private hooks: DemoSnapshotHooks;

  constructor(hooks: DemoSnapshotHooks = {}) {
    this.hooks = hooks;
  }

  private persist(): void {
    if (this.store && this.hooks.saveSnapshot) {
      try {
        this.hooks.saveSnapshot(this.store);
      } catch {
        // Non-fatal in preview environments without writable disk
      }
    }
  }

  public async ensureInitialized(): Promise<void> {
    if (this.store) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const loaded = this.hooks.loadSnapshot ? this.hooks.loadSnapshot() : null;
        if (
          loaded &&
          loaded.seedVersion === SEED_VERSION &&
          Array.isArray(loaded.incidents) &&
          loaded.incidents.length > 0
        ) {
          this.store = {
            ...loaded,
            environmentMode: loaded.environmentMode || 'INCIDENT',
          };
        } else {
          this.store = await createDemoSeedBundle();
          this.persist();
        }
      })();
    }
    await this.initPromise;
  }

  public async resetDemoData(actor: string): Promise<void> {
    this.store = await createDemoSeedBundle();
    this.store.auditLogs.unshift({
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId: null,
      eventType: 'DEMO_DATA_RESET',
      actor,
      description: 'Full NEXUS MART demo environment reset to the 5 baseline synthetic scenarios.',
      metadata: { demoReset: true, seedVersion: SEED_VERSION },
      createdAt: new Date().toISOString(),
    });
    this.persist();
  }

  public async resetScenario(
    incidentId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null }> {
    const db = await this.data();
    const baseline = await buildScenarioBaselineData(incidentId);
    if (!baseline) {
      return { ok: false, incident: null };
    }

    // Restore target incident without touching unrelated incidents or append-only audit logs
    const idx = db.incidents.findIndex((i) => i.id === incidentId);
    if (idx !== -1) {
      db.incidents[idx] = baseline.incident;
    } else {
      db.incidents.unshift(baseline.incident);
    }

    // Restore target scenario's synthetic logs, notes, and active workflow state
    db.logs = db.logs.filter((l) => l.incidentId !== incidentId);
    db.logs.unshift(baseline.log);

    db.notes = db.notes.filter((n) => n.incidentId !== incidentId);
    if (baseline.note) db.notes.push(baseline.note);

    db.investigations = db.investigations.filter((inv) => inv.incidentId !== incidentId);
    if (baseline.investigation) db.investigations.unshift(baseline.investigation);

    db.recoveryPlans = db.recoveryPlans.filter((p) => p.incidentId !== incidentId);
    if (baseline.recoveryPlan) db.recoveryPlans.unshift(baseline.recoveryPlan);

    db.approvals = db.approvals.filter((a) => a.incidentId !== incidentId);
    if (baseline.approval) db.approvals.unshift(baseline.approval);

    // Keep historical executions in a safe archived state or reset active execution state for repeatability
    db.executions = db.executions.filter((e) => e.incidentId !== incidentId);
    if (baseline.execution) db.executions.unshift(baseline.execution);

    // Append SCENARIO_RESET to append-only audit log (never delete existing audit records)
    db.auditLogs.unshift({
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId,
      eventType: 'SCENARIO_RESET',
      actor,
      description: `Scenario ${incidentId} (${baseline.incident.affectedService}) reset to initial synthetic baseline; unrelated incidents and audit history preserved.`,
      metadata: { scenarioId: incidentId, service: baseline.incident.affectedService },
      createdAt: new Date().toISOString(),
    });

    db.environmentMode = 'INCIDENT';
    this.persist();
    return { ok: true, incident: baseline.incident };
  }

  public async getEnvironmentMode(): Promise<SimulationEnvironmentMode> {
    const db = await this.data();
    return db.environmentMode || 'INCIDENT';
  }

  public async setEnvironmentMode(mode: SimulationEnvironmentMode): Promise<SimulationEnvironmentMode> {
    const db = await this.data();
    db.environmentMode = mode;
    this.persist();
    return mode;
  }

  public async checkConnectivity(): Promise<{ ok: boolean; detail: string }> {
    await this.ensureInitialized();
    return {
      ok: true,
      detail: 'Demo Persistence Adapter active (Cloudflare D1 binding not present in preview environment).',
    };
  }

  private async data(): Promise<SeedBundle> {
    await this.ensureInitialized();
    return this.store!;
  }

  public async listIncidents(): Promise<Incident[]> {
    const db = await this.data();
    return [...db.incidents].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async getIncident(id: string): Promise<Incident | null> {
    const db = await this.data();
    return db.incidents.find((i) => i.id === id) ?? null;
  }

  public async getIncidentBundle(id: string): Promise<IncidentDetailBundle | null> {
    const db = await this.data();
    const incident = db.incidents.find((i) => i.id === id);
    if (!incident) return null;
    return {
      incident,
      notes: db.notes.filter((n) => n.incidentId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      logs: db.logs.filter((l) => l.incidentId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      investigations: db.investigations
        .filter((inv) => inv.incidentId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      recoveryPlans: db.recoveryPlans
        .filter((p) => p.incidentId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      approvals: db.approvals
        .filter((a) => a.incidentId === id)
        .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)),
      executions: db.executions
        .filter((e) => e.incidentId === id)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
      auditLogs: db.auditLogs
        .filter((a) => a.incidentId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
  }

  public async nextIncidentId(): Promise<string> {
    const db = await this.data();
    const maxNum = db.incidents.reduce((max, inc) => {
      const match = inc.id.match(/^INC-(\d+)$/);
      const num = match ? parseInt(match[1], 10) : 1000;
      return Math.max(max, num);
    }, 1000);
    return `INC-${maxNum + 1}`;
  }

  public async createIncident(incident: Incident): Promise<void> {
    const db = await this.data();
    db.incidents.unshift(incident);
    this.persist();
  }

  public async updateIncident(id: string, patch: Partial<Incident>): Promise<Incident | null> {
    const db = await this.data();
    const idx = db.incidents.findIndex((i) => i.id === id);
    if (idx === -1) return null;
    db.incidents[idx] = { ...db.incidents[idx], ...patch, updatedAt: new Date().toISOString() };
    this.persist();
    return db.incidents[idx];
  }

  public async addNote(note: IncidentNote): Promise<void> {
    const db = await this.data();
    db.notes.push(note);
    this.persist();
  }

  public async listLogs(incidentId?: string): Promise<DiagnosticLogRecord[]> {
    const db = await this.data();
    const filtered = incidentId ? db.logs.filter((l) => l.incidentId === incidentId) : db.logs;
    return [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addLog(log: DiagnosticLogRecord): Promise<void> {
    const db = await this.data();
    db.logs.unshift(log);
    this.persist();
  }

  public async listInvestigations(incidentId?: string): Promise<InvestigationRecord[]> {
    const db = await this.data();
    const filtered = incidentId ? db.investigations.filter((i) => i.incidentId === incidentId) : db.investigations;
    return [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addInvestigation(investigation: InvestigationRecord): Promise<void> {
    const db = await this.data();
    db.investigations.unshift(investigation);
    this.persist();
  }

  public async listRecoveryPlans(incidentId?: string): Promise<RecoveryPlan[]> {
    const db = await this.data();
    const filtered = incidentId ? db.recoveryPlans.filter((p) => p.incidentId === incidentId) : db.recoveryPlans;
    return [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async getRecoveryPlan(planId: string): Promise<RecoveryPlan | null> {
    const db = await this.data();
    return db.recoveryPlans.find((p) => p.id === planId) ?? null;
  }

  public async addRecoveryPlan(plan: RecoveryPlan): Promise<void> {
    const db = await this.data();
    db.recoveryPlans.unshift(plan);
    this.persist();
  }

  public async updateRecoveryPlan(planId: string, patch: Partial<RecoveryPlan>): Promise<void> {
    const db = await this.data();
    const idx = db.recoveryPlans.findIndex((p) => p.id === planId);
    if (idx !== -1) {
      db.recoveryPlans[idx] = { ...db.recoveryPlans[idx], ...patch, updatedAt: new Date().toISOString() };
      this.persist();
    }
  }

  public async listApprovals(incidentId?: string): Promise<ApprovalRecord[]> {
    const db = await this.data();
    const filtered = incidentId ? db.approvals.filter((a) => a.incidentId === incidentId) : db.approvals;
    return [...filtered].sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  }

  public async getApproval(approvalId: string): Promise<ApprovalRecord | null> {
    const db = await this.data();
    return db.approvals.find((a) => a.id === approvalId) ?? null;
  }

  public async addApproval(approval: ApprovalRecord): Promise<void> {
    const db = await this.data();
    db.approvals.unshift(approval);
    this.persist();
  }

  public async updateApproval(approvalId: string, patch: Partial<ApprovalRecord>): Promise<void> {
    const db = await this.data();
    const idx = db.approvals.findIndex((a) => a.id === approvalId);
    if (idx !== -1) {
      db.approvals[idx] = { ...db.approvals[idx], ...patch };
      this.persist();
    }
  }

  public async listExecutions(incidentId?: string): Promise<ExecutionRecord[]> {
    const db = await this.data();
    const filtered = incidentId ? db.executions.filter((e) => e.incidentId === incidentId) : db.executions;
    return [...filtered].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public async addExecution(execution: ExecutionRecord): Promise<void> {
    const db = await this.data();
    db.executions.unshift(execution);
    this.persist();
  }

  public async listAuditLogs(incidentId?: string): Promise<AuditLogRecord[]> {
    const db = await this.data();
    const filtered = incidentId ? db.auditLogs.filter((a) => a.incidentId === incidentId) : db.auditLogs;
    return [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addAuditLog(audit: AuditLogRecord): Promise<void> {
    const db = await this.data();
    db.auditLogs.unshift(audit);
    this.persist();
  }

  public async listSystemEvents(limit = 25): Promise<SystemEventRecord[]> {
    const db = await this.data();
    return [...db.systemEvents].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }

  public async addSystemEvent(event: SystemEventRecord): Promise<void> {
    const db = await this.data();
    db.systemEvents.unshift(event);
    if (db.systemEvents.length > 100) db.systemEvents.length = 100;
    this.persist();
  }
}
