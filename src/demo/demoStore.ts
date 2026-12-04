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
  FALSE_POSITIVE_SCENARIO,
  NEXUS_LEGACY_BENCHMARK_SCENARIOS,
  QBITE_NINE_SERVICES,
  QBITE_SEVEN_SCENARIO_TEMPLATES,
  type DemoSimulationState,
  type ScenarioInjectionTemplate,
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
    const lookup = params.scenarioKeyOrIncidentId;

    const qbiteTemplate: ScenarioInjectionTemplate | undefined = QBITE_SEVEN_SCENARIO_TEMPLATES.find(
      (t) => t.key === lookup || t.incidentId === lookup || t.code === lookup
    );
    const scenarioTemplate =
      qbiteTemplate
        ? null
        : lookup === FALSE_POSITIVE_SCENARIO.incidentId || lookup === FALSE_POSITIVE_SCENARIO.code
          ? FALSE_POSITIVE_SCENARIO
          : NEXUS_LEGACY_BENCHMARK_SCENARIOS.find(
              (sc) => sc.incidentId === lookup || sc.code === lookup || sc.name === lookup
            ) || null;

    const fallbackTpl = qbiteTemplate || (!scenarioTemplate ? QBITE_SEVEN_SCENARIO_TEMPLATES[0] : null);
    const activeMeta = fallbackTpl
      ? {
          incidentId: fallbackTpl.incidentId,
          code: fallbackTpl.code,
          keyLabel: fallbackTpl.key,
          name: fallbackTpl.name,
          severity: fallbackTpl.severity as IncidentSeverity,
          category: fallbackTpl.category as IncidentCategory,
          service: fallbackTpl.service,
          businessImpact: fallbackTpl.businessImpact,
          technicalDescription: fallbackTpl.technicalDescription,
          syntheticLogs: fallbackTpl.syntheticLogs,
          httpCode: fallbackTpl.httpCode,
          cpuPercent: fallbackTpl.cpuPercent,
          memoryPercent: fallbackTpl.memoryPercent,
          responseTimeMs: fallbackTpl.responseTimeMs,
          errorRatePercent: fallbackTpl.errorRatePercent,
          queueProcessingTimeMs: fallbackTpl.queueProcessingTimeMs,
          failedRequests: fallbackTpl.failedRequests,
          dbWritesPerSec: fallbackTpl.dbWritesPerSec,
          dbReadsPerSec: fallbackTpl.dbReadsPerSec,
          poolState: fallbackTpl.poolState,
          syncState: fallbackTpl.syncState,
          healthStatus: (fallbackTpl.severity === 'CRITICAL' ? 'UNHEALTHY' : 'DEGRADED') as 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY',
          isLegacy: false,
        }
      : {
          incidentId: scenarioTemplate!.incidentId,
          code: scenarioTemplate!.code,
          keyLabel: scenarioTemplate!.code,
          name: scenarioTemplate!.name,
          severity: scenarioTemplate!.severity as IncidentSeverity,
          category: (
            scenarioTemplate!.incidentId === 'INC-1003'
              ? 'DATABASE'
              : scenarioTemplate!.incidentId === 'INC-1004'
                ? 'NETWORK'
                : scenarioTemplate!.incidentId === 'INC-1002'
                  ? 'SERVER'
                  : 'APPLICATION'
          ) as IncidentCategory,
          service: scenarioTemplate!.service,
          businessImpact: scenarioTemplate!.businessImpact,
          technicalDescription: scenarioTemplate!.technicalDescription,
          syntheticLogs: scenarioTemplate!.syntheticLogs,
          httpCode: scenarioTemplate!.syntheticTelemetry.httpCode ?? 200,
          cpuPercent: scenarioTemplate!.syntheticTelemetry.cpuPercent ?? 30,
          memoryPercent: scenarioTemplate!.syntheticTelemetry.memoryPercent ?? 45,
          responseTimeMs: scenarioTemplate!.syntheticTelemetry.responseTimeMs ?? 40,
          errorRatePercent: scenarioTemplate!.syntheticTelemetry.errorRatePercent ?? 0.1,
          queueProcessingTimeMs: 40,
          failedRequests: scenarioTemplate!.syntheticTelemetry.healthStatus === 'HEALTHY' ? 0 : 48,
          dbWritesPerSec: undefined,
          dbReadsPerSec: undefined,
          poolState: scenarioTemplate!.syntheticTelemetry.poolState,
          syncState: scenarioTemplate!.syntheticTelemetry.paymentConnectivity,
          healthStatus: scenarioTemplate!.syntheticTelemetry.healthStatus || 'DEGRADED',
          isLegacy: scenarioTemplate!.enterpriseGroup === 'NEXUS_LEGACY',
        };

    const now = new Date().toISOString();
    const targetService = params.affectedService || activeMeta.service;
    const severity = params.severity || activeMeta.severity;
    const isStandardTemplateId = !params.affectedService && !params.description && !params.severity;
    const incidentId = isStandardTemplateId ? activeMeta.incidentId : makeId('INC-QB');

    const effectiveHealthStatus =
      params.severity && params.severity === 'CRITICAL'
        ? 'UNHEALTHY'
        : params.severity
          ? 'DEGRADED'
          : activeMeta.healthStatus;

    const analyzed = analyzeDemoLogs(activeMeta.syntheticLogs.join('\n'));
    const incident: Incident = {
      id: incidentId,
      title: params.title || (activeMeta.isLegacy ? `[Benchmark] ${activeMeta.name}` : `[Injected] ${activeMeta.name}`),
      description:
        params.description?.trim() ||
        `[${activeMeta.isLegacy ? 'NEXUS MART Benchmark' : 'QBite Fault Injection'} · ${activeMeta.keyLabel}] ${activeMeta.technicalDescription} Business impact: ${activeMeta.businessImpact}`,
      category: activeMeta.category,
      severity,
      status: 'OPEN',
      affectedApplication: activeMeta.isLegacy ? 'NEXUS MART E-Commerce Platform' : 'QBite – SVCE Smart Cafe',
      affectedService: targetService,
      environment: activeMeta.isLegacy ? 'demo-benchmark' : 'qbite-demo-sandbox',
      source: `${activeMeta.code} Fault Injection Lab`,
      reporter: params.actor || 'Demo Incident Commander',
      isDemo: true,
      syntheticTelemetry: {
        healthStatus: effectiveHealthStatus,
        httpCode: activeMeta.httpCode,
        cpuPercent: activeMeta.cpuPercent,
        memoryPercent: activeMeta.memoryPercent,
        responseTimeMs: activeMeta.responseTimeMs,
        errorRatePercent: activeMeta.errorRatePercent,
        requestCount: 1540,
        latencyStatus: activeMeta.syncState || activeMeta.poolState || (effectiveHealthStatus === 'HEALTHY' ? 'nominal' : 'injected fault'),
        poolState: activeMeta.poolState,
        syncState: activeMeta.syncState,
        note: `Injected via Demo Scenario Lab (${activeMeta.keyLabel})`,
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
        rawContent: activeMeta.syntheticLogs.join('\n'),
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

    const isQBiteTarget = QBITE_NINE_SERVICES.some((svc) => svc.id === targetService);
    if (isQBiteTarget && effectiveHealthStatus !== 'HEALTHY') {
      s.serviceOverrides[targetService] = {
        healthStatus: effectiveHealthStatus,
        httpCode: activeMeta.httpCode,
        cpuPercent: activeMeta.cpuPercent,
        memoryPercent: activeMeta.memoryPercent,
        responseTimeMs: activeMeta.responseTimeMs,
        errorRatePercent: activeMeta.errorRatePercent,
        queueProcessingTimeMs: activeMeta.queueProcessingTimeMs,
        failedRequests: activeMeta.failedRequests,
        dbWritesPerSec: activeMeta.dbWritesPerSec,
        dbReadsPerSec: activeMeta.dbReadsPerSec,
        poolUsage: activeMeta.poolState,
        paymentConnectivity: activeMeta.syncState,
        note: `Fault injected (${activeMeta.keyLabel}) by ${params.actor}`,
        updatedAt: now,
      };
    }

    if (effectiveHealthStatus !== 'HEALTHY') {
      s.environmentMode = 'INCIDENT';
      s.activeScenarioName = activeMeta.name;
    }
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: incident.id,
        eventType: 'QBITE_INCIDENT_INJECTED',
        actor: params.actor,
        description: `Injected scenario ${activeMeta.keyLabel} (${activeMeta.name}) on ${targetService} (${severity}).`,
        metadata: { scenarioKey: activeMeta.keyLabel, service: targetService, severity },
      })
    );

    s.tickCount += 1;
    s.lastTickAt = now;
    appendTelemetryPoint(s);
    this.save();

    return { incident, scenarioName: activeMeta.name };
  }
}

export const demoStore = new DemoSimulationStore();
