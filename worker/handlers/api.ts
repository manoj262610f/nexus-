import type {
  ApprovalRecord,
  AuditEventType,
  AuditLogRecord,
  CascadingFailureLink,
  DashboardSummary,
  DiagnosticLogRecord,
  HealthCheckReport,
  Incident,
  IncidentCategory,
  IncidentLifecycleSummary,
  IncidentSeverity,
  IncidentTimelineEvent,
  QBiteIntegrationMode,
  RecoveryActionType,
  RelatedIncidentMatch,
  RootCauseCorrelation,
  SimulatedFaultType,
  SimulationEnvironmentMode,
  SymptomCauseLink,
  SyntheticTelemetrySnapshot,
} from '../../src/types/nexus';
import {
  apiSuccessResponse,
  cleanString,
  ENVIRONMENT_MODES,
  errorResponse,
  INCIDENT_CATEGORIES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  isValidIncidentId,
  jsonResponse,
  parseJsonBody,
  RECOVERY_ACTION_TYPES,
  validateCreateIncidentBody,
} from '../middleware/validation';
import { runCopilotQuestion } from '../services/copilot';
import {
  buildSymptomCauseLinksFromReport,
  checkGeminiProviderHealth,
  ensureCompleteInvestigationRecord,
  GeminiInvestigationError,
  isGeminiApiKeyConfigured,
  runGeminiInvestigation,
} from '../services/gemini';
import {
  buildIntegrationStatusReport,
  hasRealQBiteConfiguration,
  QBITE_INTEGRATION_NOTICE,
  QBiteLiveAdapter,
  QBiteSimulationAdapter,
  type QBiteServiceTelemetryDomain,
  type QBiteMenuItemDomain,
} from '../services/integration-adapter';
import { analyzeDiagnosticLogs } from '../services/log-analyzer';
import {
  executeSimulatedRecoveryAndVerify,
  generateRecoveryPlan,
  getRankedRecoveryOptions,
  type RankedRecoveryOption,
  validateExecutionAuthorization,
} from '../services/recovery-engine';
import { recommendRunbooksForIncident } from '../services/runbook-engine';
import {
  ALL_SCENARIOS,
  computeEnterpriseSnapshot,
  NEXUS_MART_TOPOLOGY,
  QBITE_SCENARIOS,
  QBITE_TOPOLOGY,
} from '../services/seed';
import type { StorageAdapter } from '../services/storage';
import { createTicketForIncident, generateResolutionNotes } from '../services/ticket-engine';
import type { WorkerEnv } from '../types/env';
import { ensureTicketSynced } from './ps21';

const DEFAULT_DEMO_OPERATOR = 'Alex Rivera (Demo SRE Lead)';

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

async function appendAudit(
  storage: StorageAdapter,
  eventType: AuditEventType,
  actor: string,
  description: string,
  incidentId: string | null = null,
  metadata: Record<string, unknown> = {}
): Promise<AuditLogRecord> {
  const entry: AuditLogRecord = {
    id: newId('AUD'),
    incidentId: incidentId ? cleanString(incidentId, 64) || null : null,
    eventType: (cleanString(eventType, 80) || 'INCIDENT_UPDATED') as AuditEventType,
    actor: cleanString(actor, 120) || DEFAULT_DEMO_OPERATOR,
    description: cleanString(description, 2000),
    metadata,
    createdAt: new Date().toISOString(),
  };
  await storage.addAuditLog(entry);
  return entry;
}

export async function handleAiHealth(env: WorkerEnv, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const forceRefresh =
    request.method.toUpperCase() === 'POST' ||
    url.searchParams.get('refresh') === '1' ||
    url.searchParams.get('probe') === 'ai';

  const aiDiagnostics = await checkGeminiProviderHealth({
    apiKey: env.GEMINI_API_KEY,
    modelName: env.GEMINI_MODEL || 'gemini-4-hydrogen',
    operatingMode: 'LIVE',
    forceRefresh,
  });

  const geminiStatus: HealthCheckReport['gemini']['status'] =
    aiDiagnostics.status === 'CONNECTED'
      ? 'CONFIGURED'
      : aiDiagnostics.status === 'SIMULATED_CONNECTED'
        ? 'SIMULATED_CONNECTED'
        : aiDiagnostics.status === 'ERROR'
          ? 'ERROR'
          : 'NOT_CONFIGURED';

  return jsonResponse({
    aiDiagnostics,
    gemini: {
      status: geminiStatus,
      model: aiDiagnostics.modelConfigured,
      detail: aiDiagnostics.detail,
    },
  });
}

export async function handleHealth(
  storage: StorageAdapter,
  env: WorkerEnv,
  runtimeLabel: string,
  request?: Request
): Promise<Response> {
  const checkedAt = new Date().toISOString();
  const url = request ? new URL(request.url) : null;
  const forceAiRefresh = url
    ? url.searchParams.get('probe') === 'ai' || url.searchParams.get('refresh') === '1'
    : false;

  const [dbCheck, aiDiagnostics] = await Promise.all([
    storage.checkConnectivity(),
    checkGeminiProviderHealth({
      apiKey: env.GEMINI_API_KEY,
      modelName: env.GEMINI_MODEL || 'gemini-4-hydrogen',
      operatingMode: 'LIVE',
      forceRefresh: forceAiRefresh,
    }),
  ]);

  let recentSystemEvents: Awaited<ReturnType<StorageAdapter['listSystemEvents']>> = [];
  if (storage.mode === 'DEMO_ADAPTER' || dbCheck.ok) {
    try {
      recentSystemEvents = await storage.listSystemEvents(15);
    } catch {
      recentSystemEvents = [];
    }
  }

  const isAuthPending =
    storage.mode === 'FIRESTORE' &&
    !dbCheck.ok &&
    (dbCheck.detail.includes('Authentication required') || dbCheck.detail.includes('service-account'));

  const databaseStatus: HealthCheckReport['database']['status'] =
    storage.mode === 'FIRESTORE'
      ? dbCheck.ok
        ? 'HEALTHY'
        : isAuthPending
          ? 'NOT_CONFIGURED'
          : 'ERROR'
      : 'DEMO_ADAPTER';

  const geminiStatus: HealthCheckReport['gemini']['status'] =
    aiDiagnostics.status === 'CONNECTED'
      ? 'CONFIGURED'
      : aiDiagnostics.status === 'SIMULATED_CONNECTED'
        ? 'SIMULATED_CONNECTED'
        : aiDiagnostics.status === 'ERROR'
          ? 'ERROR'
          : 'NOT_CONFIGURED';

  const overallStatus: HealthCheckReport['overallStatus'] =
    databaseStatus === 'ERROR' || aiDiagnostics.status === 'ERROR'
      ? 'DEGRADED'
      : databaseStatus === 'NOT_CONFIGURED' || aiDiagnostics.status === 'NOT_CONFIGURED'
        ? 'NOT_CONFIGURED'
        : 'HEALTHY';

  const report: HealthCheckReport = {
    overallStatus,
    checkedAt,
    environment: env.ENVIRONMENT || (storage.mode === 'FIRESTORE' ? 'cloudflare-production' : 'aistudio-demo-preview'),
    workerRuntime: {
      status: storage.mode === 'FIRESTORE' ? 'HEALTHY' : 'PREVIEW_ADAPTER',
      runtime: runtimeLabel,
      detail:
        storage.mode === 'FIRESTORE'
          ? 'Running directly inside Cloudflare Workers runtime with Google Cloud Firestore.'
          : 'Running in Google AI Studio preview Express adapter with Cloudflare Worker-compatible API handlers.',
    },
    api: {
      status: 'HEALTHY',
      version: 'v1',
      basePath: '/api/v1',
    },
    database: {
      status: databaseStatus,
      engine:
        storage.mode === 'FIRESTORE'
          ? 'Google Cloud Firestore (Named Database)'
          : 'Demo In-Memory + Local Snapshot Adapter',
      detail: dbCheck.detail,
    },
    gemini: {
      status: geminiStatus,
      model: aiDiagnostics.modelConfigured,
      detail: aiDiagnostics.detail,
    },
    aiDiagnostics,
    frontend: {
      status: 'HEALTHY',
      detail: 'Single-page React application reachable and serving API responses.',
    },
    recentSystemEvents,
  };

  return jsonResponse(report);
}

export async function handleEnterpriseSnapshot(storage: StorageAdapter, env?: WorkerEnv): Promise<Response> {
  const [environmentMode, integrationMode, incidents, executions, auditLogs, logs] = await Promise.all([
    storage.getEnvironmentMode(),
    storage.getIntegrationMode(),
    storage.listIncidents(),
    storage.listExecutions(),
    storage.listAuditLogs(),
    storage.listLogs(),
  ]);

  let realQBiteConnected = false;
  let liveTelemetry: QBiteServiceTelemetryDomain[] = [];
  let liveMenuSnapshot: QBiteMenuItemDomain[] = [];
  if (integrationMode === 'REAL_QBITE' && hasRealQBiteConfiguration(env)) {
    const liveAdapter = new QBiteLiveAdapter(env);
    const health = await liveAdapter.checkServiceHealth();
    realQBiteConnected = health.ok && liveAdapter.isConnected;
    if (realQBiteConnected) {
      [liveTelemetry, liveMenuSnapshot] = await Promise.all([
        liveAdapter.fetchRecentTelemetry(),
        liveAdapter.fetchMenuOperationalItems(),
      ]);
    }
  }

  const enterprise = computeEnterpriseSnapshot({
    environmentMode,
    integrationMode,
    realQBiteConnected,
    incidents,
    executions,
    auditLogs,
    logs,
    liveTelemetry,
    liveMenuSnapshot,
  });

  return jsonResponse({ enterprise });
}

export async function handleSetEnvironmentMode(storage: StorageAdapter, request: Request): Promise<Response> {
  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const requestedMode = String(body.mode || '').toUpperCase() as SimulationEnvironmentMode;
  if (!ENVIRONMENT_MODES.includes(requestedMode)) {
    return errorResponse(`Invalid mode. Allowed values: ${ENVIRONMENT_MODES.join(', ')}.`, 400);
  }
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;

  const updatedMode = await storage.setEnvironmentMode(requestedMode);
  await appendAudit(
    storage,
    'ENVIRONMENT_MODE_CHANGED',
    actor,
    `Switched QBite simulated environment mode to ${updatedMode}.`,
    null,
    { mode: updatedMode }
  );

  const [integrationMode, incidents, executions, auditLogs, logs] = await Promise.all([
    storage.getIntegrationMode(),
    storage.listIncidents(),
    storage.listExecutions(),
    storage.listAuditLogs(),
    storage.listLogs(),
  ]);
  const enterprise = computeEnterpriseSnapshot({
    environmentMode: updatedMode,
    integrationMode,
    incidents,
    executions,
    auditLogs,
    logs,
  });

  return jsonResponse({ environmentMode: updatedMode, enterprise });
}

export async function handleListScenarios(storage: StorageAdapter): Promise<Response> {
  const incidents = await storage.listIncidents();
  const incMap = new Map(incidents.map((i) => [i.id, i]));
  return jsonResponse({
    scenarios: ALL_SCENARIOS.map((s) => {
      const linked = incMap.get(s.incidentId) || null;
      const injectionStatus =
        !linked || linked.status === 'RESOLVED' || linked.status === 'CLOSED'
          ? linked?.resolvedAt
            ? 'RECOVERED'
            : 'IDLE'
          : 'INJECTED';
      return {
        ...s,
        injectionStatus,
        incident: linked,
      };
    }),
  });
}

export async function handleResetScenario(
  storage: StorageAdapter,
  scenarioId: string,
  request: Request
): Promise<Response> {
  const normalizedId = cleanString(scenarioId, 40).toUpperCase();
  const known = ALL_SCENARIOS.some((s) => s.incidentId === normalizedId);
  if (!known) {
    return errorResponse(`Demo scenario ${normalizedId} not found.`, 404, 'NOT_FOUND');
  }

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;

  const result = await storage.resetScenario(normalizedId, actor);
  if (!result.ok) {
    return errorResponse(`Unable to reset scenario ${normalizedId}.`, 404, 'NOT_FOUND');
  }

  const [environmentMode, integrationMode, incidents, executions, auditLogs, logs] = await Promise.all([
    storage.getEnvironmentMode(),
    storage.getIntegrationMode(),
    storage.listIncidents(),
    storage.listExecutions(),
    storage.listAuditLogs(),
    storage.listLogs(),
  ]);

  const enterprise = computeEnterpriseSnapshot({
    environmentMode,
    integrationMode,
    incidents,
    executions,
    auditLogs,
    logs,
  });

  return jsonResponse({
    ok: true,
    incident: result.incident,
    enterprise,
    message: `Scenario ${normalizedId} reset independently to synthetic baseline.`,
  });
}

export async function handleInjectQBiteScenario(
  storage: StorageAdapter,
  scenarioId: string,
  request: Request
): Promise<Response> {
  const normalizedId = cleanString(scenarioId, 40).toUpperCase();
  const sc = QBITE_SCENARIOS.find((s) => s.incidentId === normalizedId);
  if (!sc) {
    return errorResponse(`QBite injection scenario ${normalizedId} not found.`, 404, 'NOT_FOUND');
  }

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;

  const result = await storage.injectQBiteScenario(normalizedId, actor);
  if (!result.ok || !result.incident) {
    return errorResponse(`Unable to inject QBite scenario ${normalizedId}.`, 500, 'INJECTION_FAILED');
  }

  const [environmentMode, integrationMode, incidents, executions, auditLogs, logs] = await Promise.all([
    storage.getEnvironmentMode(),
    storage.getIntegrationMode(),
    storage.listIncidents(),
    storage.listExecutions(),
    storage.listAuditLogs(),
    storage.listLogs(),
  ]);

  const enterprise = computeEnterpriseSnapshot({
    environmentMode,
    integrationMode,
    incidents,
    executions,
    auditLogs,
    logs,
  });

  return jsonResponse({
    ok: true,
    incident: result.incident,
    scenario: sc,
    enterprise,
    message: `Injected QBite scenario ${normalizedId} (${sc.name}) into simulated service ${sc.service}.`,
  });
}

export async function handleResetQBiteScenario(
  storage: StorageAdapter,
  scenarioId: string,
  request: Request
): Promise<Response> {
  const normalizedId = cleanString(scenarioId, 40).toUpperCase();
  const sc = QBITE_SCENARIOS.find((s) => s.incidentId === normalizedId);
  if (!sc) {
    return errorResponse(`QBite scenario ${normalizedId} not found.`, 404, 'NOT_FOUND');
  }

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;
  const result = await storage.resetQBiteScenario(normalizedId, actor);

  const [environmentMode, integrationMode, incidents, executions, auditLogs, logs] = await Promise.all([
    storage.getEnvironmentMode(),
    storage.getIntegrationMode(),
    storage.listIncidents(),
    storage.listExecutions(),
    storage.listAuditLogs(),
    storage.listLogs(),
  ]);

  const enterprise = computeEnterpriseSnapshot({
    environmentMode,
    integrationMode,
    incidents,
    executions,
    auditLogs,
    logs,
  });

  return jsonResponse({
    ok: true,
    incident: result.incident,
    enterprise,
    message: `Reset QBite scenario ${normalizedId} to clean healthy simulation state.`,
  });
}

export async function handleResetAllQBite(storage: StorageAdapter, request: Request): Promise<Response> {
  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;
  await storage.resetAllQBiteScenarios(actor);

  const [environmentMode, integrationMode, incidents, executions, auditLogs, logs] = await Promise.all([
    storage.getEnvironmentMode(),
    storage.getIntegrationMode(),
    storage.listIncidents(),
    storage.listExecutions(),
    storage.listAuditLogs(),
    storage.listLogs(),
  ]);

  const enterprise = computeEnterpriseSnapshot({
    environmentMode,
    integrationMode,
    incidents,
    executions,
    auditLogs,
    logs,
  });

  return jsonResponse({
    ok: true,
    enterprise,
    message: 'Reset all 6 QBite simulation scenarios to healthy baseline.',
  });
}

async function getEventIngestionSummary(
  storage: StorageAdapter
): Promise<{ totalIngestedEvents: number; latestEventAt: string | null }> {
  const events = await storage.listQBiteEvents(200);
  return {
    totalIngestedEvents: events.length,
    latestEventAt: events[0]?.receivedAt ?? null,
  };
}

export async function handleGetIntegrationStatus(storage: StorageAdapter, env: WorkerEnv): Promise<Response> {
  const [activeMode, lastTestResult, eventIngestionSummary] = await Promise.all([
    storage.getIntegrationMode(),
    storage.getLastIntegrationTest(),
    getEventIngestionSummary(storage),
  ]);

  if (!hasRealQBiteConfiguration(env)) {
    const status = buildIntegrationStatusReport({
      activeMode: 'SIMULATION',
      env,
      lastTestResult,
      liveVerifiedOk: null,
      eventIngestionSummary,
    });
    return jsonResponse({ integration: status });
  }

  if (activeMode === 'REAL_QBITE') {
    const liveAdapter = new QBiteLiveAdapter(env);
    const diag = await liveAdapter.runFullReadOnlyDiagnostics();
    const status = buildIntegrationStatusReport({
      activeMode: diag.ok ? 'REAL_QBITE' : 'SIMULATION',
      env,
      lastTestResult,
      liveVerifiedOk: diag.ok,
      liveError: diag.error,
      liveDiagnostics: diag.diagnostics,
      eventIngestionSummary,
    });
    return jsonResponse({ integration: status });
  }

  const status = buildIntegrationStatusReport({
    activeMode,
    env,
    lastTestResult,
    liveVerifiedOk: lastTestResult ? lastTestResult.liveAdapterConnected : null,
    eventIngestionSummary,
  });
  return jsonResponse({ integration: status });
}

export async function handleSetIntegrationMode(
  storage: StorageAdapter,
  env: WorkerEnv,
  request: Request
): Promise<Response> {
  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const requested = String(body.mode || '').toUpperCase() as QBiteIntegrationMode;
  if (requested !== 'SIMULATION' && requested !== 'REAL_QBITE') {
    return errorResponse('Invalid integration mode. Allowed: SIMULATION, REAL_QBITE.', 400);
  }
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;
  const eventIngestionSummary = await getEventIngestionSummary(storage);

  if (requested === 'REAL_QBITE' && !hasRealQBiteConfiguration(env)) {
    const lastTestResult = await storage.getLastIntegrationTest();
    const status = buildIntegrationStatusReport({
      activeMode: 'SIMULATION',
      env,
      lastTestResult,
      liveVerifiedOk: null,
      eventIngestionSummary,
    });
    await appendAudit(
      storage,
      'INTEGRATION_MODE_CHANGED',
      actor,
      'Attempted switch to REAL QBITE MODE blocked: live QBite Firebase service-account credentials are not configured yet.',
      null,
      { requestedMode: 'REAL_QBITE', activeMode: 'SIMULATION', connected: false }
    );
    return jsonResponse(
      {
        switched: false,
        activeMode: 'SIMULATION',
        message: `Real QBite integration is NOT connected yet. Remaining in SIMULATION MODE. (${QBITE_INTEGRATION_NOTICE})`,
        integration: status,
      },
      200
    );
  }

  if (requested === 'REAL_QBITE') {
    const liveAdapter = new QBiteLiveAdapter(env);
    const diag = await liveAdapter.runFullReadOnlyDiagnostics();
    const testedAt = new Date().toISOString();
    const updatedTestResult = {
      testedAt,
      simulationAdapterOk: true,
      liveAdapterConnected: diag.ok && liveAdapter.isConnected,
      summary: diag.ok
        ? `Live QBite Firestore verification succeeded (${diag.probes[0]?.detail || 'OK'}).`
        : `Live QBite Firestore verification failed: ${diag.error || 'Unknown error'}`,
    };
    await storage.setLastIntegrationTest(updatedTestResult);

    if (!diag.ok || !liveAdapter.isConnected) {
      await appendAudit(
        storage,
        'INTEGRATION_MODE_CHANGED',
        actor,
        `Attempted switch to REAL QBITE MODE blocked: ${diag.error || 'Live Firestore verification failed.'}`,
        null,
        { requestedMode: 'REAL_QBITE', activeMode: 'SIMULATION', connected: false }
      );
      return jsonResponse(
        {
          switched: false,
          activeMode: 'SIMULATION',
          message: `Live QBite Firestore check failed (${diag.error || 'Authentication or database error'}). Remaining in SIMULATION MODE.`,
          integration: buildIntegrationStatusReport({
            activeMode: 'SIMULATION',
            env,
            lastTestResult: updatedTestResult,
            liveVerifiedOk: false,
            liveError: diag.error,
            liveDiagnostics: diag.diagnostics,
            eventIngestionSummary,
          }),
        },
        200
      );
    }

    const mode = await storage.setIntegrationMode('REAL_QBITE');
    await appendAudit(
      storage,
      'INTEGRATION_MODE_CHANGED',
      actor,
      `Verified live read-only Firestore connectivity and switched integration adapter mode to ${mode}.`,
      null,
      { activeMode: mode, connected: true, readOnly: true }
    );
    return jsonResponse({
      switched: true,
      activeMode: mode,
      message: 'Verified read-only connection to QBite named Firestore database. Integration mode set to REAL_QBITE (read-only).',
      integration: buildIntegrationStatusReport({
        activeMode: mode,
        env,
        lastTestResult: updatedTestResult,
        liveVerifiedOk: true,
        liveDiagnostics: diag.diagnostics,
        eventIngestionSummary,
      }),
    });
  }

  const mode = await storage.setIntegrationMode('SIMULATION');
  await appendAudit(
    storage,
    'INTEGRATION_MODE_CHANGED',
    actor,
    `Switched integration adapter mode to ${mode}.`,
    null,
    { activeMode: mode }
  );
  const lastTestResult = await storage.getLastIntegrationTest();
  return jsonResponse({
    switched: true,
    activeMode: mode,
    message: `Integration mode set to ${mode}.`,
    integration: buildIntegrationStatusReport({
      activeMode: mode,
      env,
      lastTestResult,
      liveVerifiedOk: hasRealQBiteConfiguration(env) && lastTestResult ? lastTestResult.liveAdapterConnected : null,
      eventIngestionSummary,
    }),
  });
}

export async function handleTestIntegration(
  storage: StorageAdapter,
  env: WorkerEnv,
  request: Request
): Promise<Response> {
  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;

  const [environmentMode, integrationMode, incidents, executions, auditLogs, logs, eventIngestionSummary] =
    await Promise.all([
      storage.getEnvironmentMode(),
      storage.getIntegrationMode(),
      storage.listIncidents(),
      storage.listExecutions(),
      storage.listAuditLogs(),
      storage.listLogs(),
      getEventIngestionSummary(storage),
    ]);
  const enterprise = computeEnterpriseSnapshot({
    environmentMode,
    integrationMode,
    incidents,
    executions,
    auditLogs,
    logs,
  });

  const simAdapter = new QBiteSimulationAdapter();
  const liveAdapter = new QBiteLiveAdapter(env);
  const [simHealth, liveDiag] = await Promise.all([
    simAdapter.checkServiceHealth(enterprise.services),
    liveAdapter.runFullReadOnlyDiagnostics(),
  ]);

  const liveHealth =
    liveDiag.probes[0] ||
    (await liveAdapter.checkServiceHealth());

  const liveConnected = liveDiag.ok && liveAdapter.isConnected;

  const lastTestResult = {
    testedAt: new Date().toISOString(),
    simulationAdapterOk: true,
    liveAdapterConnected: liveConnected,
    summary: `Simulation Adapter ready (${simHealth.detail}). Live QBite Adapter: ${liveHealth.detail}`,
  };
  await storage.setLastIntegrationTest(lastTestResult);

  await appendAudit(
    storage,
    'INTEGRATION_SELF_TEST',
    actor,
    lastTestResult.summary,
    null,
    { simulationAdapterOk: true, liveAdapterConnected: liveConnected }
  );

  return jsonResponse({
    ok: true,
    checks: [simHealth, liveHealth],
    liveProbes: liveDiag.probes,
    liveDiagnostics: liveDiag.diagnostics,
    integration: buildIntegrationStatusReport({
      activeMode: integrationMode,
      env,
      lastTestResult,
      liveVerifiedOk: hasRealQBiteConfiguration(env) ? liveConnected : null,
      liveError: liveDiag.error,
      liveDiagnostics: liveDiag.diagnostics,
      eventIngestionSummary,
    }),
  });
}

export async function handleDashboardSummary(storage: StorageAdapter, env: WorkerEnv): Promise<Response> {
  const [incidents, rawInvestigations, approvals, executions, auditLogs, environmentMode, integrationMode, logs] =
    await Promise.all([
      storage.listIncidents(),
      storage.listInvestigations(),
      storage.listApprovals(),
      storage.listExecutions(),
      storage.listAuditLogs(),
      storage.getEnvironmentMode(),
      storage.getIntegrationMode(),
      storage.listLogs(),
    ]);

  const incidentMap = new Map(incidents.map((i) => [i.id, i]));
  const investigations = rawInvestigations.map((inv) =>
    ensureCompleteInvestigationRecord(inv, incidentMap.get(inv.incidentId))
  );

  const totalIncidents = incidents.length;
  const openIncidents = incidents.filter((i) => i.status === 'OPEN').length;
  const criticalIncidents = incidents.filter(
    (i) => i.severity === 'CRITICAL' && i.status !== 'RESOLVED' && i.status !== 'CLOSED'
  ).length;
  const investigatingIncidents = incidents.filter((i) => i.status === 'INVESTIGATING').length;
  const awaitingApprovalIncidents = incidents.filter((i) => i.status === 'AWAITING_APPROVAL').length;
  const resolvedIncidents = incidents.filter((i) => i.status === 'RESOLVED' || i.status === 'CLOSED').length;
  const failedIncidents = incidents.filter((i) => i.status === 'FAILED').length;

  const resolvedWithTimes = incidents.filter((i) => i.resolvedAt && i.createdAt);
  const avgResolutionMinutes =
    resolvedWithTimes.length > 0
      ? Math.round(
          resolvedWithTimes.reduce((sum, i) => {
            const diff = (new Date(i.resolvedAt!).getTime() - new Date(i.createdAt).getTime()) / 60000;
            return sum + Math.max(1, diff);
          }, 0) / resolvedWithTimes.length
        )
      : 0;

  const completedInvestigations = investigations.filter((inv) => inv.status === 'COMPLETED').length;
  const aiInvestigationSuccessRate =
    investigations.length > 0 ? Math.round((completedInvestigations / investigations.length) * 100) : 0;

  const dayBuckets = new Map<string, { total: number; resolved: number; critical: number }>();
  for (const inc of incidents) {
    const day = inc.createdAt.slice(0, 10);
    const cur = dayBuckets.get(day) || { total: 0, resolved: 0, critical: 0 };
    cur.total += 1;
    if (inc.status === 'RESOLVED' || inc.status === 'CLOSED') cur.resolved += 1;
    if (inc.severity === 'CRITICAL') cur.critical += 1;
    dayBuckets.set(day, cur);
  }
  const incidentsOverTime = Array.from(dayBuckets.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, counts]) => ({ date: date.slice(5), ...counts }));

  const severities: IncidentSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  const severityDistribution = severities.map((name) => ({
    name,
    value: incidents.filter((i) => i.severity === name).length,
  }));

  const categoryCounts = new Map<string, number>();
  for (const inc of incidents) {
    categoryCounts.set(inc.category, (categoryCounts.get(inc.category) || 0) + 1);
  }
  const categoryDistribution = Array.from(categoryCounts.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  const resolutionTrends = incidentsOverTime.map((bucket) => {
    const matching = resolvedWithTimes.filter((i) => i.createdAt.slice(5, 10) === bucket.date);
    const avg =
      matching.length > 0
        ? Math.round(
            matching.reduce(
              (s, i) => s + Math.max(1, (new Date(i.resolvedAt!).getTime() - new Date(i.createdAt).getTime()) / 60000),
              0
            ) / matching.length
          )
        : 0;
    return { label: bucket.date, avgMinutes: avg, count: matching.length };
  });

  const systemHealthTrends = incidentsOverTime.map((bucket) => {
    const errorRate = bucket.total > 0 ? Math.min(100, Math.round((bucket.critical / bucket.total) * 25 + 2)) : 0;
    const availability = Math.max(85, 100 - errorRate);
    return {
      timestamp: bucket.date,
      availability,
      errorRate,
    };
  });

  const geminiConfigured = isGeminiApiKeyConfigured(env.GEMINI_API_KEY);

  const enterprise = computeEnterpriseSnapshot({
    environmentMode,
    integrationMode,
    incidents,
    executions,
    auditLogs,
    logs,
  });

  const summary: DashboardSummary = {
    metrics: {
      totalIncidents,
      openIncidents,
      criticalIncidents,
      investigatingIncidents,
      awaitingApprovalIncidents,
      resolvedIncidents,
      failedIncidents,
      avgResolutionMinutes,
      aiInvestigationSuccessRate,
    },
    charts: {
      incidentsOverTime,
      severityDistribution,
      categoryDistribution,
      resolutionTrends,
      systemHealthTrends,
    },
    recentIncidents: incidents.slice(0, 6),
    criticalAlerts: incidents.filter((i) => i.severity === 'CRITICAL' && i.status !== 'RESOLVED' && i.status !== 'CLOSED'),
    activeInvestigations: investigations.slice(0, 5).map((inv) => ({
      ...inv,
      incidentTitle: incidentMap.get(inv.incidentId)?.title || inv.incidentId,
    })),
    pendingApprovals: approvals
      .filter((a) => a.status === 'PENDING')
      .map((a) => ({
        ...a,
        incidentTitle: incidentMap.get(a.incidentId)?.title || a.incidentId,
        severity: incidentMap.get(a.incidentId)?.severity || 'MEDIUM',
      })),
    latestRecoveries: executions.slice(0, 5).map((e) => ({
      ...e,
      incidentTitle: incidentMap.get(e.incidentId)?.title || e.incidentId,
    })),
    storageMode: storage.mode,
    geminiConfigured,
    enterprise,
  };

  return jsonResponse(summary);
}

export async function handleListIncidents(storage: StorageAdapter, url: URL): Promise<Response> {
  let incidents = await storage.listIncidents();
  const search = (url.searchParams.get('search') || '').trim().toLowerCase();
  const severity = (url.searchParams.get('severity') || '').trim().toUpperCase();
  const category = (url.searchParams.get('category') || '').trim().toUpperCase();
  const status = (url.searchParams.get('status') || '').trim().toUpperCase();
  const service = (url.searchParams.get('service') || '').trim().toLowerCase();
  const sortBy = url.searchParams.get('sortBy') || 'createdAt';
  const sortDir = url.searchParams.get('sortDir') === 'asc' ? 1 : -1;

  if (search) {
    incidents = incidents.filter(
      (i) =>
        i.id.toLowerCase().includes(search) ||
        i.title.toLowerCase().includes(search) ||
        i.description.toLowerCase().includes(search) ||
        i.affectedService.toLowerCase().includes(search) ||
        i.affectedApplication.toLowerCase().includes(search)
    );
  }
  if (severity && severity !== 'ALL') {
    incidents = incidents.filter((i) => i.severity === severity);
  }
  if (category && category !== 'ALL') {
    incidents = incidents.filter((i) => i.category === category);
  }
  if (status && status !== 'ALL') {
    incidents = incidents.filter((i) => i.status === status);
  }
  if (service && service !== 'all') {
    incidents = incidents.filter((i) => i.affectedService.toLowerCase() === service);
  }

  const sevRank: Record<IncidentSeverity, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
  incidents.sort((a, b) => {
    if (sortBy === 'severity') return (sevRank[a.severity] - sevRank[b.severity]) * sortDir;
    if (sortBy === 'status') return a.status.localeCompare(b.status) * sortDir;
    if (sortBy === 'id') return a.id.localeCompare(b.id) * sortDir;
    return a.createdAt.localeCompare(b.createdAt) * sortDir;
  });

  return jsonResponse({ incidents });
}

export async function handleCreateIncident(storage: StorageAdapter, request: Request): Promise<Response> {
  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const validation = validateCreateIncidentBody(body);
  if (!validation.valid) return errorResponse(validation.message, 400);

  const id = await storage.nextIncidentId();
  const now = new Date().toISOString();
  const { diagnosticLogs, logSourceName, syntheticTelemetry, ...coreData } = validation.data;

  const incident: Incident = {
    id,
    ...coreData,
    status: 'OPEN',
    isDemo: Boolean(body.isDemo ?? true),
    syntheticTelemetry,
    acknowledgedAt: null,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  await storage.createIncident(incident);
  await appendAudit(
    storage,
    'INCIDENT_CREATED',
    incident.reporter,
    `Created incident ${incident.id}: ${incident.title}`,
    incident.id,
    { severity: incident.severity, category: incident.category, affectedService: incident.affectedService }
  );

  let attachedLog: DiagnosticLogRecord | null = null;
  if (diagnosticLogs.trim().length > 0) {
    const analyzed = analyzeDiagnosticLogs(diagnosticLogs);
    attachedLog = {
      id: newId('LOG'),
      incidentId: incident.id,
      sourceName: logSourceName,
      rawContent: diagnosticLogs,
      parsedEntries: analyzed.parsedEntries,
      analysisSummary: analyzed.analysisSummary,
      entryCount: analyzed.parsedEntries.length,
      errorCount: analyzed.analysisSummary.errorCount + analyzed.analysisSummary.criticalCount,
      warningCount: analyzed.analysisSummary.warningCount,
      submittedBy: incident.reporter,
      createdAt: now,
    };
    await storage.addLog(attachedLog);
    await appendAudit(
      storage,
      'LOGS_SUBMITTED',
      incident.reporter,
      `Attached ${attachedLog.entryCount} diagnostic log line(s) (${attachedLog.sourceName}) during creation of ${incident.id}.`,
      incident.id,
      { logId: attachedLog.id, errorCount: attachedLog.errorCount, warningCount: attachedLog.warningCount }
    );
  }

  const initialTicket = createTicketForIncident({ incident, actor: incident.reporter });
  await storage.upsertTicket(initialTicket);
  await appendAudit(
    storage,
    'TICKET_CREATED',
    'NEXUS Ticket Automator',
    `Auto-created IT ticket ${initialTicket.id} (NEW) for ${incident.id}.`,
    incident.id,
    { ticketId: initialTicket.id, priority: initialTicket.priority }
  );

  return jsonResponse({ incident, log: attachedLog, ticket: initialTicket }, 201);
}

export async function handleGetIncident(storage: StorageAdapter, id: string): Promise<Response> {
  const bundle = await storage.getIncidentBundle(id);
  if (!bundle) return errorResponse(`Incident ${id} not found.`, 404, 'NOT_FOUND');
  return jsonResponse({
    ...bundle,
    investigations: (bundle.investigations || []).map((inv) =>
      ensureCompleteInvestigationRecord(inv, bundle.incident)
    ),
  });
}

export async function handleUpdateIncident(storage: StorageAdapter, id: string, request: Request): Promise<Response> {
  const existing = await storage.getIncident(id);
  if (!existing) return errorResponse(`Incident ${id} not found.`, 404, 'NOT_FOUND');

  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const patch: Partial<Incident> = {};
  if (body.title !== undefined) {
    const title = cleanString(body.title, 180);
    if (title.length < 3) return errorResponse('Title must be at least 3 characters.', 400);
    patch.title = title;
  }
  if (body.description !== undefined) {
    const description = cleanString(body.description, 2000);
    if (description.length < 5) return errorResponse('Description must be at least 5 characters.', 400);
    patch.description = description;
  }
  if (body.category !== undefined) {
    const cat = String(body.category).toUpperCase() as Incident['category'];
    if (!INCIDENT_CATEGORIES.includes(cat)) return errorResponse('Invalid incident category.', 400);
    patch.category = cat;
  }
  if (body.severity !== undefined) {
    const sev = String(body.severity).toUpperCase() as Incident['severity'];
    if (!INCIDENT_SEVERITIES.includes(sev)) return errorResponse('Invalid incident severity.', 400);
    patch.severity = sev;
  }
  if (body.status !== undefined) {
    const st = String(body.status).toUpperCase() as Incident['status'];
    if (!INCIDENT_STATUSES.includes(st)) return errorResponse('Invalid incident status.', 400);
    patch.status = st;
    if (st !== 'OPEN' && !existing.acknowledgedAt) {
      patch.acknowledgedAt = new Date().toISOString();
    }
    if ((st === 'RESOLVED' || st === 'CLOSED') && !existing.resolvedAt) {
      patch.resolvedAt = new Date().toISOString();
    }
  }
  if (body.affectedApplication !== undefined) patch.affectedApplication = cleanString(body.affectedApplication, 120);
  if (body.affectedService !== undefined) patch.affectedService = cleanString(body.affectedService, 120);
  if (body.environment !== undefined) patch.environment = cleanString(body.environment, 60);

  const updated = await storage.updateIncident(id, patch);
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;

  await appendAudit(
    storage,
    patch.status && patch.status !== existing.status ? 'INCIDENT_STATUS_CHANGED' : 'INCIDENT_UPDATED',
    actor,
    patch.status && patch.status !== existing.status
      ? `Incident ${id} status changed from ${existing.status} to ${patch.status}.`
      : `Incident ${id} metadata updated.`,
    id,
    { updatedFields: Object.keys(patch) }
  );

  return jsonResponse({ incident: updated });
}

export async function handleDeleteIncident(storage: StorageAdapter, id: string, request: Request): Promise<Response> {
  if (!isValidIncidentId(id)) {
    return errorResponse('Invalid incident ID.', 400, 'INVALID_INCIDENT_ID');
  }
  const existing = await storage.getIncident(id);
  if (!existing) return errorResponse(`Incident ${id} not found.`, 404, 'NOT_FOUND');

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;
  const deleted = await storage.deleteIncident(id);
  if (!deleted) return errorResponse(`Incident ${id} not found.`, 404, 'NOT_FOUND');

  await appendAudit(
    storage,
    'INCIDENT_DELETED',
    actor,
    `Deleted incident ${id} (${existing.title}) and associated telemetry records.`,
    id,
    { affectedService: existing.affectedService, severity: existing.severity }
  );

  return jsonResponse({ ok: true, deletedId: id });
}

export async function handleAddNote(storage: StorageAdapter, id: string, request: Request): Promise<Response> {
  const existing = await storage.getIncident(id);
  if (!existing) return errorResponse(`Incident ${id} not found.`, 404, 'NOT_FOUND');

  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const content = cleanString(body.content, 1500);
  if (content.length < 2) return errorResponse('Note content cannot be empty.', 400);
  const author = cleanString(body.author, 100) || DEFAULT_DEMO_OPERATOR;

  const note = {
    id: newId('NOTE'),
    incidentId: id,
    author,
    content,
    createdAt: new Date().toISOString(),
  };

  await storage.addNote(note);
  await appendAudit(storage, 'NOTE_ADDED', author, `Added investigation note to ${id}.`, id, { noteId: note.id });
  return jsonResponse({ note }, 201);
}

export async function handleSubmitLogs(storage: StorageAdapter, id: string, request: Request): Promise<Response> {
  const existing = await storage.getIncident(id);
  if (!existing) return errorResponse(`Incident ${id} not found.`, 404, 'NOT_FOUND');

  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const rawContent = typeof body.rawContent === 'string' ? body.rawContent.slice(0, 100_000) : '';
  if (rawContent.trim().length === 0) {
    return errorResponse('Diagnostic log content cannot be empty.', 400);
  }
  const sourceName = cleanString(body.sourceName, 120) || 'manual-log-upload.log';
  const submittedBy = cleanString(body.submittedBy, 100) || DEFAULT_DEMO_OPERATOR;

  const analyzed = analyzeDiagnosticLogs(rawContent);
  const record: DiagnosticLogRecord = {
    id: newId('LOG'),
    incidentId: id,
    sourceName,
    rawContent,
    parsedEntries: analyzed.parsedEntries,
    analysisSummary: analyzed.analysisSummary,
    entryCount: analyzed.parsedEntries.length,
    errorCount: analyzed.analysisSummary.errorCount + analyzed.analysisSummary.criticalCount,
    warningCount: analyzed.analysisSummary.warningCount,
    submittedBy,
    createdAt: new Date().toISOString(),
  };

  await storage.addLog(record);
  await appendAudit(
    storage,
    'LOGS_SUBMITTED',
    submittedBy,
    `Submitted ${record.entryCount} diagnostic log line(s) (${sourceName}) for ${id}.`,
    id,
    {
      logId: record.id,
      errorCount: record.errorCount,
      warningCount: record.warningCount,
      promptInjectionDetected: record.analysisSummary.promptInjectionDetected,
    }
  );

  return jsonResponse({ log: record }, 201);
}

export async function handleInvestigate(
  storage: StorageAdapter,
  env: WorkerEnv,
  id: string,
  request: Request
): Promise<Response> {
  const normalizedId = cleanString(id, 64);
  if (!isValidIncidentId(normalizedId)) {
    return errorResponse('Invalid incident ID.', 400, 'INVALID_INCIDENT_ID');
  }

  const incident = await storage.getIncident(normalizedId);
  if (!incident) return errorResponse(`Incident ${normalizedId} not found.`, 404, 'NOT_FOUND');

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;
  const useDemoFallback = Boolean(body.useDemoFallback);

  await appendAudit(
    storage,
    'INVESTIGATION_STARTED',
    actor,
    `${useDemoFallback ? 'Demo Analyzer' : 'Gemini AI'} investigation initiated for ${normalizedId}.`,
    normalizedId,
    { requestedEngine: useDemoFallback ? 'DEMO_DETERMINISTIC' : 'GEMINI' }
  );

  const [logs, prevInvestigations] = await Promise.all([
    storage.listLogs(normalizedId),
    storage.listInvestigations(normalizedId),
  ]);

  try {
    const result = await runGeminiInvestigation({
      incident,
      logs,
      previousInvestigation: prevInvestigations[0] ?? null,
      apiKey: env.GEMINI_API_KEY,
      modelName: env.GEMINI_MODEL || 'gemini-4-hydrogen',
      explicitDemoFallback: useDemoFallback,
    });

    if (!result?.record || !result.record.report || typeof result.record.report.primaryRootCause !== 'string') {
      throw new GeminiInvestigationError(
        'GEMINI_INVALID_RESPONSE',
        502,
        false,
        'Investigation returned an incomplete report object.'
      );
    }

    if (incident.status === 'OPEN') {
      await storage.updateIncident(normalizedId, {
        status: 'INVESTIGATING',
        acknowledgedAt: incident.acknowledgedAt || new Date().toISOString(),
      });
    }

    await storage.addInvestigation(result.record);
    await appendAudit(
      storage,
      'INVESTIGATION_COMPLETED',
      result.record.provider === 'GEMINI' ? 'NEXUS AI (Gemini)' : 'NEXUS AI (Demo Analyzer)',
      `Investigation ${result.record.id} completed (${result.record.status}) for ${normalizedId}.`,
      normalizedId,
      {
        investigationId: result.record.id,
        provider: result.record.provider,
        modelName: result.record.modelName,
        evidenceSufficiency: result.record.report.evidenceSufficiency,
      }
    );
    const clampedRootCause = cleanString(result.record.report.primaryRootCause, 2000);
    await appendAudit(
      storage,
      'ROOT_CAUSE_GENERATED',
      result.record.provider === 'GEMINI' ? 'NEXUS AI (Gemini)' : 'NEXUS AI (Demo Analyzer)',
      cleanString(`Root cause assessment: ${clampedRootCause}`, 2000),
      normalizedId,
      {
        investigationId: result.record.id,
        hypothesesCount: Array.isArray(result.record.report.hypotheses) ? result.record.report.hypotheses.length : 0,
      }
    );

    const updatedIncident = (await storage.getIncident(normalizedId)) || incident;
    await ensureTicketSynced(storage, updatedIncident, {
      actor: result.record.provider === 'GEMINI' ? 'NEXUS AI (Gemini)' : 'NEXUS AI (Demo Analyzer)',
      action: 'INVESTIGATION_COMPLETED',
      nextStatus:
        updatedIncident.status === 'RESOLVED' || updatedIncident.status === 'CLOSED'
          ? 'RESOLVED'
          : 'INVESTIGATING',
      note: cleanString(`Root cause identified: ${clampedRootCause}`, 2000),
      patch: {
        aiDiagnosis: clampedRootCause,
      },
    });

    return apiSuccessResponse({
      investigation: result.record,
      report: result.record.report,
      engine: (result.record.provider === 'GEMINI' ? 'Gemini' : 'Demo Analyzer') as 'Gemini' | 'Demo Analyzer',
      geminiConfigured: result.geminiConfigured,
      warning: result.warning || null,
    });
  } catch (err) {
    const formatted =
      err instanceof GeminiInvestigationError
        ? err
        : new GeminiInvestigationError(
            'GEMINI_UPSTREAM_ERROR',
            502,
            false,
            err instanceof Error ? err.message : 'Investigation execution error.'
          );

    await storage.addSystemEvent({
      id: newId('SYS'),
      component: 'Gemini Investigation Engine',
      severity: 'ERROR',
      message: cleanString(`Investigation failed for ${normalizedId} (${formatted.code}): ${formatted.message}`, 2000),
      details: { incidentId: normalizedId, code: formatted.code, statusCode: formatted.statusCode },
      createdAt: new Date().toISOString(),
    });
    await appendAudit(
      storage,
      'INVESTIGATION_FAILED',
      actor,
      cleanString(`Gemini investigation failed for ${normalizedId}: ${formatted.message}`, 2000),
      normalizedId,
      { code: formatted.code, statusCode: formatted.statusCode }
    );
    return errorResponse(formatted.message, formatted.statusCode, formatted.code);
  }
}

function buildRootCauseCorrelation(incident: Incident, allIncidents: Incident[]): RootCauseCorrelation {
  const combinedTopology = [...QBITE_TOPOLOGY, ...NEXUS_MART_TOPOLOGY];
  const connectedServicesSet = new Set<string>();
  const cascadingRisks: CascadingFailureLink[] = [];

  for (const edge of combinedTopology) {
    if (edge.from === incident.affectedService && edge.to !== 'student' && edge.to !== 'customer') {
      connectedServicesSet.add(edge.to);
      cascadingRisks.push({
        fromService: edge.from,
        toService: edge.to,
        protocol: edge.protocol,
        riskLevel: incident.severity === 'CRITICAL' ? 'HIGH' : 'MEDIUM',
        impactedWorkflows: [edge.label],
        detail: `Downstream dependency ${edge.to} may experience degraded calls or queue stalls via ${edge.protocol}.`,
      });
    }
    if (edge.to === incident.affectedService && edge.from !== 'student' && edge.from !== 'customer') {
      connectedServicesSet.add(edge.from);
      cascadingRisks.push({
        fromService: edge.from,
        toService: edge.to,
        protocol: edge.protocol,
        riskLevel: incident.severity === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
        impactedWorkflows: [edge.label],
        detail: `Upstream caller ${edge.from} relies on ${edge.to} (${edge.label}) and may surface failures to end users.`,
      });
    }
  }

  const connectedServices = Array.from(connectedServicesSet);
  const relatedIncidents: RelatedIncidentMatch[] = allIncidents
    .filter((other) => other.id !== incident.id)
    .map((other): RelatedIncidentMatch | null => {
      if (other.affectedService === incident.affectedService) {
        return {
          incidentId: other.id,
          title: other.title,
          affectedService: other.affectedService,
          severity: other.severity,
          status: other.status,
          relationshipType: 'SAME_SERVICE',
          correlationNote: `Historical/sibling incident on ${other.affectedService}. Verify whether underlying condition recurred.`,
        };
      }
      if (connectedServicesSet.has(other.affectedService)) {
        return {
          incidentId: other.id,
          title: other.title,
          affectedService: other.affectedService,
          severity: other.severity,
          status: other.status,
          relationshipType: 'CONNECTED_DEPENDENCY',
          correlationNote: `Connected via topology dependency with ${incident.affectedService}; inspect separately before assuming shared root cause.`,
        };
      }
      if (other.category === incident.category) {
        return {
          incidentId: other.id,
          title: other.title,
          affectedService: other.affectedService,
          severity: other.severity,
          status: other.status,
          relationshipType: 'SIMILAR_ROOT_CAUSE',
          correlationNote: `Shares ${incident.category} failure pattern category; historical recovery steps may offer diagnostic guidance.`,
        };
      }
      return null;
    })
    .filter((x): x is RelatedIncidentMatch => x !== null)
    .slice(0, 5);

  return {
    incidentId: incident.id,
    primaryService: incident.affectedService,
    connectedServices,
    relatedIncidents,
    cascadingRisks,
    cautionNote:
      'Connected services are surfaced for topology awareness only. Do not assume an identical root cause across connected incidents without direct log correlation.',
  };
}

export async function handleGetAnalysis(storage: StorageAdapter, id: string): Promise<Response> {
  const normalizedId = cleanString(id, 64);
  if (!isValidIncidentId(normalizedId)) {
    return errorResponse('Invalid incident ID.', 400, 'INVALID_INCIDENT_ID');
  }

  const incident = await storage.getIncident(normalizedId);
  if (!incident) return errorResponse(`Incident ${normalizedId} not found.`, 404, 'NOT_FOUND');

  const [rawInvestigations, logs, allIncidents, recoveryPlans, approvals, executions, ticket, triageResults] =
    await Promise.all([
      storage.listInvestigations(normalizedId),
      storage.listLogs(normalizedId),
      storage.listIncidents(),
      storage.listRecoveryPlans(normalizedId),
      storage.listApprovals(normalizedId),
      storage.listExecutions(normalizedId),
      storage.getTicketByIncident(normalizedId),
      storage.listTriageResults(normalizedId),
    ]);

  const investigations = rawInvestigations
    .filter((inv) => inv && typeof inv === 'object')
    .map((inv) => ensureCompleteInvestigationRecord(inv, incident));

  const latestInvestigation = investigations[0] ?? null;
  const correlation = buildRootCauseCorrelation(incident, allIncidents);
  const latestTriage = triageResults[0] ?? null;
  const latestApproval = approvals[0] ?? null;
  const latestExecution = executions[0] ?? null;

  const timeline: IncidentTimelineEvent[] = [
    {
      id: `TL-INC-${incident.id}`,
      timestamp: incident.createdAt,
      stage: 'DETECT',
      actor: incident.reporter,
      title: `Incident detected on ${incident.affectedService}`,
      detail: `${incident.severity} ${incident.category}: ${incident.title}`,
      category: 'INCIDENT',
    },
  ];

  for (const log of logs) {
    timeline.push({
      id: `TL-LOG-${log.id}`,
      timestamp: log.createdAt,
      stage: 'DETECT',
      actor: log.submittedBy,
      title: `Diagnostic logs ingested (${log.sourceName})`,
      detail: `${log.entryCount} lines analyzed (${log.errorCount} error(s), ${log.warningCount} warning(s))`,
      category: 'LOG',
    });
  }

  for (const tri of triageResults) {
    timeline.push({
      id: `TL-TRI-${tri.id}`,
      timestamp: tri.createdAt,
      stage: 'TRIAGE',
      actor: tri.provider === 'GEMINI' ? 'GEMINI TRIAGE' : 'NEXUS AI TRIAGE',
      title: `AI Triage classified ${tri.severity} (${tri.priority})`,
      detail: `${tri.detectedIssue} | Confidence ${tri.confidenceScore}% | Escalation: ${tri.escalationLevel || 'L2_SRE_ONCALL'}`,
      category: 'TRIAGE',
    });
  }

  for (const inv of investigations) {
    timeline.push({
      id: `TL-INV-${inv.id}`,
      timestamp: inv.createdAt,
      stage: 'INVESTIGATE',
      actor: inv.engineName,
      title: `Root-Cause Investigation (${inv.evidenceCompleteness})`,
      detail: `${inv.report.primaryRootCause} (${inv.report.confidenceEstimate})`,
      category: 'INVESTIGATION',
    });
  }

  for (const plan of recoveryPlans) {
    timeline.push({
      id: `TL-PLAN-${plan.id}`,
      timestamp: plan.createdAt,
      stage: 'PLAN',
      actor: 'RECOVERY PLANNER',
      title: `Recovery plan prepared: ${plan.actionName}`,
      detail: `${plan.runbookId ? `Runbook ${plan.runbookId} • ` : ''}Risk: ${plan.riskLevel} • Status: ${plan.status}`,
      category: 'RECOVERY',
    });
  }

  for (const apr of approvals) {
    timeline.push({
      id: `TL-APR-REQ-${apr.id}`,
      timestamp: apr.requestedAt,
      stage: 'APPROVAL',
      actor: apr.requestedBy,
      title: `Approval requested for ${apr.requestedAction}`,
      detail: `Gate status: ${apr.status} (${apr.riskLevel} risk)`,
      category: 'APPROVAL',
    });
    if (apr.decidedAt) {
      timeline.push({
        id: `TL-APR-DEC-${apr.id}`,
        timestamp: apr.decidedAt,
        stage: 'APPROVAL',
        actor: apr.decidedBy || 'Human Reviewer',
        title: `Approval decision: ${apr.status}`,
        detail: apr.decisionNote || `Approval ${apr.id} marked ${apr.status}`,
        category: 'APPROVAL',
      });
    }
  }

  for (const exe of executions) {
    timeline.push({
      id: `TL-EXE-${exe.id}`,
      timestamp: exe.startedAt,
      stage: 'EXECUTE',
      actor: 'NEXUS EXECUTION ENGINE',
      title: `Simulated recovery ${exe.status}: ${exe.actionType}`,
      detail: `${exe.stepResults?.length || exe.executionLogs.length} steps executed in simulation sandbox`,
      category: 'RECOVERY',
    });
    timeline.push({
      id: `TL-VER-${exe.id}`,
      timestamp: exe.verification.verifiedAt || exe.completedAt,
      stage: 'VERIFY',
      actor: 'NEXUS VERIFICATION ENGINE',
      title: `Independent verification ${exe.verification.passed ? 'PASSED' : 'FAILED'}`,
      detail: `${exe.verification.beforeState} -> ${exe.verification.afterState} | ${exe.verification.summary}`,
      category: 'VERIFICATION',
    });
  }

  if (ticket) {
    for (const act of ticket.activityHistory.slice(0, 6)) {
      timeline.push({
        id: `TL-TKT-${act.id}`,
        timestamp: act.timestamp,
        stage: act.toStatus === 'RESOLVED' ? 'REPORT' : 'TICKET',
        actor: act.actor,
        title: `Ticket ${ticket.id}: ${act.action}`,
        detail: act.note,
        category: 'TICKET',
      });
    }
  }

  timeline.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  const symptomCauseLinks: SymptomCauseLink[] = latestInvestigation?.report
    ? latestInvestigation.report.symptomCauseLinks && latestInvestigation.report.symptomCauseLinks.length > 0
      ? latestInvestigation.report.symptomCauseLinks
      : buildSymptomCauseLinksFromReport(latestInvestigation.report, incident, logs)
    : logs.slice(0, 2).map((l) => ({
        symptom: `${l.errorCount} error(s), ${l.warningCount} warning(s) in ${l.sourceName}`,
        source: l.sourceName,
        linkedCause: `Pending formal Root-Cause Investigation for ${incident.affectedService}`,
        classification: 'CONFIRMED_EVIDENCE',
        confidence: 'MEDIUM',
      }));

  const completedStages: string[] = ['DETECT'];
  if (latestTriage) completedStages.push('TRIAGE');
  if (latestInvestigation) completedStages.push('INVESTIGATE');
  if (recoveryPlans.length > 0) completedStages.push('PLAN');
  if (approvals.some((a) => a.status === 'APPROVED')) completedStages.push('APPROVAL');
  if (executions.length > 0) completedStages.push('EXECUTE');
  if (executions.some((e) => e.verification.passed)) completedStages.push('VERIFY');
  if (ticket?.status === 'RESOLVED' || incident.status === 'RESOLVED') completedStages.push('REPORT');

  const currentStage: IncidentLifecycleSummary['currentStage'] = completedStages.includes('REPORT')
    ? 'REPORT'
    : completedStages.includes('VERIFY')
      ? 'VERIFY'
      : completedStages.includes('EXECUTE')
        ? 'EXECUTE'
        : completedStages.includes('APPROVAL')
          ? 'APPROVAL'
          : completedStages.includes('PLAN')
            ? 'PLAN'
            : completedStages.includes('INVESTIGATE')
              ? 'INVESTIGATE'
              : completedStages.includes('TRIAGE')
                ? 'TRIAGE'
                : 'DETECT';

  const lifecycleSummary: IncidentLifecycleSummary = {
    currentStage,
    completedStages,
    latestExecution,
    latestApproval,
    linkedTicket: ticket,
    latestTriage,
  };

  return apiSuccessResponse({
    incident,
    latestInvestigation,
    report: latestInvestigation?.report ?? null,
    engine: latestInvestigation
      ? ((latestInvestigation.provider === 'GEMINI' ? 'Gemini' : 'Demo Analyzer') as 'Gemini' | 'Demo Analyzer')
      : null,
    investigations,
    logsCount: logs.length,
    correlation,
    timeline,
    symptomCauseLinks,
    lifecycleSummary,
  });
}

export async function handleCopilotQuestion(
  storage: StorageAdapter,
  env: WorkerEnv,
  id: string,
  request: Request
): Promise<Response> {
  const normalizedId = cleanString(id, 64);
  if (!isValidIncidentId(normalizedId)) {
    return errorResponse('Invalid incident ID.', 400, 'INVALID_INCIDENT_ID');
  }

  const incident = await storage.getIncident(normalizedId);
  if (!incident) return errorResponse(`Incident ${normalizedId} not found.`, 404, 'NOT_FOUND');

  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const question = cleanString(body.question, 800);
  if (question.length < 3) {
    return errorResponse('Please enter a specific question (at least 3 characters).', 400);
  }
  const useRuleFallback = Boolean(body.useRuleFallback);

  const [
    logs,
    investigations,
    runbooks,
    ticket,
    allIncidents,
    allLogs,
    executions,
    auditLogs,
    environmentMode,
    integrationMode,
  ] = await Promise.all([
    storage.listLogs(normalizedId),
    storage.listInvestigations(normalizedId),
    storage.listRunbooks(),
    storage.getTicketByIncident(normalizedId),
    storage.listIncidents(),
    storage.listLogs(),
    storage.listExecutions(),
    storage.listAuditLogs(),
    storage.getEnvironmentMode(),
    storage.getIntegrationMode(),
  ]);
  const latestInvestigation = investigations[0] ?? null;
  const enterprise = computeEnterpriseSnapshot({
    incidents: allIncidents,
    logs: allLogs,
    executions,
    auditLogs,
    environmentMode,
    integrationMode,
  });
  const recommendation = recommendRunbooksForIncident({
    incident,
    logs,
    investigation: latestInvestigation,
    runbooks,
  });

  try {
    const response = await runCopilotQuestion({
      incident,
      logs,
      investigation: latestInvestigation,
      services: enterprise.services,
      runbooks,
      recommendation,
      ticket,
      question,
      apiKey: env.GEMINI_API_KEY,
      modelName: env.GEMINI_MODEL || 'gemini-4-hydrogen',
      useRuleFallback,
    });
    return apiSuccessResponse({ response });
  } catch (err) {
    const formatted =
      err instanceof GeminiInvestigationError
        ? err
        : new GeminiInvestigationError(
            'GEMINI_UPSTREAM_ERROR',
            502,
            false,
            err instanceof Error ? err.message : 'Copilot request failed.'
          );
    return errorResponse(formatted.message, formatted.statusCode, formatted.code);
  }
}

export async function handleGetRecoveryCenter(storage: StorageAdapter): Promise<Response> {
  const [plans, approvals, executions, incidents, investigations] = await Promise.all([
    storage.listRecoveryPlans(),
    storage.listApprovals(),
    storage.listExecutions(),
    storage.listIncidents(),
    storage.listInvestigations(),
  ]);

  const rankedOptionsByIncident: Record<string, RankedRecoveryOption[]> = {};
  for (const inc of incidents) {
    const latestInv = investigations.find((inv) => inv.incidentId === inc.id) || null;
    rankedOptionsByIncident[inc.id] = getRankedRecoveryOptions(inc, latestInv);
  }

  return jsonResponse({ plans, approvals, executions, incidents, rankedOptionsByIncident });
}

export async function handleCreateRecoveryPlan(storage: StorageAdapter, id: string, request: Request): Promise<Response> {
  const incident = await storage.getIncident(id);
  if (!incident) return errorResponse(`Incident ${id} not found.`, 404, 'NOT_FOUND');

  const body = (await parseJsonBody(request)) || {};
  const preferred = body.actionType ? (String(body.actionType).toUpperCase() as RecoveryActionType) : undefined;
  const runbookId = body.runbookId ? cleanString(body.runbookId, 64) : undefined;

  if (preferred && !RECOVERY_ACTION_TYPES.includes(preferred)) {
    return errorResponse(`Unsupported actionType. Allowed: ${RECOVERY_ACTION_TYPES.join(', ')}`, 400);
  }
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;

  const [investigations, runbook] = await Promise.all([
    storage.listInvestigations(id),
    runbookId ? storage.getRunbook(runbookId) : Promise.resolve(null),
  ]);
  if (runbookId && !runbook) {
    return errorResponse(`Runbook ${runbookId} does not exist in Runbook Library.`, 404, 'RUNBOOK_NOT_FOUND');
  }
  const latestInvestigation = investigations[0] ?? null;

  const plan = await generateRecoveryPlan({
    incident,
    investigation: latestInvestigation,
    preferredActionType: preferred,
    runbook,
  });
  await storage.addRecoveryPlan(plan);

  const approval: ApprovalRecord = {
    id: newId('APR'),
    incidentId: id,
    recoveryPlanId: plan.id,
    requestedAction: plan.actionName,
    riskLevel: plan.riskLevel,
    planHashAtRequest: plan.planHash,
    status: 'PENDING',
    requestedBy: 'NEXUS RECOVERY ORCHESTRATOR',
    requestedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    decidedBy: null,
    decisionNote: null,
    decidedAt: null,
  };
  await storage.addApproval(approval);

  if (incident.status !== 'RESOLVED' && incident.status !== 'CLOSED') {
    await storage.updateIncident(id, { status: 'AWAITING_APPROVAL' });
  }

  await ensureTicketSynced(storage, incident, {
    actor,
    action: 'RECOVERY_PLAN_QUEUED',
    nextStatus: 'AWAITING_APPROVAL',
    note: `Queued ${runbook ? `${runbook.id} (${runbook.name})` : plan.actionName} awaiting operator approval ${approval.id}.`,
    patch: {
      selectedRunbookId: runbook?.id ?? plan.runbookId ?? null,
      selectedRunbookName: cleanString(runbook?.name ?? plan.runbookName ?? plan.actionName, 180) || null,
      approvalStatus: 'PENDING',
      executionStatus: 'NOT_STARTED',
    },
  });

  await appendAudit(
    storage,
    'RECOVERY_PLAN_CREATED',
    actor,
    `Generated recovery plan ${plan.id} (${plan.actionName}) for ${id}.`,
    id,
    { recoveryPlanId: plan.id, runbookId: plan.runbookId || null, actionType: plan.actionType, riskLevel: plan.riskLevel }
  );
  await appendAudit(
    storage,
    'APPROVAL_REQUESTED',
    'NEXUS RECOVERY ORCHESTRATOR',
    `Requested human approval ${approval.id} for plan ${plan.id}.`,
    id,
    { approvalId: approval.id, recoveryPlanId: plan.id }
  );

  return jsonResponse({ recoveryPlan: plan, approval }, 201);
}

export async function handleApproveOrReject(
  storage: StorageAdapter,
  approvalId: string,
  decision: 'APPROVED' | 'REJECTED',
  request: Request
): Promise<Response> {
  const approval = await storage.getApproval(approvalId);
  if (!approval) return errorResponse(`Approval ${approvalId} not found.`, 404, 'NOT_FOUND');

  if (approval.status !== 'PENDING') {
    return errorResponse(`Approval ${approvalId} is already ${approval.status} and cannot be modified.`, 409, 'INVALID_STATE');
  }

  if (new Date(approval.expiresAt).getTime() <= Date.now()) {
    await storage.updateApproval(approvalId, { status: 'EXPIRED' });
    return errorResponse(`Approval ${approvalId} has expired.`, 409, 'EXPIRED');
  }

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;
  const note =
    cleanString(body.decisionNote, 500) ||
    (decision === 'APPROVED' ? 'Approved for simulated execution.' : 'Rejected by operator.');
  const now = new Date().toISOString();

  await storage.updateApproval(approvalId, {
    status: decision,
    decidedBy: actor,
    decisionNote: note,
    decidedAt: now,
  });

  await storage.updateRecoveryPlan(approval.recoveryPlanId, {
    status: decision === 'APPROVED' ? 'APPROVED' : 'REJECTED',
  });

  if (decision === 'REJECTED') {
    await storage.updateIncident(approval.incidentId, { status: 'INVESTIGATING' });
  }

  const linkedIncident = await storage.getIncident(approval.incidentId);
  if (linkedIncident) {
    await ensureTicketSynced(storage, linkedIncident, {
      actor,
      action: decision === 'APPROVED' ? 'APPROVAL_GRANTED' : 'APPROVAL_REJECTED',
      nextStatus: decision === 'APPROVED' ? 'AWAITING_APPROVAL' : 'REJECTED',
      note: `${decision === 'APPROVED' ? 'Approved' : 'Rejected'} ${approval.requestedAction} (${note}).`,
      patch: {
        approvalStatus: decision,
      },
    });
  }

  await appendAudit(
    storage,
    decision === 'APPROVED' ? 'APPROVAL_GRANTED' : 'APPROVAL_REJECTED',
    actor,
    `${decision === 'APPROVED' ? 'Approved' : 'Rejected'} ${approvalId} (${approval.requestedAction}).`,
    approval.incidentId,
    { approvalId, recoveryPlanId: approval.recoveryPlanId, decisionNote: note, result: decision }
  );

  const updated = await storage.getApproval(approvalId);
  return jsonResponse({ approval: updated });
}

export async function handleRequestMoreEvidence(
  storage: StorageAdapter,
  approvalId: string,
  request: Request
): Promise<Response> {
  const approval = await storage.getApproval(approvalId);
  if (!approval) return errorResponse(`Approval ${approvalId} not found.`, 404, 'NOT_FOUND');

  if (approval.status !== 'PENDING') {
    return errorResponse(`Approval ${approvalId} is already ${approval.status} and cannot be modified.`, 409, 'INVALID_STATE');
  }

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;
  const note =
    cleanString(body.decisionNote, 500) ||
    'Operator requested additional diagnostic telemetry or log evidence prior to approving remediation.';
  const now = new Date().toISOString();

  await storage.updateApproval(approvalId, {
    status: 'MORE_EVIDENCE_REQUESTED',
    decidedBy: actor,
    decisionNote: note,
    decidedAt: now,
  });

  await storage.updateRecoveryPlan(approval.recoveryPlanId, {
    status: 'DRAFT',
  });

  await storage.updateIncident(approval.incidentId, { status: 'INVESTIGATING' });

  const linkedIncident = await storage.getIncident(approval.incidentId);
  if (linkedIncident) {
    await ensureTicketSynced(storage, linkedIncident, {
      actor,
      action: 'MORE_EVIDENCE_REQUESTED',
      nextStatus: 'INVESTIGATING',
      note,
      patch: {
        approvalStatus: 'MORE_EVIDENCE_REQUESTED',
      },
    });
  }

  await appendAudit(
    storage,
    'MORE_EVIDENCE_REQUESTED',
    actor,
    `Requested additional diagnostic evidence before authorizing ${approvalId} (${approval.requestedAction}).`,
    approval.incidentId,
    { approvalId, recoveryPlanId: approval.recoveryPlanId, decisionNote: note, result: 'MORE_EVIDENCE_REQUESTED' }
  );

  const updated = await storage.getApproval(approvalId);
  return jsonResponse({ approval: updated });
}

export async function handleExecuteRecovery(storage: StorageAdapter, id: string, request: Request): Promise<Response> {
  const incident = await storage.getIncident(id);
  if (!incident) return errorResponse(`Incident ${id} not found.`, 404, 'NOT_FOUND');

  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const recoveryPlanId = cleanString(body.recoveryPlanId, 80);
  const approvalId = cleanString(body.approvalId, 80);
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;
  const simulateVerificationFailure = Boolean(body.simulateVerificationFailure);

  if (!recoveryPlanId) {
    return errorResponse('recoveryPlanId is required.', 400);
  }

  const [plan, approval, existingExecutions, logs] = await Promise.all([
    storage.getRecoveryPlan(recoveryPlanId),
    approvalId ? storage.getApproval(approvalId) : Promise.resolve(null),
    storage.listExecutions(id),
    storage.listLogs(id),
  ]);

  const authCheck = await validateExecutionAuthorization({
    incidentId: id,
    plan,
    approval,
    existingExecutionsForPlan: existingExecutions,
  });

  if (!authCheck.authorized) {
    await appendAudit(
      storage,
      'EXECUTION_BLOCKED',
      actor,
      `Blocked simulated execution for ${id}: ${authCheck.reason}`,
      id,
      { recoveryPlanId, approvalId: approvalId || null, result: 'BLOCKED' }
    );
    return errorResponse(authCheck.reason, authCheck.statusCode, 'EXECUTION_BLOCKED');
  }

  await storage.updateIncident(id, { status: 'RESOLVING' });

  const { execution, nextIncidentStatus } = executeSimulatedRecoveryAndVerify({
    incident,
    plan: plan!,
    approval: approval!,
    hasDiagnosticLogs: logs.length > 0,
    simulateVerificationFailure,
  });

  await storage.addExecution(execution);
  await storage.updateRecoveryPlan(plan!.id, { status: 'EXECUTED' });
  await storage.updateIncident(id, {
    status: nextIncidentStatus,
    resolvedAt: nextIncidentStatus === 'RESOLVED' ? execution.verification.verifiedAt : null,
  });

  await appendAudit(
    storage,
    'RECOVERY_SIMULATION_EXECUTED',
    actor,
    `Executed simulated recovery ${execution.id} (${plan!.actionName}) for ${id}: ${execution.status}.`,
    id,
    { executionId: execution.id, recoveryPlanId: plan!.id, approvalId: approval!.id, simulated: true, result: execution.status }
  );

  await appendAudit(
    storage,
    'VERIFICATION_COMPLETED',
    'NEXUS VERIFICATION ENGINE',
    execution.verification.summary,
    id,
    {
      executionId: execution.id,
      passed: execution.verification.passed,
      outcome: execution.verification.outcome || (execution.verification.passed ? 'VERIFIED' : 'FAILED'),
      beforeHttpCode: execution.verification.beforeHttpCode,
      afterHttpCode: execution.verification.afterHttpCode,
      nextIncidentStatus,
      result: execution.verification.outcome || (execution.verification.passed ? 'VERIFIED' : 'FAILED'),
    }
  );

  const existingTicket = await storage.getTicketByIncident(id);
  const existingInv = (await storage.listInvestigations(id))[0];
  const verifiedPass = execution.verification.passed === true;
  const resolutionNotes = verifiedPass
    ? generateResolutionNotes({
        incident,
        aiDiagnosis:
          existingTicket?.aiDiagnosis ||
          existingInv?.report?.primaryRootCause ||
          incident.description,
        runbookName: plan!.runbookName || plan!.actionName,
        execution,
      })
    : null;

  const updatedTicket = await ensureTicketSynced(storage, incident, {
    actor: 'NEXUS VERIFICATION ENGINE',
    action: verifiedPass ? 'TICKET_RESOLVED_VERIFIED' : 'EXECUTION_VERIFICATION_FAILED',
    nextStatus: verifiedPass ? 'RESOLVED' : 'FAILED',
    note: verifiedPass
      ? `Independent verification PASSED. Auto-resolved ticket with verification proof.`
      : `Verification FAILED (${execution.verification.summary}). Ticket kept open in FAILED state — never falsely marked RESOLVED.`,
    patch: {
      selectedRunbookId: plan!.runbookId ?? existingTicket?.selectedRunbookId ?? null,
      selectedRunbookName:
        cleanString(plan!.runbookName ?? existingTicket?.selectedRunbookName ?? plan!.actionName, 180) || null,
      approvalStatus: approval!.status,
      executionStatus: execution.status,
      verificationResult: execution.verification.outcome || (verifiedPass ? 'VERIFIED' : 'FAILED'),
      resolutionNotes,
    },
  });

  await appendAudit(
    storage,
    'TICKET_UPDATED',
    'NEXUS VERIFICATION ENGINE',
    `Auto-updated ticket ${updatedTicket.id} -> ${updatedTicket.status} (${verifiedPass ? 'verification passed' : 'verification failed'}).`,
    id,
    { ticketId: updatedTicket.id, ticketStatus: updatedTicket.status, verifiedPass }
  );

  return jsonResponse({
    execution,
    incidentStatus: nextIncidentStatus,
    ticket: updatedTicket,
  });
}

export async function handleAuditLogs(storage: StorageAdapter, url: URL): Promise<Response> {
  const incidentId = url.searchParams.get('incidentId')?.trim() || undefined;
  const severity = url.searchParams.get('severity')?.trim().toUpperCase();
  const service = url.searchParams.get('service')?.trim().toLowerCase();
  const actionType = url.searchParams.get('actionType')?.trim().toUpperCase();
  const from = url.searchParams.get('from')?.trim();
  const to = url.searchParams.get('to')?.trim();
  const resultFilter = url.searchParams.get('result')?.trim().toUpperCase();

  const [rawLogs, incidents] = await Promise.all([
    storage.listAuditLogs(incidentId),
    storage.listIncidents(),
  ]);
  const incMap = new Map(incidents.map((i) => [i.id, i]));

  const filtered = rawLogs.filter((entry) => {
    const linked = entry.incidentId ? incMap.get(entry.incidentId) : undefined;
    if (severity && severity !== 'ALL' && linked?.severity !== severity) return false;
    if (service && service !== 'all' && linked?.affectedService.toLowerCase() !== service) return false;
    if (actionType && actionType !== 'ALL' && entry.eventType !== actionType) return false;
    if (from && entry.createdAt.slice(0, 10) < from) return false;
    if (to && entry.createdAt.slice(0, 10) > to) return false;
    if (resultFilter && resultFilter !== 'ALL') {
      const metaResult = String(entry.metadata?.result || entry.metadata?.outcome || '').toUpperCase();
      const desc = entry.description.toUpperCase();
      if (resultFilter === 'VERIFIED' && !metaResult.includes('VERIFIED') && !desc.includes('VERIFIED')) return false;
      if (resultFilter === 'FAILED' && !metaResult.includes('FAILED') && !entry.eventType.includes('FAILED') && !desc.includes('FAILED')) {
        return false;
      }
      if (resultFilter === 'BLOCKED' && entry.eventType !== 'EXECUTION_BLOCKED' && !metaResult.includes('BLOCKED')) {
        return false;
      }
      if (resultFilter === 'APPROVED' && entry.eventType !== 'APPROVAL_GRANTED' && metaResult !== 'APPROVED') return false;
      if (resultFilter === 'REJECTED' && entry.eventType !== 'APPROVAL_REJECTED' && metaResult !== 'REJECTED') return false;
    }
    return true;
  });

  return jsonResponse({ auditLogs: filtered });
}

export async function handleAnalytics(storage: StorageAdapter, url: URL): Promise<Response> {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');

  const [allIncidents, approvals, executions, investigations] = await Promise.all([
    storage.listIncidents(),
    storage.listApprovals(),
    storage.listExecutions(),
    storage.listInvestigations(),
  ]);

  const incidents = allIncidents.filter((inc) => {
    const t = inc.createdAt.slice(0, 10);
    if (from && t < from) return false;
    if (to && t > to) return false;
    return true;
  });

  const incidentIds = new Set(incidents.map((i) => i.id));
  const filteredExecutions = executions.filter((e) => incidentIds.has(e.incidentId));
  const filteredApprovals = approvals.filter((a) => incidentIds.has(a.incidentId));
  const filteredInvestigations = investigations.filter((inv) => incidentIds.has(inv.incidentId));

  const acked = incidents.filter((i) => i.acknowledgedAt);
  const mttaMinutes =
    acked.length > 0
      ? Math.round(
          acked.reduce((s, i) => s + Math.max(1, (new Date(i.acknowledgedAt!).getTime() - new Date(i.createdAt).getTime()) / 60000), 0) /
            acked.length
        )
      : 0;

  const resolved = incidents.filter((i) => i.resolvedAt);
  const mttrMinutes =
    resolved.length > 0
      ? Math.round(
          resolved.reduce((s, i) => s + Math.max(1, (new Date(i.resolvedAt!).getTime() - new Date(i.createdAt).getTime()) / 60000), 0) /
            resolved.length
        )
      : 0;

  const decidedApprovals = filteredApprovals.filter((a) => a.decidedAt);
  const approvalTurnaroundMinutes =
    decidedApprovals.length > 0
      ? Math.round(
          decidedApprovals.reduce(
            (s, a) => s + Math.max(1, (new Date(a.decidedAt!).getTime() - new Date(a.requestedAt).getTime()) / 60000),
            0
          ) / decidedApprovals.length
        )
      : 0;

  const successfulRecoveries = filteredExecutions.filter((e) => e.status === 'SUCCESS').length;
  const failedRecoveries = filteredExecutions.filter((e) => e.status !== 'SUCCESS').length;

  const serviceCounts = new Map<string, number>();
  for (const inc of incidents) {
    serviceCounts.set(inc.affectedService, (serviceCounts.get(inc.affectedService) || 0) + 1);
  }
  const recurringServices = Array.from(serviceCounts.entries())
    .map(([service, count]) => ({ service, count }))
    .sort((a, b) => b.count - a.count);

  const severityBreakdown = INCIDENT_SEVERITIES.map((s) => ({
    name: s,
    count: incidents.filter((i) => i.severity === s).length,
  }));

  const categoryBreakdown = INCIDENT_CATEGORIES.map((c) => ({
    name: c,
    count: incidents.filter((i) => i.category === c).length,
  })).filter((item) => item.count > 0);

  const approvalBreakdown = [
    { name: 'APPROVED', count: filteredApprovals.filter((a) => a.status === 'APPROVED').length },
    { name: 'PENDING', count: filteredApprovals.filter((a) => a.status === 'PENDING').length },
    { name: 'MORE_EVIDENCE', count: filteredApprovals.filter((a) => a.status === 'MORE_EVIDENCE_REQUESTED').length },
    { name: 'REJECTED', count: filteredApprovals.filter((a) => a.status === 'REJECTED').length },
  ].filter((x) => x.count > 0);

  const verificationBreakdown = [
    {
      name: 'VERIFIED',
      count: filteredExecutions.filter((e) => e.verification.outcome === 'VERIFIED' || (e.verification.passed && !e.verification.outcome)).length,
    },
    {
      name: 'FAILED',
      count: filteredExecutions.filter((e) => e.verification.outcome === 'FAILED' || (!e.verification.passed && e.verification.outcome !== 'INCONCLUSIVE')).length,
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

  return jsonResponse({
    totals: {
      incidentVolume: incidents.length,
      mttaMinutes,
      mttrMinutes,
      successfulRecoveries,
      failedRecoveries,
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
  });
}

export async function handleAnalyticsCsv(storage: StorageAdapter, url: URL): Promise<Response> {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const allIncidents = await storage.listIncidents();
  const filtered = allIncidents.filter((inc) => {
    const t = inc.createdAt.slice(0, 10);
    if (from && t < from) return false;
    if (to && t > to) return false;
    return true;
  });

  const escapeCsv = (val: string | null) => {
    const s = String(val ?? '').replace(/"/g, '""');
    return `"${s}"`;
  };

  const headers = [
    'ID',
    'Title',
    'Category',
    'Severity',
    'Status',
    'Application',
    'Service',
    'Environment',
    'Reporter',
    'CreatedAt',
    'ResolvedAt',
    'DemoData',
  ];
  const rows = filtered.map((i) =>
    [
      escapeCsv(i.id),
      escapeCsv(i.title),
      escapeCsv(i.category),
      escapeCsv(i.severity),
      escapeCsv(i.status),
      escapeCsv(i.affectedApplication),
      escapeCsv(i.affectedService),
      escapeCsv(i.environment),
      escapeCsv(i.reporter),
      escapeCsv(i.createdAt),
      escapeCsv(i.resolvedAt),
      escapeCsv(i.isDemo ? 'YES' : 'NO'),
    ].join(',')
  );

  const csv = [headers.join(','), ...rows].join('\n');
  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="nexus-mart-demo-incidents-report.csv"',
      'Cache-Control': 'no-store',
    },
  });
}

const VALID_FAULT_TYPES: SimulatedFaultType[] = [
  'SERVICE_OUTAGE',
  'API_FAILURE',
  'DB_CONNECTIVITY',
  'LATENCY_SPIKE',
];

const QBITE_SERVICE_IDS = [
  'student-portal',
  'order-api',
  'kitchen-portal',
  'firebase-database',
  'notification-service',
  'admin-portal',
] as const;

export async function handleSimulateFault(storage: StorageAdapter, request: Request): Promise<Response> {
  const body = (await parseJsonBody(request)) || {};
  const rawFault = cleanString(body.faultType, 40).toUpperCase() as SimulatedFaultType;
  if (rawFault && !VALID_FAULT_TYPES.includes(rawFault)) {
    return errorResponse(
      `Invalid faultType "${rawFault}". Expected one of: ${VALID_FAULT_TYPES.join(', ')}.`,
      400,
      'INVALID_FAULT_TYPE'
    );
  }
  const faultType: SimulatedFaultType = rawFault || 'SERVICE_OUTAGE';
  const rawService = cleanString(body.targetService, 60).toLowerCase();
  const targetService = (QBITE_SERVICE_IDS as readonly string[]).includes(rawService) ? rawService : 'order-api';
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;

  const peerEdge =
    QBITE_TOPOLOGY.find((e) => e.from === targetService && e.to !== 'student') ||
    QBITE_TOPOLOGY.find((e) => e.to === targetService && e.from !== 'student');
  const correlatedService = peerEdge
    ? peerEdge.from === targetService
      ? peerEdge.to
      : peerEdge.from
    : targetService === 'order-api'
      ? 'student-portal'
      : 'order-api';

  const now = new Date().toISOString();
  const incId = await storage.nextIncidentId();

  let title = '';
  let description = '';
  let category: IncidentCategory = 'APPLICATION';
  let severity: IncidentSeverity = 'HIGH';
  let telemetry: SyntheticTelemetrySnapshot = {};
  let primaryLogLines: string[] = [];
  let correlatedLogLines: string[] = [];

  if (faultType === 'DB_CONNECTIVITY') {
    category = 'DATABASE';
    severity = 'CRITICAL';
    title = `Simulated DB Connectivity Exhaustion Impacting ${targetService}`;
    description = `Synthetic DB fault injected on ${targetService}: connection pool exhausted and write-lock timeouts propagated to ${correlatedService}.`;
    telemetry = {
      healthStatus: 'UNHEALTHY',
      httpCode: 503,
      cpuPercent: 82,
      memoryPercent: 74,
      responseTimeMs: 3650,
      errorRatePercent: 44.2,
      requestCount: 1520,
      latencyStatus: 'database lock stall',
      poolState: 'EXHAUSTED (100% leased)',
      note: 'Synthetic fault generator (QBite simulation sandbox)',
    };
    primaryLogLines = [
      `${now} ERROR [${targetService}] database connection pool exhausted (active=50/50, waiting=34)`,
      `${now} CRITICAL [${targetService}] READ/WRITE timeout waiting for firebase-database connection handle`,
      `${now} ERROR [${targetService}] HTTP 503 returned after DB connectivity retry limit exceeded`,
      `${now} WARN [${targetService}] Slow transaction lease held > 3500ms during peak lunch traffic`,
    ];
    correlatedLogLines = [
      `${now} ERROR [${correlatedService}] Upstream call to ${targetService} failed with HTTP 503 (DB timeout)`,
      `${now} WARN [${correlatedService}] Request queue backing up awaiting ${targetService} response`,
    ];
  } else if (faultType === 'API_FAILURE') {
    category = 'APPLICATION';
    severity = 'HIGH';
    title = `Simulated API 5xx Failure Burst on ${targetService}`;
    description = `Synthetic API failure injected on ${targetService}: contract validation & HTTP 502/500 errors propagating to ${correlatedService}.`;
    telemetry = {
      healthStatus: 'UNHEALTHY',
      httpCode: 502,
      cpuPercent: 76,
      memoryPercent: 68,
      responseTimeMs: 2180,
      errorRatePercent: 31.8,
      requestCount: 1890,
      latencyStatus: 'elevated 5xx errors',
      poolState: 'DEGRADED',
      note: 'Synthetic fault generator (QBite simulation sandbox)',
    };
    primaryLogLines = [
      `${now} ERROR [${targetService}] HTTP 502 Bad Gateway on /api/v1/orders handler (schema serialization error)`,
      `${now} ERROR [${targetService}] Endpoint /healthz readiness check failing intermittently (31.8% 5xx rate)`,
      `${now} WARN [${targetService}] Upstream payload validation failed for student checkout session`,
      `${now} ERROR [${targetService}] Worker exception caught in REST controller; request aborted`,
    ];
    correlatedLogLines = [
      `${now} WARN [${correlatedService}] Retry backoff triggered against ${targetService} after HTTP 502`,
      `${now} ERROR [${correlatedService}] Correlated UI checkout timeout for campus order batch`,
    ];
  } else if (faultType === 'LATENCY_SPIKE') {
    category = 'NETWORK';
    severity = 'HIGH';
    title = `Simulated Network & Tail-Latency Spike on ${targetService}`;
    description = `Synthetic tail-latency spike injected on ${targetService}: p95 latency exceeded 3900ms affecting ${correlatedService} responsiveness.`;
    telemetry = {
      healthStatus: 'DEGRADED',
      httpCode: 200,
      cpuPercent: 71,
      memoryPercent: 64,
      responseTimeMs: 3940,
      errorRatePercent: 8.4,
      requestCount: 2410,
      latencyStatus: 'p95 tail latency > 3900ms',
      poolState: 'ACTIVE',
      note: 'Synthetic fault generator (QBite simulation sandbox)',
    };
    primaryLogLines = [
      `${now} WARN [${targetService}] Response latency p95 spiked to 3940ms (SLA threshold 400ms)`,
      `${now} WARN [${targetService}] Synchronous edge cache miss storm during SVCE lunch peak`,
      `${now} ERROR [${targetService}] Upstream request deadline exceeded after 3500ms on ${correlatedService} edge`,
      `${now} INFO [${targetService}] CPU utilization nominal (71%); congestion isolated to request queue wait time`,
    ];
    correlatedLogLines = [
      `${now} WARN [${correlatedService}] Downstream latency > 3800ms observed polling ${targetService}`,
      `${now} INFO [${correlatedService}] Student request concurrency queued awaiting upstream response`,
    ];
  } else {
    category = 'SERVER';
    severity = 'CRITICAL';
    title = `Simulated Service Outage on ${targetService}`;
    description = `Synthetic complete service outage injected on ${targetService}: health probes returned HTTP 503 with correlated errors in ${correlatedService}.`;
    telemetry = {
      healthStatus: 'UNHEALTHY',
      httpCode: 503,
      cpuPercent: 94,
      memoryPercent: 86,
      responseTimeMs: 4200,
      errorRatePercent: 52.0,
      requestCount: 1120,
      latencyStatus: 'service unreachable',
      poolState: 'UNRESPONSIVE',
      note: 'Synthetic fault generator (QBite simulation sandbox)',
    };
    primaryLogLines = [
      `${now} CRITICAL [${targetService}] /healthz probe returned HTTP 503 Service Unavailable (worker unresponsive)`,
      `${now} ERROR [${targetService}] Application worker threads saturated (CPU 94%, active requests stalled)`,
      `${now} ERROR [${targetService}] Request timeout waiting 4200ms on primary handler`,
      `${now} WARN [${targetService}] Circuit breaker opened for ${targetService} in QBite simulation sandbox`,
    ];
    correlatedLogLines = [
      `${now} ERROR [${correlatedService}] Circuit breaker tripped calling ${targetService} (HTTP 503)`,
      `${now} WARN [${correlatedService}] Degraded cafeteria workflow fallback active`,
    ];
  }

  const incident: Incident = {
    id: incId,
    title,
    description,
    category,
    severity,
    status: 'OPEN',
    affectedApplication: 'QBite – SVCE Smart Cafe',
    affectedService: targetService,
    environment: 'qbite-simulation',
    source: `Fault Simulator (${faultType})`,
    reporter: actor,
    isDemo: true,
    syntheticTelemetry: telemetry,
    acknowledgedAt: null,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  await storage.createIncident(incident);
  await storage.setEnvironmentMode('INCIDENT');

  const primarySummary = analyzeDiagnosticLogs(primaryLogLines.join('\n'));
  const primaryLog: DiagnosticLogRecord = {
    id: newId('LOG'),
    incidentId: incId,
    sourceName: `${targetService}-${faultType.toLowerCase()}.log`,
    rawContent: primaryLogLines.join('\n'),
    parsedEntries: primarySummary.parsedEntries,
    analysisSummary: primarySummary.analysisSummary,
    entryCount: primarySummary.parsedEntries.length,
    errorCount: primarySummary.analysisSummary.errorCount,
    warningCount: primarySummary.analysisSummary.warningCount,
    submittedBy: actor,
    createdAt: now,
  };

  const correlatedSummary = analyzeDiagnosticLogs(correlatedLogLines.join('\n'));
  const correlatedLog: DiagnosticLogRecord = {
    id: newId('LOG'),
    incidentId: incId,
    sourceName: `${correlatedService}-correlated.log`,
    rawContent: correlatedLogLines.join('\n'),
    parsedEntries: correlatedSummary.parsedEntries,
    analysisSummary: correlatedSummary.analysisSummary,
    entryCount: correlatedSummary.parsedEntries.length,
    errorCount: correlatedSummary.analysisSummary.errorCount,
    warningCount: correlatedSummary.analysisSummary.warningCount,
    submittedBy: actor,
    createdAt: now,
  };

  await storage.addLog(primaryLog);
  await storage.addLog(correlatedLog);

  const ticket = createTicketForIncident({ incident, actor });
  await storage.upsertTicket(ticket);

  await appendAudit(
    storage,
    'SIMULATED_FAULT_INJECTED',
    actor,
    `Simulated fault ${faultType} injected against ${targetService} (correlated: ${correlatedService}) -> ${incId} / ${ticket.id}`,
    incId,
    { faultType, targetService, correlatedService, ticketId: ticket.id }
  );

  const [allIncidents, allLogs, executions, auditLogs, envMode, integrationMode] = await Promise.all([
    storage.listIncidents(),
    storage.listLogs(),
    storage.listExecutions(),
    storage.listAuditLogs(),
    storage.getEnvironmentMode(),
    storage.getIntegrationMode(),
  ]);

  const enterprise = computeEnterpriseSnapshot({
    incidents: allIncidents,
    logs: allLogs,
    executions,
    auditLogs,
    environmentMode: envMode,
    integrationMode,
  });

  return jsonResponse(
    {
      ok: true,
      faultType,
      targetService,
      correlatedService,
      incident,
      logs: [primaryLog, correlatedLog],
      ticket,
      enterprise,
      message: `Injected simulated ${faultType} on ${targetService} with correlated logs from ${correlatedService} (${incId} / ${ticket.id}).`,
    },
    201
  );
}
