import type {
  AITriageResult,
  AiDiagnosticsReport,
  ApprovalRecord,
  AuditLogRecord,
  CopilotResponse,
  DashboardSummary,
  DemoScenario,
  DemoScenarioKey,
  DiagnosticLogRecord,
  EnterpriseSnapshot,
  ExecutionRecord,
  HealthCheckReport,
  ITTicket,
  Incident,
  IncidentAnalysisData,
  IncidentCategory,
  IncidentDetailBundle,
  IncidentNote,
  IncidentSeverity,
  IncidentStatus,
  IntegrationStatusReport,
  InvestigateIncidentData,
  LiveDemoTriggerResult,
  QBiteIntegrationMode,
  QBiteOperationalEventRecord,
  RecoveryActionType,
  RecoveryPlan,
  RunbookRecommendation,
  RunbookRecord,
  ScorecardMetrics,
  SimulatedFaultResult,
  SimulatedFaultType,
  SimulatedOrderFlowStep,
  SimulationEnvironmentMode,
  SimulationStreamEvent,
  SyntheticTelemetrySnapshot,
  TicketPriority,
  TicketStatus,
} from '../types/nexus';
import { ApiError } from '../services/apiError';
import {
  analyzeDemoLogs,
  answerDemoCopilotQuestion,
  appendTelemetryPoint,
  buildDemoCorrelationAndTimeline,
  buildDemoDashboardSummary,
  buildDemoEnterpriseSnapshot,
  buildDemoScorecard,
  buildDemoTicketFromIncident,
  buildDemoVirtualServices,
  computeOverallHealthScore,
  generateDemoAnalyticsCsv,
  generateDemoRecoveryPlan,
  makeAuditLog,
  makeId,
  recommendDemoRunbook,
  runDemoInvestigation,
  runDemoRecoveryExecution,
  runDemoTriage,
  validateDemoExecutionAuthorization,
} from './demoEngines';
import {
  appendDemoLogSequence,
  buildApprovalDecisionLogInputs,
  buildExecutionLogInputs,
  buildInvestigationLogInputs,
  buildRecoveryPlanLogInputs,
  buildScenarioFaultLogInputs,
  buildTriageLogInputs,
  exportDemoEventLogsCsv,
  filterDemoEventLogs,
  makeTraceId,
  type DemoLogFilterParams,
} from './demoLogEngine';
import { FALSE_POSITIVE_SCENARIO, QBITE_SEVEN_SCENARIO_TEMPLATES, QBITE_TOPOLOGY_EDGES } from './demoSeed';
import { demoStore } from './demoStore';

const delay = (ms = 40) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function updateEnvironmentIfClear(state: ReturnType<typeof demoStore.getState>): void {
  const hasOpen = state.incidents.some((i) => i.status !== 'RESOLVED' && i.status !== 'CLOSED');
  if (!hasOpen) {
    state.environmentMode = 'RECOVERED';
    state.activeScenarioName = 'All QBite Workflows Verified Healthy';
  }
}

export const demoProvider = {
  getHealth: async (): Promise<HealthCheckReport> => {
    const s = demoStore.getState();
    const services = buildDemoVirtualServices(s);
    const healthScore = computeOverallHealthScore(services);
    const checkedAt = new Date().toISOString();
    const aiDiagnostics: AiDiagnosticsReport = {
      provider: 'NEXUS Local Demo Engine (Simulated)',
      connectionState: 'SIMULATED AI CONNECTED',
      status: 'SIMULATED_CONNECTED',
      modelConfigured: 'simulated-demo-analyzer',
      apiKeyConfigured: false,
      lastSuccessfulHealthCheck: checkedAt,
      lastConnectionError: null,
      operatingMode: 'DEMO',
      checkedAt,
      endpointVerified: true,
      detail:
        'SIMULATED AI CONNECTED — Local deterministic investigation, triage, RCA & Copilot engines active (no external API calls).',
    };
    return {
      overallStatus: healthScore >= 85 ? 'HEALTHY' : 'DEGRADED',
      checkedAt,
      environment: 'DEMO SANDBOX (OFFLINE LOCAL ENGINE)',
      workerRuntime: {
        status: 'PREVIEW_ADAPTER',
        runtime: 'Client-Side Deterministic Demo Simulation Engine',
        detail: 'Zero external backend, Cloudflare, Firebase, or Gemini requests executed in Demo Mode.',
      },
      api: {
        status: 'HEALTHY',
        version: 'demo-v2',
        basePath: 'local-demo-provider',
      },
      database: {
        status: 'DEMO_ADAPTER',
        engine: 'Browser LocalStorage Demo Store (Isolated Sandbox)',
        detail: `Persisting ${s.incidents.length} incidents, ${s.auditLogs.length} audit logs, and 9 virtual QBite services locally.`,
      },
      gemini: {
        status: 'SIMULATED_CONNECTED',
        model: 'simulated-demo-analyzer (local deterministic engine)',
        detail: aiDiagnostics.detail,
      },
      aiDiagnostics,
      frontend: {
        status: 'HEALTHY',
        detail: `NEXUS AI interactive Demo Sandbox active (${services.length} QBite services · health ${healthScore}%).`,
      },
      recentSystemEvents: s.systemEvents.slice(0, 10),
    };
  },

  probeAiHealth: async (): Promise<{
    aiDiagnostics: AiDiagnosticsReport;
    gemini: HealthCheckReport['gemini'];
  }> => {
    const s = demoStore.getState();
    const checkedAt = new Date().toISOString();
    const sampleReady = s.incidents.length >= 0 && s.runbooks.length > 0;
    const aiDiagnostics: AiDiagnosticsReport = {
      provider: 'NEXUS Local Demo Engine (Simulated)',
      connectionState: sampleReady ? 'SIMULATED AI CONNECTED' : 'ERROR',
      status: sampleReady ? 'SIMULATED_CONNECTED' : 'ERROR',
      modelConfigured: 'simulated-demo-analyzer',
      apiKeyConfigured: false,
      lastSuccessfulHealthCheck: sampleReady ? checkedAt : null,
      lastConnectionError: sampleReady ? null : 'Demo simulation seed state is unavailable.',
      operatingMode: 'DEMO',
      checkedAt,
      endpointVerified: sampleReady,
      detail: sampleReady
        ? 'SIMULATED AI CONNECTED — Local Demo investigation, triage, RCA & Copilot engines verified healthy.'
        : 'Local Demo intelligence engine check failed: missing runbook seed state.',
    };
    return {
      aiDiagnostics,
      gemini: {
        status: sampleReady ? 'SIMULATED_CONNECTED' : 'ERROR',
        model: 'simulated-demo-analyzer (local deterministic engine)',
        detail: aiDiagnostics.detail,
      },
    };
  },

  getEnterprise: async (): Promise<{ enterprise: EnterpriseSnapshot }> => {
    const s = demoStore.getState();
    return { enterprise: buildDemoEnterpriseSnapshot(s) };
  },

  setEnvironmentMode: async (
    mode: SimulationEnvironmentMode,
    actor: string
  ): Promise<{ environmentMode: SimulationEnvironmentMode; enterprise: EnterpriseSnapshot }> => {
    const s = demoStore.getState();
    s.environmentMode = mode;
    if (mode !== 'INCIDENT') {
      s.serviceOverrides = {};
      s.activeScenarioName = mode === 'RECOVERED' ? 'Post-Recovery Baseline' : 'Normal QBite Baseline';
    } else {
      s.activeScenarioName = 'Simulated QBite Incident Active';
    }
    s.eventStream = appendDemoLogSequence(s.eventStream, [
      {
        service: 'system-sandbox',
        severity: mode === 'INCIDENT' ? 'WARNING' : 'NOTICE',
        category: 'SYSTEM',
        traceId: makeTraceId('ENV'),
        message: `Simulation environment mode switched to ${mode} by ${actor}.`,
        details: { mode, actor },
        source: 'Live Operations Control',
      },
    ]);
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: null,
        eventType: 'ENVIRONMENT_MODE_CHANGED',
        actor,
        description: `Switched simulation environment state to ${mode}.`,
      })
    );
    appendTelemetryPoint(s);
    demoStore.save();
    return { environmentMode: mode, enterprise: buildDemoEnterpriseSnapshot(s) };
  },

  listScenarios: async (): Promise<{ scenarios: (DemoScenario & { incident: Incident | null })[] }> => {
    const s = demoStore.getState();
    const ent = buildDemoEnterpriseSnapshot(s);
    return {
      scenarios: ent.scenarios.map((sc) => ({
        ...sc,
        incident: s.incidents.find((i) => i.id === sc.incidentId) || null,
      })),
    };
  },

  resetScenario: async (
    scenarioId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null; enterprise: EnterpriseSnapshot; message: string }> => {
    const res = demoStore.injectScenario({ scenarioKeyOrIncidentId: scenarioId, actor });
    return {
      ok: true,
      incident: res.incident,
      enterprise: buildDemoEnterpriseSnapshot(demoStore.getState()),
      message: `Reset & activated synthetic scenario ${res.incident.id} (${res.scenarioName}).`,
    };
  },

  injectQBiteScenario: async (
    scenarioId: string,
    actor: string
  ): Promise<{
    ok: boolean;
    incident: Incident | null;
    scenario: DemoScenario;
    enterprise: EnterpriseSnapshot;
    message: string;
  }> => {
    await delay(30);
    const s = demoStore.getState();
    const res = demoStore.injectScenario({ scenarioKeyOrIncidentId: scenarioId, actor });
    const ent = buildDemoEnterpriseSnapshot(s);
    const scenario = ent.scenarios.find((sc) => sc.incidentId === res.incident.id) || ent.scenarios[0];
    return {
      ok: true,
      incident: res.incident,
      scenario,
      enterprise: ent,
      message: `Injected ${res.scenarioName} (${res.incident.id}) into 9-service QBite simulation.`,
    };
  },

  resetQBiteScenario: async (
    scenarioId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null; enterprise: EnterpriseSnapshot; message: string }> => {
    const s = demoStore.getState();
    const inc = s.incidents.find((i) => i.id === scenarioId);
    const now = new Date().toISOString();
    if (inc) {
      inc.status = 'RESOLVED';
      inc.resolvedAt = now;
      inc.updatedAt = now;
      delete s.serviceOverrides[inc.affectedService];
      s.eventStream = appendDemoLogSequence(s.eventStream, [
        {
          service: inc.affectedService,
          severity: 'INFO',
          category: 'VERIFICATION',
          incidentId: inc.id,
          traceId: makeTraceId('RST'),
          message: `Scenario ${inc.id} reset cleanly; ${inc.affectedService} restored to healthy baseline by ${actor}.`,
          details: { actor, restoredService: inc.affectedService },
          source: 'Scenario Lab Control',
        },
      ]);
      s.auditLogs.unshift(
        makeAuditLog({
          incidentId: inc.id,
          eventType: 'QBITE_SCENARIO_RESET',
          actor,
          description: `Cleared simulated scenario ${inc.id} and restored ${inc.affectedService} to healthy baseline.`,
        })
      );
      updateEnvironmentIfClear(s);
      appendTelemetryPoint(s);
      demoStore.save();
    }
    return {
      ok: true,
      incident: inc || null,
      enterprise: buildDemoEnterpriseSnapshot(s),
      message: `Cleared scenario ${scenarioId} and restored healthy simulated service metrics.`,
    };
  },

  resetAllQBite: async (actor: string): Promise<{ ok: boolean; enterprise: EnterpriseSnapshot; message: string }> => {
    const s = demoStore.getState();
    const now = new Date().toISOString();
    s.serviceOverrides = {};
    s.incidents.forEach((inc) => {
      if (inc.status !== 'RESOLVED' && inc.status !== 'CLOSED') {
        inc.status = 'RESOLVED';
        inc.resolvedAt = now;
        inc.updatedAt = now;
      }
    });
    s.tickets.forEach((t) => {
      if (t.status !== 'RESOLVED') {
        t.status = 'RESOLVED';
        t.verificationResult = 'VERIFIED';
        t.updatedAt = now;
      }
    });
    s.environmentMode = 'NORMAL';
    s.activeScenarioName = 'Normal QBite Baseline';
    s.eventStream = appendDemoLogSequence(s.eventStream, [
      {
        service: 'system-sandbox',
        severity: 'NOTICE',
        category: 'SYSTEM',
        traceId: makeTraceId('RST'),
        message: `All QBite simulated faults reset cleanly; 9 virtual services restored healthy by ${actor}.`,
        details: { actor },
        source: 'Scenario Lab Control',
      },
    ]);
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: null,
        eventType: 'QBITE_SCENARIO_RESET',
        actor,
        description: 'Reset all QBite simulated faults and restored 100% healthy 9-service baseline.',
      })
    );
    appendTelemetryPoint(s);
    demoStore.save();
    return {
      ok: true,
      enterprise: buildDemoEnterpriseSnapshot(s),
      message: 'All QBite scenarios reset to healthy simulation baseline.',
    };
  },

  getIntegrationStatus: async (): Promise<{ integration: IntegrationStatusReport }> => {
    const s = demoStore.getState();
    return {
      integration: {
        statusMessage: 'DEMO MODE SANDBOX: Real QBite & Firebase connections are intentionally offline and isolated.',
        activeMode: 'SIMULATION',
        simulationStatus: 'ACTIVE',
        realQBiteStatus: 'NOT_CONNECTED',
        realQBiteConfigured: false,
        connectors: {
          apiConnector: {
            status: 'SIMULATED_ACTIVE',
            endpointConfigured: false,
            detail: 'Simulated 9-service QBite telemetry active inside local Demo Store.',
          },
          firebaseConnector: {
            status: 'NOT_CONNECTED',
            collectionMappingReady: true,
            detail: 'Firebase project offline — Demo Mode makes zero external Firestore calls.',
          },
          permissions: {
            status: 'NOT_PROVISIONED',
            requiredScopes: ['qbite:orders:read', 'qbite:menu:read', 'qbite:kitchen:read'],
          },
          lastSync: s.lastTickAt,
        },
        architectureLayers: [
          { layer: 'Presentation & Telemetry', component: 'NEXUS Demo Sandbox UI', state: 'ACTIVE', detail: '9 virtual QBite services & 12 live metrics' },
          { layer: 'Simulation Persistence', component: 'LocalStorage Demo Store', state: 'ACTIVE', detail: 'Persisted across page reloads' },
          { layer: 'Live Connectors (Blocked in Demo)', component: 'Firebase / Gemini / Workers', state: 'ISOLATED', detail: 'Switch to LIVE MODE when ready to connect external services' },
        ],
        configurationChecklist: [
          { id: 'chk-1', item: 'QBite 9-Service Virtual Topology Loaded', completed: true, detail: 'All 9 services active in Demo Engine' },
          { id: 'chk-2', item: 'External Live Credentials Configured', completed: false, detail: 'Switch to LIVE MODE after configuring Firebase & Gemini' },
        ],
        domainMappings: [
          { domain: 'Orders', fields: ['orderId', 'studentId', 'status', 'createdAt'], externalSchemaAssumed: false, note: 'Simulated schema' },
          { domain: 'Menu Catalog', fields: ['itemId', 'price', 'available', 'revision'], externalSchemaAssumed: false, note: 'Simulated schema' },
        ],
        readOnlyMonitoringCapabilities: [
          { capability: 'Simulated Order & Kitchen Stream Watch', targetService: 'order-api / kitchen-portal', status: 'ACTIVE (DEMO)' },
          { capability: 'Simulated Database Write Lock Probe', targetService: 'firebase-database', status: 'ACTIVE (DEMO)' },
        ],
        futureRecoveryActions: [],
        liveDiagnostics: null,
        lastTestResult: s.lastIntegrationTest,
      },
    };
  },

  setIntegrationMode: async (
    mode: QBiteIntegrationMode,
    actor: string
  ): Promise<{
    switched: boolean;
    activeMode: QBiteIntegrationMode;
    message: string;
    integration: IntegrationStatusReport;
  }> => {
    const s = demoStore.getState();
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: null,
        eventType: 'INTEGRATION_MODE_CHANGED',
        actor,
        description: `Demo Sandbox kept integration isolated (requested ${mode}). Use top bar Mode Selector to switch to LIVE MODE.`,
      })
    );
    demoStore.save();
    const { integration } = await demoProvider.getIntegrationStatus();
    return {
      switched: false,
      activeMode: 'SIMULATION',
      message: 'Demo Mode isolates real QBite connections. Switch top Mode Selector to LIVE MODE when external credentials are ready.',
      integration,
    };
  },

  testIntegration: async (actor: string) => {
    const s = demoStore.getState();
    const testedAt = new Date().toISOString();
    s.lastIntegrationTest = {
      testedAt,
      simulationAdapterOk: true,
      liveAdapterConnected: false,
      summary: 'Demo Simulation Adapter OK across all 9 services. External Firebase/QBite skipped safely in Demo Mode.',
    };
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: null,
        eventType: 'INTEGRATION_SELF_TEST',
        actor,
        description: s.lastIntegrationTest.summary,
      })
    );
    demoStore.save();
    const { integration } = await demoProvider.getIntegrationStatus();
    return {
      ok: true,
      checks: [
        { name: 'Demo 9-Service Topology', ok: true },
        { name: 'External Live Firewall Guard', ok: true },
      ],
      liveProbes: [
        { checkName: 'Demo Telemetry Tick Engine', ok: true, detail: '9 virtual services active', simulated: true },
        { checkName: 'Real Firebase/QBite Probe', ok: false, detail: 'Offline — Demo Mode isolation enforced', simulated: false },
      ],
      liveDiagnostics: null,
      integration,
    };
  },

  getDashboardSummary: async (): Promise<DashboardSummary> => {
    return buildDemoDashboardSummary(demoStore.getState());
  },

  listIncidents: async (params?: {
    search?: string;
    severity?: string;
    category?: string;
    status?: string;
    service?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
  }): Promise<{ incidents: Incident[] }> => {
    const s = demoStore.getState();
    let list = [...s.incidents];
    if (params?.search) {
      const q = params.search.toLowerCase();
      list = list.filter(
        (i) =>
          i.id.toLowerCase().includes(q) ||
          i.title.toLowerCase().includes(q) ||
          i.affectedService.toLowerCase().includes(q) ||
          i.description.toLowerCase().includes(q)
      );
    }
    if (params?.severity && params.severity !== 'ALL') list = list.filter((i) => i.severity === params.severity);
    if (params?.category && params.category !== 'ALL') list = list.filter((i) => i.category === params.category);
    if (params?.status && params.status !== 'ALL') list = list.filter((i) => i.status === params.status);
    if (params?.service && params.service !== 'ALL') list = list.filter((i) => i.affectedService === params.service);

    const sevWeight: Record<IncidentSeverity, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
    const sortDir = params?.sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (params?.sortBy === 'severity') return (sevWeight[a.severity] - sevWeight[b.severity]) * sortDir;
      if (params?.sortBy === 'status') return a.status.localeCompare(b.status) * sortDir;
      return a.createdAt.localeCompare(b.createdAt) * sortDir;
    });

    return { incidents: list };
  },

  createIncident: async (payload: {
    title: string;
    description: string;
    category: IncidentCategory;
    severity: IncidentSeverity;
    affectedApplication: string;
    affectedService: string;
    environment: string;
    source: string;
    reporter: string;
    diagnosticLogs?: string;
    logSourceName?: string;
    syntheticTelemetry?: SyntheticTelemetrySnapshot | null;
  }): Promise<{ incident: Incident; log?: DiagnosticLogRecord | null }> => {
    const s = demoStore.getState();
    const now = new Date().toISOString();
    const id = makeId('INC-QB');
    const incident: Incident = {
      id,
      title: payload.title,
      description: payload.description,
      category: payload.category,
      severity: payload.severity,
      status: 'OPEN',
      affectedApplication: payload.affectedApplication || 'QBite – SVCE Smart Cafe',
      affectedService: payload.affectedService,
      environment: payload.environment || 'qbite-demo-sandbox',
      source: payload.source || 'Demo Operator Builder',
      reporter: payload.reporter || 'Demo Operator',
      isDemo: true,
      syntheticTelemetry: payload.syntheticTelemetry ?? {
        healthStatus: payload.severity === 'CRITICAL' ? 'UNHEALTHY' : 'DEGRADED',
        httpCode: payload.severity === 'CRITICAL' ? 503 : 500,
        responseTimeMs: payload.severity === 'CRITICAL' ? 2900 : 1200,
        errorRatePercent: payload.severity === 'CRITICAL' ? 32 : 12,
        note: 'Simulated custom incident telemetry',
      },
      acknowledgedAt: null,
      resolvedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    s.incidents.unshift(incident);
    s.environmentMode = 'INCIDENT';

    let createdLog: DiagnosticLogRecord | null = null;
    if (payload.diagnosticLogs?.trim()) {
      const analyzed = analyzeDemoLogs(payload.diagnosticLogs);
      createdLog = {
        id: makeId('LOG'),
        incidentId: id,
        sourceName: payload.logSourceName || `${payload.affectedService}.log`,
        rawContent: payload.diagnosticLogs,
        parsedEntries: analyzed.parsedEntries,
        analysisSummary: analyzed.analysisSummary,
        entryCount: analyzed.parsedEntries.length,
        errorCount: analyzed.analysisSummary.errorCount + analyzed.analysisSummary.criticalCount,
        warningCount: analyzed.analysisSummary.warningCount,
        submittedBy: payload.reporter || 'Demo Operator',
        createdAt: now,
      };
      s.logs.unshift(createdLog);
    }

    const customFaultStream = buildScenarioFaultLogInputs({
      scenarioKey: payload.category,
      incidentId: id,
      targetService: payload.affectedService,
      severity: payload.severity,
      actor: payload.reporter || 'Demo Operator',
      description: payload.title,
      httpCode: payload.syntheticTelemetry?.httpCode ?? (payload.severity === 'CRITICAL' ? 503 : 500),
      responseTimeMs: payload.syntheticTelemetry?.responseTimeMs ?? (payload.severity === 'CRITICAL' ? 2900 : 1200),
      errorRatePercent: payload.syntheticTelemetry?.errorRatePercent ?? (payload.severity === 'CRITICAL' ? 32 : 12),
    });
    s.eventStream = appendDemoLogSequence(s.eventStream, customFaultStream.inputs);

    s.tickets.unshift(buildDemoTicketFromIncident(incident, payload.reporter || 'Demo Operator'));
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: id,
        eventType: 'INCIDENT_CREATED',
        actor: payload.reporter || 'Demo Operator',
        description: `Created simulated incident ${id} (${incident.severity}) affecting ${incident.affectedService}.`,
      })
    );
    appendTelemetryPoint(s);
    demoStore.save();
    return { incident, log: createdLog };
  },

  getIncidentDetail: async (id: string): Promise<IncidentDetailBundle> => {
    const s = demoStore.getState();
    const incident = s.incidents.find((i) => i.id === id);
    if (!incident) throw new ApiError(`Incident ${id} not found in Demo Store.`, 404, 'NOT_FOUND');
    return {
      incident,
      notes: s.notes.filter((n) => n.incidentId === id),
      logs: s.logs.filter((l) => l.incidentId === id),
      investigations: s.investigations.filter((inv) => inv.incidentId === id),
      recoveryPlans: s.recoveryPlans.filter((p) => p.incidentId === id),
      approvals: s.approvals.filter((a) => a.incidentId === id),
      executions: s.executions.filter((e) => e.incidentId === id),
      auditLogs: s.auditLogs.filter((a) => a.incidentId === id),
      ticket: s.tickets.find((t) => t.incidentId === id) || null,
      latestTriage: s.triageResults.find((t) => t.incidentId === id) || null,
    };
  },

  updateIncident: async (
    id: string,
    patch: Partial<{
      title: string;
      description: string;
      category: IncidentCategory;
      severity: IncidentSeverity;
      status: IncidentStatus;
      affectedApplication: string;
      affectedService: string;
      environment: string;
      actor: string;
    }>
  ): Promise<{ incident: Incident }> => {
    const s = demoStore.getState();
    const inc = s.incidents.find((i) => i.id === id);
    if (!inc) throw new ApiError(`Incident ${id} not found.`, 404, 'NOT_FOUND');
    const prevStatus = inc.status;
    Object.assign(inc, {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.category !== undefined ? { category: patch.category } : {}),
      ...(patch.severity !== undefined ? { severity: patch.severity } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.affectedApplication !== undefined ? { affectedApplication: patch.affectedApplication } : {}),
      ...(patch.affectedService !== undefined ? { affectedService: patch.affectedService } : {}),
      ...(patch.environment !== undefined ? { environment: patch.environment } : {}),
      updatedAt: new Date().toISOString(),
    });
    if (patch.status === 'RESOLVED' || patch.status === 'CLOSED') {
      inc.resolvedAt = inc.resolvedAt || new Date().toISOString();
      delete s.serviceOverrides[inc.affectedService];
      updateEnvironmentIfClear(s);
    } else if (patch.status && patch.status !== 'OPEN') {
      inc.acknowledgedAt = inc.acknowledgedAt || new Date().toISOString();
    }
    if (patch.status && patch.status !== prevStatus) {
      s.auditLogs.unshift(
        makeAuditLog({
          incidentId: id,
          eventType: 'INCIDENT_STATUS_CHANGED',
          actor: patch.actor || 'Demo Operator',
          description: `Updated ${id} status from ${prevStatus} to ${patch.status}.`,
        })
      );
    }
    appendTelemetryPoint(s);
    demoStore.save();
    return { incident: inc };
  },

  deleteIncident: async (id: string, actor?: string) => {
    const s = demoStore.getState();
    const inc = s.incidents.find((i) => i.id === id);
    if (inc) delete s.serviceOverrides[inc.affectedService];
    s.incidents = s.incidents.filter((i) => i.id !== id);
    s.logs = s.logs.filter((l) => l.incidentId !== id);
    s.tickets = s.tickets.filter((t) => t.incidentId !== id);
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: id,
        eventType: 'INCIDENT_DELETED',
        actor: actor || 'Demo Operator',
        description: `Deleted simulated incident ${id}.`,
      })
    );
    updateEnvironmentIfClear(s);
    demoStore.save();
    return { ok: true, deletedId: id };
  },

  addNote: async (id: string, content: string, author: string): Promise<{ note: IncidentNote }> => {
    const s = demoStore.getState();
    const note: IncidentNote = {
      id: makeId('NOTE'),
      incidentId: id,
      author,
      content,
      createdAt: new Date().toISOString(),
    };
    s.notes.push(note);
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: id,
        eventType: 'NOTE_ADDED',
        actor: author,
        description: `Added investigation note to ${id}.`,
      })
    );
    demoStore.save();
    return { note };
  },

  listLogs: async (incidentId?: string): Promise<{ logs: DiagnosticLogRecord[] }> => {
    const s = demoStore.getState();
    const list = incidentId ? s.logs.filter((l) => l.incidentId === incidentId) : s.logs;
    return { logs: [...list] };
  },

  submitLogs: async (id: string, rawContent: string, sourceName: string, submittedBy: string) => {
    const s = demoStore.getState();
    const analyzed = analyzeDemoLogs(rawContent);
    const log: DiagnosticLogRecord = {
      id: makeId('LOG'),
      incidentId: id,
      sourceName: sourceName || 'operator-upload.log',
      rawContent,
      parsedEntries: analyzed.parsedEntries,
      analysisSummary: analyzed.analysisSummary,
      entryCount: analyzed.parsedEntries.length,
      errorCount: analyzed.analysisSummary.errorCount + analyzed.analysisSummary.criticalCount,
      warningCount: analyzed.analysisSummary.warningCount,
      submittedBy,
      createdAt: new Date().toISOString(),
    };
    s.logs.unshift(log);
    const incForLog = s.incidents.find((i) => i.id === id);
    s.eventStream = appendDemoLogSequence(s.eventStream, [
      {
        service: incForLog?.affectedService || 'log-intake',
        severity: log.errorCount > 0 ? 'WARNING' : 'INFO',
        category: 'SYSTEM',
        incidentId: id,
        traceId: makeTraceId('LOG'),
        message: `Operator ${submittedBy} attached ${log.entryCount} diagnostic line(s) from ${log.sourceName} (${log.errorCount} errors).`,
        details: { logId: log.id, entryCount: log.entryCount, errorCount: log.errorCount },
        source: 'Log Explorer Intake',
      },
    ]);
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: id,
        eventType: 'LOGS_SUBMITTED',
        actor: submittedBy,
        description: `Submitted ${log.entryCount} diagnostic log line(s) from ${log.sourceName} for ${id}.`,
      })
    );
    demoStore.save();
    return { log };
  },

  investigateIncident: async (id: string, actor: string): Promise<InvestigateIncidentData> => {
    await delay(120);
    const s = demoStore.getState();
    const incident = s.incidents.find((i) => i.id === id);
    if (!incident) throw new ApiError(`Incident ${id} not found.`, 404, 'NOT_FOUND');

    const logs = s.logs.filter((l) => l.incidentId === id);
    const services = buildDemoVirtualServices(s);
    const inv = runDemoInvestigation({
      incident,
      logs,
      streamLogs: s.eventStream,
      services,
      runbooks: s.runbooks,
    });
    s.investigations.unshift(inv);

    if (incident.status === 'OPEN') {
      incident.status = 'INVESTIGATING';
      incident.acknowledgedAt = incident.acknowledgedAt || new Date().toISOString();
    }
    incident.updatedAt = new Date().toISOString();

    const ticket = s.tickets.find((t) => t.incidentId === id);
    if (ticket) {
      ticket.aiDiagnosis = inv.report.primaryRootCause;
      if (ticket.status === 'NEW' || ticket.status === 'TRIAGED') ticket.status = 'INVESTIGATING';
      ticket.updatedAt = new Date().toISOString();
    }

    s.eventStream = appendDemoLogSequence(s.eventStream, buildInvestigationLogInputs(inv, actor));
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: id,
        eventType: 'INVESTIGATION_COMPLETED',
        actor,
        description: `Completed 9-stage Simulated Investigation (${inv.id}): ${inv.report.primaryRootCause}.`,
      })
    );
    demoStore.save();
    return {
      investigation: inv,
      report: inv.report,
      engine: 'Demo Analyzer',
      geminiConfigured: false,
      warning: 'Simulated Intelligence Engine (Demo Mode — external Gemini API is offline).',
    };
  },

  getAnalysis: async (id: string): Promise<IncidentAnalysisData> => {
    const s = demoStore.getState();
    const incident = s.incidents.find((i) => i.id === id);
    if (!incident) throw new ApiError(`Incident ${id} not found.`, 404, 'NOT_FOUND');
    const logs = s.logs.filter((l) => l.incidentId === id);
    const invs = s.investigations.filter((inv) => inv.incidentId === id);
    const { correlation, timeline, latestInvestigation } = buildDemoCorrelationAndTimeline(s, incident);
    return {
      incident,
      latestInvestigation,
      report: latestInvestigation?.report ?? null,
      engine: latestInvestigation ? 'Demo Analyzer' : null,
      investigations: invs,
      logsCount: logs.length,
      correlation,
      timeline,
      symptomCauseLinks: latestInvestigation?.report?.symptomCauseLinks ?? [],
    };
  },

  askCopilot: async (id: string, question: string): Promise<CopilotResponse> => {
    await delay(90);
    const s = demoStore.getState();
    return answerDemoCopilotQuestion({ state: s, incidentId: id, question });
  },

  createRecoveryPlan: async (
    id: string,
    actionType?: RecoveryActionType,
    actor = 'Demo Operator',
    runbookId?: string
  ): Promise<{ recoveryPlan: RecoveryPlan; approval: ApprovalRecord }> => {
    const s = demoStore.getState();
    const incident = s.incidents.find((i) => i.id === id);
    if (!incident) throw new ApiError(`Incident ${id} not found.`, 404, 'NOT_FOUND');
    const logs = s.logs.filter((l) => l.incidentId === id);
    const latestInv = s.investigations.find((inv) => inv.incidentId === id) || null;
    const explicitRunbook = runbookId
      ? s.runbooks.find((r) => r.id === runbookId) || null
      : recommendDemoRunbook({ incident, logs, investigation: latestInv, runbooks: s.runbooks }).selectedRunbook;

    const plan = generateDemoRecoveryPlan({
      incident,
      investigation: latestInv,
      runbook: explicitRunbook,
      preferredActionType: actionType,
    });
    const approval: ApprovalRecord = {
      id: makeId('APR'),
      incidentId: id,
      recoveryPlanId: plan.id,
      requestedAction: plan.actionName,
      riskLevel: plan.riskLevel,
      planHashAtRequest: plan.planHash,
      status: 'PENDING',
      requestedBy: actor,
      requestedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      decidedBy: null,
      decisionNote: null,
      decidedAt: null,
    };

    s.recoveryPlans.unshift(plan);
    s.approvals.unshift(approval);
    incident.status = 'AWAITING_APPROVAL';
    incident.updatedAt = new Date().toISOString();

    const ticket = s.tickets.find((t) => t.incidentId === id);
    if (ticket) {
      ticket.status = 'AWAITING_APPROVAL';
      ticket.approvalStatus = 'PENDING';
      ticket.selectedRunbookId = plan.runbookId ?? null;
      ticket.selectedRunbookName = plan.runbookName ?? null;
      ticket.updatedAt = new Date().toISOString();
    }

    s.eventStream = appendDemoLogSequence(s.eventStream, buildRecoveryPlanLogInputs(plan, approval, actor));
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: id,
        eventType: 'RECOVERY_PLAN_CREATED',
        actor,
        description: `Created simulated recovery plan ${plan.id} (${plan.actionName}) and queued approval ${approval.id}.`,
      })
    );
    demoStore.save();
    return { recoveryPlan: plan, approval };
  },

  listApprovals: async () => {
    const s = demoStore.getState();
    return {
      approvals: s.approvals.map((apr) => {
        const inc = s.incidents.find((i) => i.id === apr.incidentId);
        const plan = s.recoveryPlans.find((p) => p.id === apr.recoveryPlanId) || null;
        return {
          ...apr,
          incidentTitle: inc?.title || apr.incidentId,
          severity: inc?.severity || 'HIGH',
          plan,
        };
      }),
    };
  },

  approveAction: async (approvalId: string, decisionNote: string, actor: string) => {
    const s = demoStore.getState();
    const apr = s.approvals.find((a) => a.id === approvalId);
    if (!apr) throw new ApiError(`Approval ${approvalId} not found.`, 404, 'NOT_FOUND');
    if (apr.status === 'REJECTED') {
      throw new ApiError('Rejected approvals are permanently blocked and cannot be re-approved.', 409, 'APPROVAL_REJECTED');
    }
    const now = new Date().toISOString();
    apr.status = 'APPROVED';
    apr.decidedBy = actor;
    apr.decisionNote = decisionNote || 'Approved by Demo Operator.';
    apr.decidedAt = now;

    const plan = s.recoveryPlans.find((p) => p.id === apr.recoveryPlanId);
    if (plan) {
      plan.status = 'APPROVED';
      plan.updatedAt = now;
    }

    const ticket = s.tickets.find((t) => t.incidentId === apr.incidentId);
    if (ticket) {
      ticket.approvalStatus = 'APPROVED';
      ticket.updatedAt = now;
    }

    s.eventStream = appendDemoLogSequence(s.eventStream, buildApprovalDecisionLogInputs(apr, 'APPROVED', actor));
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: apr.incidentId,
        eventType: 'APPROVAL_GRANTED',
        actor,
        description: `Granted human approval ${apr.id} for ${apr.requestedAction}.`,
        metadata: { decisionNote: apr.decisionNote },
      })
    );
    demoStore.save();
    return { approval: apr };
  },

  rejectAction: async (approvalId: string, decisionNote: string, actor: string) => {
    const s = demoStore.getState();
    const apr = s.approvals.find((a) => a.id === approvalId);
    if (!apr) throw new ApiError(`Approval ${approvalId} not found.`, 404, 'NOT_FOUND');
    const now = new Date().toISOString();
    apr.status = 'REJECTED';
    apr.decidedBy = actor;
    apr.decisionNote = decisionNote || 'Rejected by operator guardrail review.';
    apr.decidedAt = now;

    const plan = s.recoveryPlans.find((p) => p.id === apr.recoveryPlanId);
    if (plan) {
      plan.status = 'REJECTED';
      plan.updatedAt = now;
    }

    const ticket = s.tickets.find((t) => t.incidentId === apr.incidentId);
    if (ticket) {
      ticket.approvalStatus = 'REJECTED';
      ticket.status = 'REJECTED';
      ticket.updatedAt = now;
    }

    s.eventStream = appendDemoLogSequence(s.eventStream, buildApprovalDecisionLogInputs(apr, 'REJECTED', actor));
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: apr.incidentId,
        eventType: 'APPROVAL_REJECTED',
        actor,
        description: `Rejected approval ${apr.id} (${apr.requestedAction}). Execution permanently blocked.`,
        metadata: { decisionNote: apr.decisionNote },
      })
    );
    demoStore.save();
    return { approval: apr };
  },

  requestMoreEvidence: async (approvalId: string, decisionNote: string, actor: string) => {
    const s = demoStore.getState();
    const apr = s.approvals.find((a) => a.id === approvalId);
    if (!apr) throw new ApiError(`Approval ${approvalId} not found.`, 404, 'NOT_FOUND');
    apr.status = 'MORE_EVIDENCE_REQUESTED';
    apr.decidedBy = actor;
    apr.decisionNote = decisionNote || 'Additional logs/diagnostics requested before authorization.';
    apr.decidedAt = new Date().toISOString();

    s.eventStream = appendDemoLogSequence(
      s.eventStream,
      buildApprovalDecisionLogInputs(apr, 'MORE_EVIDENCE_REQUESTED', actor)
    );
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: apr.incidentId,
        eventType: 'MORE_EVIDENCE_REQUESTED',
        actor,
        description: `Requested additional diagnostic evidence for ${apr.incidentId}.`,
      })
    );
    demoStore.save();
    return { approval: apr };
  },

  getRecoveryCenter: async () => {
    const s = demoStore.getState();
    const rankedOptionsByIncident: Record<string, {
      rank: number;
      actionType: RecoveryActionType;
      actionName: string;
      description: string;
      expectedOutcome: string;
      riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
      suitabilityReason: string;
      preconditions: string[];
      verificationCriteria: string[];
      rollbackRecommendation: string;
    }[]> = {};

    for (const inc of s.incidents) {
      const logs = s.logs.filter((l) => l.incidentId === inc.id);
      const inv = s.investigations.find((i) => i.incidentId === inc.id) || null;
      const rec = recommendDemoRunbook({ incident: inc, logs, investigation: inv, runbooks: s.runbooks });
      const opts = [rec.selectedRunbook, ...rec.alternatives.map((a) => s.runbooks.find((r) => r.id === a.runbookId))]
        .filter((r): r is RunbookRecord => Boolean(r))
        .slice(0, 3);
      rankedOptionsByIncident[inc.id] = opts.map((rb, idx) => {
        const alt = rec.alternatives.find((a) => a.runbookId === rb.id);
        return {
          rank: idx + 1,
          actionType: rb.actionType,
          actionName: `${rb.id}: ${rb.name}`,
          description: rb.description,
          expectedOutcome: rb.expectedResults,
          riskLevel: rb.riskLevel,
          suitabilityReason:
            idx === 0
              ? rec.explanation
              : alt?.reason
                ? `${alt.reason}${alt.preconditionsSatisfied ? '' : ' (Preconditions currently unmet)'}`
                : `Alternative runbook for ${inc.affectedService}.`,
          preconditions: rb.preconditions,
          verificationCriteria: rb.verificationCriteria,
          rollbackRecommendation: rb.rollbackInstructions,
        };
      });
    }

    return {
      plans: s.recoveryPlans,
      approvals: s.approvals,
      executions: s.executions,
      incidents: s.incidents,
      rankedOptionsByIncident,
    };
  },

  executeRecovery: async (
    incidentId: string,
    payload: {
      recoveryPlanId: string;
      approvalId: string;
      actor: string;
      simulateVerificationFailure?: boolean;
    }
  ): Promise<{ execution: ExecutionRecord; incidentStatus: IncidentStatus; ticket?: ITTicket }> => {
    const s = demoStore.getState();
    const incident = s.incidents.find((i) => i.id === incidentId);
    if (!incident) throw new ApiError(`Incident ${incidentId} not found.`, 404, 'NOT_FOUND');

    const plan = s.recoveryPlans.find((p) => p.id === payload.recoveryPlanId) || null;
    const approval = s.approvals.find((a) => a.id === payload.approvalId) || null;
    const existingForPlan = s.executions.filter((e) => e.recoveryPlanId === payload.recoveryPlanId);

    const auth = validateDemoExecutionAuthorization({
      incidentId,
      plan,
      approval,
      existingExecutionsForPlan: existingForPlan,
    });

    if (!auth.authorized) {
      s.auditLogs.unshift(
        makeAuditLog({
          incidentId,
          eventType: 'EXECUTION_BLOCKED',
          actor: payload.actor,
          description: auth.reason,
          metadata: { planId: payload.recoveryPlanId, approvalId: payload.approvalId },
        })
      );
      demoStore.save();
      throw new ApiError(auth.reason, auth.statusCode, 'EXECUTION_BLOCKED');
    }

    const services = buildDemoVirtualServices(s);
    const { execution, nextIncidentStatus } = runDemoRecoveryExecution({
      incident,
      plan: plan!,
      approval: approval!,
      services,
      streamLogs: s.eventStream,
      simulateVerificationFailure: payload.simulateVerificationFailure,
    });

    s.executions.unshift(execution);
    plan!.status = 'EXECUTED';
    plan!.updatedAt = execution.completedAt;
    incident.status = nextIncidentStatus;
    incident.updatedAt = execution.completedAt;

    const tpl = QBITE_SEVEN_SCENARIO_TEMPLATES.find((t) => t.incidentId === incidentId);
    const peerSvcIds = tpl
      ? [tpl.service, tpl.correlatedService, 'kitchen-portal'].filter((x, i, arr) => arr.indexOf(x) === i)
      : [incident.affectedService];

    if (nextIncidentStatus === 'RESOLVED') {
      incident.resolvedAt = execution.completedAt;
      delete s.serviceOverrides[incident.affectedService];
      if (tpl) {
        delete s.serviceOverrides[tpl.service];
        delete s.serviceOverrides[tpl.correlatedService];
      }
      updateEnvironmentIfClear(s);
    }

    const exeLogInputs = buildExecutionLogInputs({
      incident,
      plan: plan!,
      execution,
      restoredPeers: peerSvcIds,
      actor: payload.actor,
    });
    s.eventStream = appendDemoLogSequence(s.eventStream, exeLogInputs);
    execution.verification.afterLogs = s.eventStream
      .filter((ev) => ev.incidentId === incident.id && (ev.category === 'VERIFICATION' || ev.category === 'RECOVERY_EXECUTION'))
      .slice(0, exeLogInputs.length);

    const ticket = s.tickets.find((t) => t.incidentId === incidentId);
    if (ticket) {
      ticket.executionStatus = execution.status;
      ticket.verificationResult = execution.verification.outcome || (execution.verification.passed ? 'VERIFIED' : 'FAILED');
      ticket.status = nextIncidentStatus === 'RESOLVED' ? 'RESOLVED' : 'FAILED';
      if (nextIncidentStatus === 'RESOLVED') {
        ticket.resolutionNotes = execution.verification.summary;
      }
      ticket.updatedAt = execution.completedAt;
    }

    s.auditLogs.unshift(
      makeAuditLog({
        incidentId,
        eventType: 'RECOVERY_SIMULATION_EXECUTED',
        actor: payload.actor,
        description: `Executed simulated recovery ${execution.id} (${plan!.actionName}) -> ${execution.status}.`,
      })
    );
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId,
        eventType: 'VERIFICATION_COMPLETED',
        actor: 'Independent Verification Engine (Demo)',
        description: execution.verification.summary,
        metadata: { outcome: execution.verification.outcome, passed: execution.verification.passed },
      })
    );

    s.tickCount += 1;
    s.lastTickAt = execution.completedAt;
    appendTelemetryPoint(s);
    demoStore.save();

    return {
      execution,
      incidentStatus: nextIncidentStatus,
      ticket,
    };
  },

  cancelExecution: async (executionId: string, actor: string) => {
    const s = demoStore.getState();
    const exe = s.executions.find((e) => e.id === executionId);
    if (!exe) throw new ApiError(`Execution ${executionId} not found.`, 404, 'NOT_FOUND');
    exe.cancelled = true;
    exe.status = 'CANCELLED';
    s.eventStream = appendDemoLogSequence(s.eventStream, [
      {
        service: 'runbook-engine',
        severity: 'WARNING',
        category: 'RECOVERY_EXECUTION',
        incidentId: exe.incidentId,
        traceId: makeTraceId('CNC'),
        message: `Execution ${executionId} cancelled by ${actor}.`,
        details: { executionId, actor },
        source: 'Recovery Center',
      },
    ]);
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: exe.incidentId,
        eventType: 'RUNBOOK_EXECUTION_CANCELLED',
        actor,
        description: `Cancelled execution ${executionId}.`,
      })
    );
    demoStore.save();
    return { execution: exe };
  },

  rollbackExecution: async (executionId: string, actor: string) => {
    const s = demoStore.getState();
    const exe = s.executions.find((e) => e.id === executionId);
    if (!exe) throw new ApiError(`Execution ${executionId} not found.`, 404, 'NOT_FOUND');
    exe.rolledBack = true;
    exe.status = 'ROLLED_BACK';
    const inc = s.incidents.find((i) => i.id === exe.incidentId);
    if (inc) {
      inc.status = 'OPEN';
      inc.resolvedAt = null;
      inc.updatedAt = new Date().toISOString();
    }
    s.eventStream = appendDemoLogSequence(s.eventStream, [
      {
        service: inc?.affectedService || 'runbook-engine',
        severity: 'WARNING',
        category: 'RECOVERY_EXECUTION',
        incidentId: exe.incidentId,
        traceId: makeTraceId('RBK'),
        message: `Rolled back execution ${executionId} by ${actor}; incident ${exe.incidentId} reopened.`,
        details: { executionId, actor },
        source: 'Recovery Center',
      },
    ]);
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: exe.incidentId,
        eventType: 'RUNBOOK_ROLLED_BACK',
        actor,
        description: `Rolled back simulated execution ${executionId} and reopened incident ${exe.incidentId}.`,
      })
    );
    demoStore.save();
    return { execution: exe };
  },

  retryRecoveryPlan: async (planId: string, actor: string) => {
    const s = demoStore.getState();
    const oldPlan = s.recoveryPlans.find((p) => p.id === planId);
    if (!oldPlan) throw new ApiError(`Plan ${planId} not found.`, 404, 'NOT_FOUND');
    const inc = s.incidents.find((i) => i.id === oldPlan.incidentId);
    if (!inc) throw new ApiError(`Incident ${oldPlan.incidentId} not found.`, 404, 'NOT_FOUND');
    return demoProvider.createRecoveryPlan(inc.id, oldPlan.actionType, actor, oldPlan.runbookId ?? undefined);
  },

  importSyntheticAlert: async (payload: {
    title: string;
    description?: string;
    affectedService: string;
    category: IncidentCategory;
    severity: IncidentSeverity;
    diagnosticLogs?: string;
    autoTriage?: boolean;
    actor?: string;
  }) => {
    const actor = payload.actor || 'Alert Importer (Demo)';
    const { incident, log } = await demoProvider.createIncident({
      title: payload.title,
      description: payload.description || `Synthetic alert imported targeting ${payload.affectedService}.`,
      category: payload.category,
      severity: payload.severity,
      affectedApplication: 'QBite – SVCE Smart Cafe',
      affectedService: payload.affectedService,
      environment: 'qbite-demo-sandbox',
      source: 'Synthetic Alert Webhook',
      reporter: actor,
      diagnosticLogs:
        payload.diagnosticLogs ||
        `${new Date().toISOString()} ERROR [${payload.affectedService}] Alert imported: ${payload.title}`,
    });

    const s = demoStore.getState();
    const ticket = s.tickets.find((t) => t.incidentId === incident.id)!;
    let triage: AITriageResult | null = null;
    if (payload.autoTriage) {
      const triRes = await demoProvider.runTriage(incident.id, actor);
      triage = triRes.triage;
    }

    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: incident.id,
        eventType: 'ALERT_IMPORTED',
        actor,
        description: `Imported synthetic alert "${payload.title}" -> ${incident.id}.`,
      })
    );
    demoStore.save();

    return {
      incident,
      log: log!,
      ticket,
      triage,
    };
  },

  listTriage: async (incidentId?: string) => {
    const s = demoStore.getState();
    return {
      triageResults: incidentId ? s.triageResults.filter((t) => t.incidentId === incidentId) : s.triageResults,
      incidents: s.incidents,
      runbooks: s.runbooks,
    };
  },

  runTriage: async (incidentId: string, actor: string) => {
    await delay(90);
    const s = demoStore.getState();
    const incident = s.incidents.find((i) => i.id === incidentId);
    if (!incident) throw new ApiError(`Incident ${incidentId} not found.`, 404, 'NOT_FOUND');

    const logs = s.logs.filter((l) => l.incidentId === incidentId);
    const triage = runDemoTriage({ incident, logs, runbooks: s.runbooks });
    s.triageResults = [triage, ...s.triageResults.filter((t) => t.incidentId !== incidentId)];

    const ticket = s.tickets.find((t) => t.incidentId === incidentId);
    if (ticket) {
      ticket.priority = triage.priority;
      ticket.aiDiagnosis = triage.detectedIssue;
      const matchedRb = s.runbooks.find((r) => r.id === triage.recommendedRunbookId);
      ticket.selectedRunbookId = matchedRb?.id || null;
      ticket.selectedRunbookName = matchedRb?.name || null;
      if (ticket.status === 'NEW') ticket.status = 'TRIAGED';
      ticket.updatedAt = new Date().toISOString();
    }

    s.eventStream = appendDemoLogSequence(s.eventStream, buildTriageLogInputs(triage, actor));
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId,
        eventType: 'AI_TRIAGE_COMPLETED',
        actor,
        description: `Demo Triage classified ${incidentId} as ${triage.severity} (${triage.priority}) · matched ${triage.recommendedRunbookId || 'none'}.`,
      })
    );
    demoStore.save();
    return {
      triage,
      ticket: ticket || buildDemoTicketFromIncident(incident, actor),
      engine: 'Demo Analyzer' as const,
    };
  },

  autoProcessTriage: async (actor: string) => {
    const s = demoStore.getState();
    const untriaged = s.incidents.filter(
      (i) => i.status === 'OPEN' && !s.triageResults.some((t) => t.incidentId === i.id)
    );
    const processed: { incidentId: string; triageId: string; ticketId: string }[] = [];
    for (const inc of untriaged) {
      const res = await demoProvider.runTriage(inc.id, actor);
      processed.push({ incidentId: inc.id, triageId: res.triage.id, ticketId: res.ticket.id });
    }
    return { processedCount: processed.length, processed };
  },

  listRunbooks: async () => {
    return { runbooks: demoStore.getState().runbooks };
  },

  createRunbook: async (payload: Partial<RunbookRecord> & { actor?: string }) => {
    const s = demoStore.getState();
    const rb: RunbookRecord = {
      id: payload.id || `RB-CUST-${s.runbooks.length + 1}`,
      name: payload.name || 'Custom Simulated Runbook',
      description: payload.description || 'Operator-defined recovery workflow.',
      category: payload.category || 'APPLICATION',
      targetServices: payload.targetServices || ['order-api'],
      triggerConditions: payload.triggerConditions || ['Manual operator trigger'],
      preconditions: payload.preconditions || ['Diagnostic evidence verified'],
      diagnosticSteps: payload.diagnosticSteps || ['Verify readiness endpoint'],
      recoveryActions: payload.recoveryActions || [{ order: 1, title: 'Execute Simulated Check', detail: 'Run simulated probe.' }],
      actionType: payload.actionType || 'SIMULATED_HEALTH_CHECK',
      riskLevel: payload.riskLevel || 'LOW',
      approvalPolicy: payload.approvalPolicy || 'Requires operator approval.',
      expectedResults: payload.expectedResults || 'Service healthy (HTTP 200).',
      verificationCriteria: payload.verificationCriteria || ['HTTP 200 OK'],
      rollbackInstructions: payload.rollbackInstructions || 'No state mutation.',
      isCustom: true,
      updatedAt: new Date().toISOString(),
    };
    s.runbooks.push(rb);
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: null,
        eventType: 'RUNBOOK_CREATED',
        actor: payload.actor || 'Demo Operator',
        description: `Created custom runbook ${rb.id}: ${rb.name}.`,
      })
    );
    demoStore.save();
    return { runbook: rb };
  },

  updateRunbook: async (id: string, payload: Partial<RunbookRecord> & { actor?: string }) => {
    const s = demoStore.getState();
    const idx = s.runbooks.findIndex((r) => r.id === id);
    if (idx === -1) throw new ApiError(`Runbook ${id} not found.`, 404, 'NOT_FOUND');
    s.runbooks[idx] = { ...s.runbooks[idx], ...payload, updatedAt: new Date().toISOString() };
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: null,
        eventType: 'RUNBOOK_UPDATED',
        actor: payload.actor || 'Demo Operator',
        description: `Updated runbook ${id}.`,
      })
    );
    demoStore.save();
    return { runbook: s.runbooks[idx] };
  },

  deleteRunbook: async (id: string, actor?: string) => {
    const s = demoStore.getState();
    s.runbooks = s.runbooks.filter((r) => r.id !== id);
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: null,
        eventType: 'RUNBOOK_DELETED',
        actor: actor || 'Demo Operator',
        description: `Deleted runbook ${id}.`,
      })
    );
    demoStore.save();
    return { ok: true, deletedId: id };
  },

  recommendRunbook: async (incidentId: string) => {
    const s = demoStore.getState();
    const incident = s.incidents.find((i) => i.id === incidentId);
    if (!incident) throw new ApiError(`Incident ${incidentId} not found.`, 404, 'NOT_FOUND');
    const logs = s.logs.filter((l) => l.incidentId === incidentId);
    const inv = s.investigations.find((i) => i.incidentId === incidentId) || null;
    return { recommendation: recommendDemoRunbook({ incident, logs, investigation: inv, runbooks: s.runbooks }) };
  },

  listTickets: async (params?: { status?: string; priority?: string; search?: string }) => {
    let list = [...demoStore.getState().tickets];
    if (params?.status && params.status !== 'ALL') list = list.filter((t) => t.status === params.status);
    if (params?.priority && params.priority !== 'ALL') list = list.filter((t) => t.priority === params.priority);
    if (params?.search) {
      const q = params.search.toLowerCase();
      list = list.filter(
        (t) =>
          t.id.toLowerCase().includes(q) ||
          t.incidentId.toLowerCase().includes(q) ||
          t.title.toLowerCase().includes(q) ||
          t.affectedService.toLowerCase().includes(q)
      );
    }
    return { tickets: list };
  },

  getTicket: async (ticketId: string) => {
    const s = demoStore.getState();
    const ticket = s.tickets.find((t) => t.id === ticketId);
    if (!ticket) throw new ApiError(`Ticket ${ticketId} not found.`, 404, 'NOT_FOUND');
    const bundle = await demoProvider.getIncidentDetail(ticket.incidentId).catch(() => null);
    return { ticket, bundle };
  },

  createTicket: async (payload: {
    title: string;
    description: string;
    affectedService: string;
    category: IncidentCategory;
    severity: IncidentSeverity;
    priority?: TicketPriority;
    assignedTeam?: string;
    assignedOperator?: string;
    diagnosticLogs?: string;
    actor?: string;
  }) => {
    const { incident } = await demoProvider.createIncident({
      title: payload.title,
      description: payload.description,
      affectedService: payload.affectedService,
      category: payload.category,
      severity: payload.severity,
      affectedApplication: 'QBite – SVCE Smart Cafe',
      environment: 'qbite-demo-sandbox',
      source: 'IT Service Desk (Demo)',
      reporter: payload.actor || 'Demo Operator',
      diagnosticLogs: payload.diagnosticLogs,
    });
    const s = demoStore.getState();
    const ticket = s.tickets.find((t) => t.incidentId === incident.id)!;
    if (payload.priority) ticket.priority = payload.priority;
    if (payload.assignedTeam) ticket.assignedTeam = payload.assignedTeam;
    if (payload.assignedOperator) ticket.assignedOperator = payload.assignedOperator;
    demoStore.save();
    return { ticket, incident };
  },

  updateTicket: async (
    ticketId: string,
    payload: {
      priority?: TicketPriority;
      assignedTeam?: string;
      assignedOperator?: string;
      status?: TicketStatus;
      action?: 'ESCALATE' | 'REOPEN';
      note?: string;
      actor?: string;
    }
  ) => {
    const s = demoStore.getState();
    const ticket = s.tickets.find((t) => t.id === ticketId);
    if (!ticket) throw new ApiError(`Ticket ${ticketId} not found.`, 404, 'NOT_FOUND');
    const now = new Date().toISOString();
    const prev = ticket.status;
    if (payload.priority) ticket.priority = payload.priority;
    if (payload.assignedTeam) ticket.assignedTeam = payload.assignedTeam;
    if (payload.assignedOperator) ticket.assignedOperator = payload.assignedOperator;
    if (payload.action === 'ESCALATE') ticket.status = 'ESCALATED';
    else if (payload.action === 'REOPEN') ticket.status = 'REOPENED';
    else if (payload.status) ticket.status = payload.status;
    ticket.updatedAt = now;
    ticket.activityHistory.unshift({
      id: makeId('ACT'),
      timestamp: now,
      actor: payload.actor || 'Demo Operator',
      action: payload.action || 'TICKET_UPDATED',
      fromStatus: prev,
      toStatus: ticket.status,
      note: payload.note || `Updated ticket status to ${ticket.status}.`,
    });
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: ticket.incidentId,
        eventType: payload.action === 'ESCALATE' ? 'TICKET_ESCALATED' : payload.action === 'REOPEN' ? 'TICKET_REOPENED' : 'TICKET_UPDATED',
        actor: payload.actor || 'Demo Operator',
        description: `Updated ticket ${ticket.id} (${prev} -> ${ticket.status}).`,
      })
    );
    demoStore.save();
    return { ticket };
  },

  triggerLiveDemo: async (actor: string): Promise<LiveDemoTriggerResult> => {
    const now = new Date().toISOString();
    const simulatedOrderFlow: SimulatedOrderFlowStep[] = [
      {
        step: 'Student Login',
        service: 'auth-service',
        status: 'OK',
        httpCode: 200,
        latencyMs: 26,
        detail: 'Campus SSO session issued locally for student account S-2041 (zero live auth calls).',
      },
      {
        step: 'Browse Menu',
        service: 'menu-api',
        status: 'OK',
        httpCode: 200,
        latencyMs: 34,
        detail: 'Loaded SVCE Smart Cafe menu catalog v418 (18 items available).',
      },
      {
        step: 'Cart Checkout',
        service: 'student-portal',
        status: 'OK',
        httpCode: 200,
        latencyMs: 52,
        detail: 'Built checkout payload: 2x Paneer Wrap, 1x Filter Coffee (₹195 total).',
      },
      {
        step: 'Order Submission (POST /orders)',
        service: 'order-api',
        status: 'FAILED',
        httpCode: 503,
        latencyMs: 2850,
        detail: 'Order transaction rolled back after upstream datastore write timeout.',
      },
      {
        step: 'Orders Ledger Persistence',
        service: 'firebase-database',
        status: 'FAILED',
        httpCode: 503,
        latencyMs: 3420,
        detail: 'Simulated WRITE_LOCK_TIMEOUT on orders ledger (48 pending writes blocked).',
      },
    ];

    const res = demoStore.injectScenario({ scenarioKeyOrIncidentId: 'ORDER_WRITE_FAILURE', actor });
    const s = demoStore.getState();

    // Ensure peer cascading degradation is visible on order-api as well as firebase-database
    s.serviceOverrides['order-api'] = {
      healthStatus: 'DEGRADED',
      httpCode: 503,
      cpuPercent: 66,
      memoryPercent: 61,
      responseTimeMs: 2850,
      errorRatePercent: 31.4,
      failedRequests: 184,
      dbWritesPerSec: 5,
      note: 'Cascading POST /orders HTTP 503 rollback from firebase-database write lock contention.',
      updatedAt: now,
    };

    // Enrich diagnostic logs with step-by-step simulated student order journey trace
    const journeyTrace = [
      `${now} INFO [auth-service] Student S-2041 authenticated cleanly (HTTP 200, 26ms)`,
      `${now} INFO [menu-api] Served cafeteria catalog v418 to student-portal (HTTP 200, 34ms)`,
      `${now} INFO [student-portal] Submitted cart checkout (2x Paneer Wrap, 1x Filter Coffee)`,
    ].join('\n');

    const log = s.logs.find((l) => l.incidentId === res.incident.id);
    if (log) {
      log.rawContent = `${journeyTrace}\n${log.rawContent}`;
      const reanalyzed = analyzeDemoLogs(log.rawContent);
      log.parsedEntries = reanalyzed.parsedEntries;
      log.analysisSummary = reanalyzed.analysisSummary;
      log.entryCount = reanalyzed.parsedEntries.length;
      log.errorCount = reanalyzed.analysisSummary.errorCount + reanalyzed.analysisSummary.criticalCount;
      log.warningCount = reanalyzed.analysisSummary.warningCount;
    }

    const ticket = s.tickets.find((t) => t.incidentId === res.incident.id)!;
    s.auditLogs.unshift(
      makeAuditLog({
        incidentId: res.incident.id,
        eventType: 'LIVE_DEMO_TRIGGERED',
        actor,
        description: `Simulated Student Order flow failed at POST /orders (HTTP 503) -> raised ${res.incident.id} and ticket ${ticket.id} locally.`,
        metadata: {
          simulatedOrderFlow,
          ticketId: ticket.id,
          affectedServices: ['student-portal', 'order-api', 'firebase-database'],
        },
      })
    );
    demoStore.save();

    return {
      incident: res.incident,
      log: log!,
      ticket,
      simulatedOrderFlow,
    };
  },

  triggerSimulatedFault: async (payload: {
    faultType: SimulatedFaultType;
    targetService: string;
    actor?: string;
    scenarioKey?: DemoScenarioKey;
    severity?: IncidentSeverity;
    description?: string;
  }): Promise<SimulatedFaultResult> => {
    const keyMap: Record<SimulatedFaultType, DemoScenarioKey> = {
      DB_CONNECTIVITY: 'ORDER_WRITE_FAILURE',
      SERVICE_OUTAGE: 'CLIENT_RUNTIME_ERROR',
      API_FAILURE: 'KITCHEN_QUEUE_LAG',
      LATENCY_SPIKE: 'SERVICE_LATENCY_SPIKE',
    };
    const resolvedKey = payload.scenarioKey || keyMap[payload.faultType];
    const actor = payload.actor || 'Demo Fault Lab';
    const res = demoStore.injectScenario({
      scenarioKeyOrIncidentId: resolvedKey,
      affectedService: payload.targetService,
      severity: payload.severity,
      description: payload.description,
      actor,
    });
    const s = demoStore.getState();
    const tpl = QBITE_SEVEN_SCENARIO_TEMPLATES.find((t) => t.key === resolvedKey) || QBITE_SEVEN_SCENARIO_TEMPLATES[0];
    const peerEdge =
      QBITE_TOPOLOGY_EDGES.find((e) => e.from === payload.targetService && e.to !== 'student') ||
      QBITE_TOPOLOGY_EDGES.find((e) => e.to === payload.targetService && e.from !== 'student');
    const correlatedService =
      payload.targetService === tpl.service
        ? tpl.correlatedService
        : peerEdge
          ? peerEdge.from === payload.targetService
            ? peerEdge.to
            : peerEdge.from
          : tpl.correlatedService;

    return {
      ok: true,
      faultType: payload.faultType,
      targetService: payload.targetService,
      correlatedService,
      incident: res.incident,
      logs: s.logs.filter((l) => l.incidentId === res.incident.id),
      ticket: s.tickets.find((t) => t.incidentId === res.incident.id)!,
      enterprise: buildDemoEnterpriseSnapshot(s),
      message: `Simulated ${res.scenarioName} (${payload.faultType}) injected into ${payload.targetService} (cascading impact on ${correlatedService}).`,
    };
  },

  getScorecard: async (): Promise<{ scorecard: ScorecardMetrics }> => {
    return { scorecard: buildDemoScorecard(demoStore.getState()) };
  },

  listAuditLogs: async (params?: {
    incidentId?: string;
    severity?: string;
    service?: string;
    actionType?: string;
    from?: string;
    to?: string;
    result?: string;
  }): Promise<{ auditLogs: AuditLogRecord[] }> => {
    const s = demoStore.getState();
    const incMap = new Map(s.incidents.map((i) => [i.id, i]));
    const severityFilter = params?.severity?.trim().toUpperCase();
    const serviceFilter = params?.service?.trim().toLowerCase();
    const actionTypeFilter = params?.actionType?.trim().toUpperCase();
    const fromFilter = params?.from?.trim();
    const toFilter = params?.to?.trim();
    const resultFilter = params?.result?.trim().toUpperCase();
    const incidentQuery = params?.incidentId?.trim().toLowerCase();

    const filtered = s.auditLogs.filter((entry) => {
      if (incidentQuery) {
        const matchesIncidentOrDesc =
          (entry.incidentId || '').toLowerCase().includes(incidentQuery) ||
          entry.description.toLowerCase().includes(incidentQuery);
        if (!matchesIncidentOrDesc) return false;
      }
      const linked = entry.incidentId ? incMap.get(entry.incidentId) : undefined;
      if (severityFilter && severityFilter !== 'ALL' && linked?.severity !== severityFilter) {
        return false;
      }
      if (serviceFilter && serviceFilter !== 'all') {
        const matchesService =
          linked?.affectedService.toLowerCase() === serviceFilter ||
          JSON.stringify(entry.metadata).toLowerCase().includes(serviceFilter);
        if (!matchesService) return false;
      }
      if (actionTypeFilter && actionTypeFilter !== 'ALL' && entry.eventType !== actionTypeFilter) {
        return false;
      }
      if (fromFilter && entry.createdAt.slice(0, 10) < fromFilter) {
        return false;
      }
      if (toFilter && entry.createdAt.slice(0, 10) > toFilter) {
        return false;
      }
      if (resultFilter && resultFilter !== 'ALL') {
        const metaResult = String(entry.metadata?.result || entry.metadata?.outcome || '').toUpperCase();
        const desc = entry.description.toUpperCase();
        if (resultFilter === 'VERIFIED' && !metaResult.includes('VERIFIED') && !desc.includes('VERIFIED')) {
          return false;
        }
        if (
          resultFilter === 'FAILED' &&
          !metaResult.includes('FAILED') &&
          !entry.eventType.includes('FAILED') &&
          !desc.includes('FAILED')
        ) {
          return false;
        }
        if (resultFilter === 'BLOCKED' && entry.eventType !== 'EXECUTION_BLOCKED' && !metaResult.includes('BLOCKED')) {
          return false;
        }
        if (resultFilter === 'APPROVED' && entry.eventType !== 'APPROVAL_GRANTED' && metaResult !== 'APPROVED') {
          return false;
        }
        if (resultFilter === 'REJECTED' && entry.eventType !== 'APPROVAL_REJECTED' && metaResult !== 'REJECTED') {
          return false;
        }
      }
      return true;
    });

    return { auditLogs: filtered };
  },

  getAnalytics: async (from?: string, to?: string) => {
    const s = demoStore.getState();
    const incidents = s.incidents.filter((inc) => {
      const day = inc.createdAt.slice(0, 10);
      if (from && day < from) return false;
      if (to && day > to) return false;
      return true;
    });

    const incidentIds = new Set(incidents.map((i) => i.id));
    const filteredExecutions = s.executions.filter((e) => incidentIds.has(e.incidentId));
    const filteredApprovals = s.approvals.filter((a) => incidentIds.has(a.incidentId));
    const filteredInvestigations = s.investigations.filter((inv) => incidentIds.has(inv.incidentId));

    const acked = incidents.filter((i) => i.acknowledgedAt);
    const mttaMinutes =
      acked.length > 0
        ? Math.round(
            acked.reduce(
              (acc, i) =>
                acc + Math.max(1, (new Date(i.acknowledgedAt!).getTime() - new Date(i.createdAt).getTime()) / 60000),
              0
            ) / acked.length
          )
        : 0;

    const resolved = incidents.filter((i) => i.resolvedAt);
    const mttrMinutes =
      resolved.length > 0
        ? Math.round(
            resolved.reduce(
              (acc, i) =>
                acc + Math.max(1, (new Date(i.resolvedAt!).getTime() - new Date(i.createdAt).getTime()) / 60000),
              0
            ) / resolved.length
          )
        : 0;

    const decidedApprovals = filteredApprovals.filter((a) => a.decidedAt);
    const approvalTurnaroundMinutes =
      decidedApprovals.length > 0
        ? Math.round(
            decidedApprovals.reduce(
              (acc, a) =>
                acc + Math.max(1, (new Date(a.decidedAt!).getTime() - new Date(a.requestedAt).getTime()) / 60000),
              0
            ) / decidedApprovals.length
          )
        : 0;

    const serviceMap = new Map<string, number>();
    const categoryMap = new Map<string, number>();
    for (const i of incidents) {
      serviceMap.set(i.affectedService, (serviceMap.get(i.affectedService) || 0) + 1);
      categoryMap.set(i.category, (categoryMap.get(i.category) || 0) + 1);
    }

    const severities: IncidentSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
    const severityBreakdown = severities.map((name) => ({
      name,
      count: incidents.filter((i) => i.severity === name).length,
    }));

    const categoryBreakdown = Array.from(categoryMap.entries())
      .map(([name, count]) => ({ name, count }))
      .filter((c) => c.count > 0);

    const recurringServices = Array.from(serviceMap.entries())
      .map(([service, count]) => ({ service, count }))
      .sort((a, b) => b.count - a.count);

    const approvalBreakdown = [
      { name: 'APPROVED', count: filteredApprovals.filter((a) => a.status === 'APPROVED').length },
      { name: 'PENDING', count: filteredApprovals.filter((a) => a.status === 'PENDING').length },
      { name: 'MORE_EVIDENCE', count: filteredApprovals.filter((a) => a.status === 'MORE_EVIDENCE_REQUESTED').length },
      { name: 'REJECTED', count: filteredApprovals.filter((a) => a.status === 'REJECTED').length },
    ].filter((x) => x.count > 0);

    const verificationBreakdown = [
      {
        name: 'VERIFIED',
        count: filteredExecutions.filter(
          (e) => e.verification.outcome === 'VERIFIED' || (e.verification.passed && !e.verification.outcome)
        ).length,
      },
      {
        name: 'FAILED',
        count: filteredExecutions.filter(
          (e) => e.verification.outcome === 'FAILED' || (!e.verification.passed && e.verification.outcome !== 'INCONCLUSIVE')
        ).length,
      },
      {
        name: 'INCONCLUSIVE',
        count: filteredExecutions.filter((e) => e.verification.outcome === 'INCONCLUSIVE').length,
      },
    ].filter((x) => x.count > 0);

    const investigationBreakdown = [
      { name: 'GEMINI AI', count: filteredInvestigations.filter((i) => i.provider === 'GEMINI').length },
      { name: 'DEMO ANALYZER', count: filteredInvestigations.filter((i) => i.provider !== 'GEMINI').length },
    ].filter((x) => x.count > 0);

    return {
      totals: {
        incidentVolume: incidents.length,
        mttaMinutes,
        mttrMinutes,
        successfulRecoveries: filteredExecutions.filter((e) => e.status === 'SUCCESS').length,
        failedRecoveries: filteredExecutions.filter((e) => e.status !== 'SUCCESS').length,
        approvalTurnaroundMinutes,
        pendingApprovals: filteredApprovals.filter((a) => a.status === 'PENDING').length,
      },
      severityBreakdown,
      categoryBreakdown,
      recurringServices,
      approvalBreakdown,
      verificationBreakdown,
      investigationBreakdown,
      incidents,
    };
  },

  resetDemoData: async (actor: string) => {
    demoStore.resetAll(actor);
    return {
      ok: true,
      message: `Full Demo Simulation sandbox reset to clean baseline (no Live data touched). False-positive scenario ${FALSE_POSITIVE_SCENARIO.incidentId} ready.`,
    };
  },

  exportAnalyticsCsvContent: async (from?: string, to?: string): Promise<{ csv: string; filename: string }> => ({
    csv: generateDemoAnalyticsCsv(demoStore.getState(), from, to),
    filename: 'qbite-nexus-demo-incidents-report.csv',
  }),

  listEventLogs: async (
    params?: DemoLogFilterParams
  ): Promise<{ logs: SimulationStreamEvent[]; totalStored: number; liveModeIsolated?: boolean }> => {
    const s = demoStore.getState();
    const filtered = filterDemoEventLogs(s.eventStream || [], params);
    return {
      logs: filtered,
      totalStored: (s.eventStream || []).length,
    };
  },

  clearDemoEventLogs: async (actor: string): Promise<{ ok: boolean; remaining: number }> => {
    demoStore.clearEventLogs(actor);
    return {
      ok: true,
      remaining: demoStore.getState().eventStream.length,
    };
  },

  exportDemoEventLogs: async (
    format: 'json' | 'csv',
    params?: DemoLogFilterParams
  ): Promise<{ content: string; filename: string; count: number }> => {
    const s = demoStore.getState();
    const filtered = filterDemoEventLogs(s.eventStream || [], params);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    if (format === 'csv') {
      return {
        content: exportDemoEventLogsCsv(filtered),
        filename: `qbite-demo-logs-${stamp}.csv`,
        count: filtered.length,
      };
    }
    return {
      content: JSON.stringify(filtered, null, 2),
      filename: `qbite-demo-logs-${stamp}.json`,
      count: filtered.length,
    };
  },

  listQBiteEvents: async (_limit = 25): Promise<{ events: QBiteOperationalEventRecord[]; total: number }> => ({
    events: [],
    total: 0,
  }),

  // Demo-specific helpers
  getTimeSeries: () => demoStore.getState().timeSeries,
  exportAnalyticsCsv: (from?: string, to?: string) => generateDemoAnalyticsCsv(demoStore.getState(), from, to),
  injectCustomScenario: demoStore.injectScenario.bind(demoStore),
  tickSimulation: demoStore.stepTick.bind(demoStore),
};
