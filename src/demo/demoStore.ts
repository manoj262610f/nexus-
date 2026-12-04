import type {
  DemoScenarioKey,
  Incident,
  IncidentCategory,
  IncidentSeverity,
  TelemetryTimePoint,
} from '../types/nexus';
import {
  analyzeDemoLogs,
  appendTelemetryPoint,
  buildDemoTicketFromIncident,
  makeAuditLog,
  makeId,
} from './demoEngines';
import {
  createInitialDemoState,
  DEMO_STATE_VERSION,
  QBITE_SEVEN_SCENARIO_TEMPLATES,
  type DemoSimulationState,
} from './demoSeed';

const STORAGE_KEY = 'nexus_demo_state_v2';

type StoreListener = (state: DemoSimulationState) => void;

class DemoSimulationStore {
  private state: DemoSimulationState | null = null;
  private listeners = new Set<StoreListener>();

  private loadFromStorage(): DemoSimulationState | null {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as DemoSimulationState;
      if (parsed && parsed.version === DEMO_STATE_VERSION && Array.isArray(parsed.incidents)) {
        return parsed;
      }
    } catch {
      // Ignore corrupted localStorage
    }
    return null;
  }

  public save(): void {
    if (!this.state) return;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch {
        // Ignore storage quota errors
      }
    }
    this.emit();
  }

  private emit(): void {
    if (!this.state) return;
    const current = this.state;
    this.listeners.forEach((fn) => fn(current));
  }

  public subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getState(): DemoSimulationState {
    if (!this.state) {
      this.state = this.loadFromStorage() || createInitialDemoState();
      if (!this.loadFromStorage()) {
        this.save();
      }
    }
    return this.state;
  }

  public resetAll(actor = 'Demo Operator'): DemoSimulationState {
    this.state = createInitialDemoState();
    this.state.auditLogs.unshift(
      makeAuditLog({
        incidentId: null,
        eventType: 'DEMO_DATA_RESET',
        actor,
        description: 'Reset entire QBite Demo simulation sandbox to clean baseline state.',
      })
    );
    this.save();
    return this.state;
  }

  public stepTick(): TelemetryTimePoint {
    const s = this.getState();
    s.tickCount += 1;
    s.lastTickAt = new Date().toISOString();
    const point = appendTelemetryPoint(s);
    this.save();
    return point;
  }

  public injectScenario(params: {
    scenarioKeyOrIncidentId: DemoScenarioKey | string;
    actor: string;
    severity?: IncidentSeverity;
    affectedService?: string;
    description?: string;
    title?: string;
  }): { incident: Incident; scenarioName: string } {
    const s = this.getState();
    const template =
      QBITE_SEVEN_SCENARIO_TEMPLATES.find(
        (t) => t.key === params.scenarioKeyOrIncidentId || t.incidentId === params.scenarioKeyOrIncidentId
      ) || QBITE_SEVEN_SCENARIO_TEMPLATES[0];

    const now = new Date().toISOString();
    const targetService = params.affectedService || template.service;
    const severity = params.severity || template.severity;
    const isStandardTemplateId = !params.affectedService && !params.description && !params.severity;
    const incidentId = isStandardTemplateId ? template.incidentId : makeId('INC-QB');

    const analyzed = analyzeDemoLogs(template.syntheticLogs.join('\n'));
    const incident: Incident = {
      id: incidentId,
      title: params.title || `[Injected] ${template.name}`,
      description:
        params.description?.trim() ||
        `[QBite Fault Injection · ${template.key}] ${template.technicalDescription} Business impact: ${template.businessImpact}`,
      category: template.category as IncidentCategory,
      severity,
      status: 'OPEN',
      affectedApplication: 'QBite – SVCE Smart Cafe',
      affectedService: targetService,
      environment: 'qbite-demo-sandbox',
      source: `${template.code} Fault Injection Lab`,
      reporter: params.actor || 'Demo Incident Commander',
      isDemo: true,
      syntheticTelemetry: {
        healthStatus: severity === 'CRITICAL' ? 'UNHEALTHY' : 'DEGRADED',
        httpCode: template.httpCode,
        cpuPercent: template.cpuPercent,
        memoryPercent: template.memoryPercent,
        responseTimeMs: template.responseTimeMs,
        errorRatePercent: template.errorRatePercent,
        requestCount: 1540,
        latencyStatus: template.syncState || template.poolState || 'injected fault',
        poolState: template.poolState,
        syncState: template.syncState,
        note: `Injected via Demo Scenario Lab (${template.key})`,
      },
      acknowledgedAt: null,
      resolvedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    // Replace existing incident if standard ID, else prepend
    s.incidents = [incident, ...s.incidents.filter((i) => i.id !== incident.id)];
    s.logs = [
      {
        id: makeId('LOG'),
        incidentId: incident.id,
        sourceName: `${targetService}-injected.log`,
        rawContent: template.syntheticLogs.join('\n'),
        parsedEntries: analyzed.parsedEntries,
        analysisSummary: analyzed.analysisSummary,
        entryCount: analyzed.parsedEntries.length,
        errorCount: analyzed.analysisSummary.errorCount + analyzed.analysisSummary.criticalCount,
        warningCount: analyzed.analysisSummary.warningCount,
        submittedBy: params.actor,
        createdAt: now,
      },
      ...s.logs.filter((l) => l.incidentId !== incident.id),
    ];

    s.investigations = s.investigations.filter((inv) => inv.incidentId !== incident.id);
    s.recoveryPlans = s.recoveryPlans.filter((p) => p.incidentId !== incident.id);
    s.approvals = s.approvals.filter((a) => a.incidentId !== incident.id);
    s.executions = s.executions.filter((e) => e.incidentId !== incident.id);
    s.triageResults = s.triageResults.filter((t) => t.incidentId !== incident.id);

    const ticket = buildDemoTicketFromIncident(incident, params.actor);
    s.tickets = [ticket, ...s.tickets.filter((t) => t.incidentId !== incident.id)];

    s.serviceOverrides[targetService] = {
      healthStatus: severity === 'CRITICAL' ? 'UNHEALTHY' : 'DEGRADED',
      httpCode: template.httpCode,
      cpuPercent: template.cpuPercent,
      memoryPercent: template.memoryPercent,
      responseTimeMs: template.responseTimeMs,
      errorRatePercent: template.errorRatePercent,
      queueProcessingTimeMs: template.queueProcessingTimeMs,
      failedRequests: template.failedRequests,
      dbWritesPerSec: template.dbWritesPerSec,
      dbReadsPerSec: template.dbReadsPerSec,
      poolUsage: template.poolState,
      paymentConnectivity: template.syncState,
      note: `Fault injected (${template.key}) by ${params.actor}`,
      updatedAt: now,
    };

    s.environmentMode = 'INCIDENT';
    s.activeScenarioName = template.name;
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: incident.id,
        eventType: 'QBITE_INCIDENT_INJECTED',
        actor: params.actor,
        description: `Injected scenario ${template.key} (${template.name}) on ${targetService} (${severity}).`,
        metadata: { scenarioKey: template.key, service: targetService, severity },
      })
    );

    s.tickCount += 1;
    s.lastTickAt = now;
    appendTelemetryPoint(s);
    this.save();

    return { incident, scenarioName: template.name };
  }
}

export const demoStore = new DemoSimulationStore();
