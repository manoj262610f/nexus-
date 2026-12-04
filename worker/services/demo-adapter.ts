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
import { ensureCompleteInvestigationRecord } from './gemini';
import { PREDEFINED_RUNBOOKS } from './runbook-engine';
import {
  buildScenarioBaselineData,
  createDemoSeedBundle,
  QBITE_SCENARIOS,
  SEED_VERSION,
  type SeedBundle,
} from './seed';
import type { StorageAdapter } from './storage';
import { createTicketForIncident } from './ticket-engine';
import { deterministicTriage } from './triage-engine';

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
            integrationMode: loaded.integrationMode || 'SIMULATION',
            lastIntegrationTest: loaded.lastIntegrationTest ?? null,
            runbooks: Array.isArray(loaded.runbooks) && loaded.runbooks.length > 0 ? loaded.runbooks : PREDEFINED_RUNBOOKS.map((r) => ({ ...r })),
            triageResults: Array.isArray(loaded.triageResults) ? loaded.triageResults : [],
            tickets: Array.isArray(loaded.tickets) ? loaded.tickets : [],
            qbiteEvents: Array.isArray(loaded.qbiteEvents) ? loaded.qbiteEvents : [],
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
      description: 'Full QBite – SVCE Smart Cafe & NEXUS benchmark demo environment reset to baseline synthetic scenarios.',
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

    const idx = db.incidents.findIndex((i) => i.id === incidentId);
    if (idx !== -1) {
      db.incidents[idx] = baseline.incident;
    } else {
      db.incidents.unshift(baseline.incident);
    }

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

    db.executions = db.executions.filter((e) => e.incidentId !== incidentId);
    if (baseline.execution) db.executions.unshift(baseline.execution);

    db.triageResults = db.triageResults.filter((t) => t.incidentId !== incidentId);
    let triage: AITriageResult | null = null;
    if (baseline.incident.status !== 'OPEN') {
      triage = deterministicTriage({
        incident: baseline.incident,
        logs: [baseline.log],
        runbooks: db.runbooks,
        autoProcessed: true,
      });
      db.triageResults.unshift(triage);
    }
    const matchedRb = triage?.recommendedRunbookId
      ? db.runbooks.find((r) => r.id === triage?.recommendedRunbookId) || null
      : null;
    const resetTicket = createTicketForIncident({
      incident: baseline.incident,
      actor,
      triage,
      runbook: matchedRb,
      plan: baseline.recoveryPlan || null,
      approval: baseline.approval || null,
      execution: baseline.execution || null,
      aiDiagnosis: baseline.investigation?.report?.primaryRootCause || triage?.detectedIssue || null,
    });
    db.tickets = [resetTicket, ...db.tickets.filter((t) => t.incidentId !== incidentId)];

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

  public async injectQBiteScenario(
    scenarioId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null }> {
    const db = await this.data();
    const baseline = await buildScenarioBaselineData(scenarioId, { forceOpenInjected: true });
    if (!baseline) {
      return { ok: false, incident: null };
    }

    const idx = db.incidents.findIndex((i) => i.id === scenarioId);
    if (idx !== -1) {
      db.incidents[idx] = baseline.incident;
    } else {
      db.incidents.unshift(baseline.incident);
    }

    db.logs = db.logs.filter((l) => l.incidentId !== scenarioId);
    db.logs.unshift(baseline.log);

    db.notes = db.notes.filter((n) => n.incidentId !== scenarioId);
    db.investigations = db.investigations.filter((inv) => inv.incidentId !== scenarioId);
    db.recoveryPlans = db.recoveryPlans.filter((p) => p.incidentId !== scenarioId);
    db.approvals = db.approvals.filter((a) => a.incidentId !== scenarioId);
    db.executions = db.executions.filter((e) => e.incidentId !== scenarioId);
    db.triageResults = db.triageResults.filter((t) => t.incidentId !== scenarioId);

    const injectedTicket = createTicketForIncident({
      incident: baseline.incident,
      actor,
    });
    db.tickets = [injectedTicket, ...db.tickets.filter((t) => t.incidentId !== scenarioId)];

    db.auditLogs.unshift({
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId: scenarioId,
      eventType: 'QBITE_INCIDENT_INJECTED',
      actor,
      description: `Injected QBite incident ${scenarioId} (${baseline.incident.title}) degrading ${baseline.incident.affectedService} inside synthetic sandbox.`,
      metadata: { scenarioId, service: baseline.incident.affectedService, simulated: true },
      createdAt: new Date().toISOString(),
    });

    db.environmentMode = 'INCIDENT';
    this.persist();
    return { ok: true, incident: baseline.incident };
  }

  public async resetQBiteScenario(
    scenarioId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null }> {
    const db = await this.data();
    const sc = QBITE_SCENARIOS.find((s) => s.incidentId === scenarioId);
    if (!sc) return { ok: false, incident: null };

    const baseline = await buildScenarioBaselineData(scenarioId);
    if (!baseline) return { ok: false, incident: null };

    const now = new Date().toISOString();
    const clearedIncident: Incident = {
      ...baseline.incident,
      status: 'RESOLVED',
      acknowledgedAt: baseline.incident.acknowledgedAt || now,
      resolvedAt: now,
      updatedAt: now,
    };

    const idx = db.incidents.findIndex((i) => i.id === scenarioId);
    if (idx !== -1) db.incidents[idx] = clearedIncident;
    else db.incidents.unshift(clearedIncident);

    db.logs = db.logs.filter((l) => l.incidentId !== scenarioId);
    db.logs.unshift(baseline.log);
    db.recoveryPlans = db.recoveryPlans.filter((p) => p.incidentId !== scenarioId);
    db.approvals = db.approvals.filter((a) => a.incidentId !== scenarioId);
    db.executions = db.executions.filter((e) => e.incidentId !== scenarioId);
    db.triageResults = db.triageResults.filter((t) => t.incidentId !== scenarioId);

    const clearedTicket = createTicketForIncident({
      incident: clearedIncident,
      actor,
      aiDiagnosis: baseline.investigation?.report?.primaryRootCause || null,
    });
    db.tickets = [clearedTicket, ...db.tickets.filter((t) => t.incidentId !== scenarioId)];

    db.auditLogs.unshift({
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId: scenarioId,
      eventType: 'QBITE_SCENARIO_RESET',
      actor,
      description: `Reset QBite scenario ${scenarioId} (${sc.service}) to healthy simulation baseline.`,
      metadata: { scenarioId, service: sc.service },
      createdAt: now,
    });

    this.persist();
    return { ok: true, incident: clearedIncident };
  }

  public async resetAllQBiteScenarios(actor: string): Promise<void> {
    for (const sc of QBITE_SCENARIOS) {
      await this.resetQBiteScenario(sc.incidentId, actor);
    }
    const db = await this.data();
    db.auditLogs.unshift({
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId: null,
      eventType: 'QBITE_SCENARIO_RESET',
      actor,
      description: 'Reset all 6 QBite simulation scenarios to clean healthy baseline.',
      metadata: { count: QBITE_SCENARIOS.length },
      createdAt: new Date().toISOString(),
    });
    this.persist();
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

  public async getIntegrationMode(): Promise<QBiteIntegrationMode> {
    const db = await this.data();
    return db.integrationMode || 'SIMULATION';
  }

  public async setIntegrationMode(mode: QBiteIntegrationMode): Promise<QBiteIntegrationMode> {
    const db = await this.data();
    db.integrationMode = mode;
    this.persist();
    return mode;
  }

  public async getLastIntegrationTest(): Promise<IntegrationStatusReport['lastTestResult']> {
    const db = await this.data();
    return db.lastIntegrationTest ?? null;
  }

  public async setLastIntegrationTest(result: IntegrationStatusReport['lastTestResult']): Promise<void> {
    const db = await this.data();
    db.lastIntegrationTest = result;
    this.persist();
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
        .map((inv) => ensureCompleteInvestigationRecord(inv, incident))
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
      ticket: db.tickets.find((t) => t.incidentId === id) || null,
      latestTriage:
        db.triageResults
          .filter((t) => t.incidentId === id)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] || null,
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

  public async deleteIncident(id: string): Promise<boolean> {
    const db = await this.data();
    const exists = db.incidents.some((i) => i.id === id);
    if (!exists) return false;
    db.incidents = db.incidents.filter((i) => i.id !== id);
    db.notes = db.notes.filter((n) => n.incidentId !== id);
    db.logs = db.logs.filter((l) => l.incidentId !== id);
    db.investigations = db.investigations.filter((inv) => inv.incidentId !== id);
    db.recoveryPlans = db.recoveryPlans.filter((p) => p.incidentId !== id);
    db.approvals = db.approvals.filter((a) => a.incidentId !== id);
    db.executions = db.executions.filter((e) => e.incidentId !== id);
    db.triageResults = db.triageResults.filter((t) => t.incidentId !== id);
    db.tickets = db.tickets.filter((t) => t.incidentId !== id);
    this.persist();
    return true;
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
    return [...filtered]
      .map((inv) => ensureCompleteInvestigationRecord(inv))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addInvestigation(investigation: InvestigationRecord): Promise<void> {
    const db = await this.data();
    db.investigations.unshift(ensureCompleteInvestigationRecord(investigation));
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

  public async getExecution(executionId: string): Promise<ExecutionRecord | null> {
    const db = await this.data();
    return db.executions.find((e) => e.id === executionId) ?? null;
  }

  public async addExecution(execution: ExecutionRecord): Promise<void> {
    const db = await this.data();
    db.executions.unshift(execution);
    this.persist();
  }

  public async updateExecution(executionId: string, patch: Partial<ExecutionRecord>): Promise<void> {
    const db = await this.data();
    const idx = db.executions.findIndex((e) => e.id === executionId);
    if (idx !== -1) {
      db.executions[idx] = { ...db.executions[idx], ...patch };
      this.persist();
    }
  }

  public async listRunbooks(): Promise<RunbookRecord[]> {
    const db = await this.data();
    return [...db.runbooks].sort((a, b) => a.id.localeCompare(b.id));
  }

  public async getRunbook(id: string): Promise<RunbookRecord | null> {
    const db = await this.data();
    return db.runbooks.find((r) => r.id === id) ?? null;
  }

  public async saveRunbook(runbook: RunbookRecord): Promise<void> {
    const db = await this.data();
    const idx = db.runbooks.findIndex((r) => r.id === runbook.id);
    if (idx !== -1) {
      db.runbooks[idx] = runbook;
    } else {
      db.runbooks.push(runbook);
    }
    this.persist();
  }

  public async deleteRunbook(id: string): Promise<boolean> {
    const db = await this.data();
    const exists = db.runbooks.some((r) => r.id === id);
    if (!exists) return false;
    db.runbooks = db.runbooks.filter((r) => r.id !== id);
    this.persist();
    return true;
  }

  public async listTriageResults(incidentId?: string): Promise<AITriageResult[]> {
    const db = await this.data();
    const filtered = incidentId ? db.triageResults.filter((t) => t.incidentId === incidentId) : db.triageResults;
    return [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addTriageResult(triage: AITriageResult): Promise<void> {
    const db = await this.data();
    db.triageResults.unshift(triage);
    this.persist();
  }

  public async listTickets(): Promise<ITTicket[]> {
    const db = await this.data();
    return [...db.tickets].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async getTicket(ticketId: string): Promise<ITTicket | null> {
    const db = await this.data();
    return db.tickets.find((t) => t.id === ticketId) ?? null;
  }

  public async getTicketByIncident(incidentId: string): Promise<ITTicket | null> {
    const db = await this.data();
    return db.tickets.find((t) => t.incidentId === incidentId) ?? null;
  }

  public async upsertTicket(ticket: ITTicket): Promise<void> {
    const db = await this.data();
    const idx = db.tickets.findIndex((t) => t.id === ticket.id || t.incidentId === ticket.incidentId);
    if (idx !== -1) {
      db.tickets[idx] = ticket;
    } else {
      db.tickets.unshift(ticket);
    }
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

  public async recordQBiteEvent(event: QBiteOperationalEventRecord): Promise<{
    accepted: boolean;
    duplicate: boolean;
    event: QBiteOperationalEventRecord;
  }> {
    const db = await this.data();
    const list = (db.qbiteEvents ??= []);
    const existing = list.find(
      (item) => item.sourceId === event.sourceId && item.eventId === event.eventId
    );
    if (existing) {
      return {
        accepted: false,
        duplicate: true,
        event: existing,
      };
    }

    list.unshift(event);
    if (list.length > 500) list.length = 500;
    this.persist();

    return {
      accepted: true,
      duplicate: false,
      event,
    };
  }

  public async listQBiteEvents(limit = 50): Promise<QBiteOperationalEventRecord[]> {
    const db = await this.data();
    const list = db.qbiteEvents || [];
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    return [...list].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, safeLimit);
  }

  private rateLimitBuckets = new Map<string, { windowStartMs: number; count: number }>();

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

    if (this.rateLimitBuckets.size > 2000) {
      for (const [k, v] of this.rateLimitBuckets.entries()) {
        if (nowMs - v.windowStartMs >= windowMs) {
          this.rateLimitBuckets.delete(k);
        }
      }
    }

    const existing = this.rateLimitBuckets.get(params.key);
    let bucket: { windowStartMs: number; count: number };
    if (!existing || nowMs - existing.windowStartMs >= windowMs) {
      bucket = { windowStartMs: nowMs, count: 1 };
    } else {
      bucket = { windowStartMs: existing.windowStartMs, count: existing.count + 1 };
    }
    this.rateLimitBuckets.set(params.key, bucket);

    const resetMs = bucket.windowStartMs + windowMs;
    const resetAtEpochSec = Math.ceil(resetMs / 1000);
    const retryAfterSeconds = Math.max(1, Math.ceil((resetMs - nowMs) / 1000));
    const remaining = Math.max(0, safeLimit - bucket.count);

    return {
      allowed: bucket.count <= safeLimit,
      limit: safeLimit,
      remaining,
      resetAtEpochSec,
      retryAfterSeconds,
    };
  }
}
