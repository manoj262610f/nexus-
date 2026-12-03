import type {
  ApprovalRecord,
  AuditEventType,
  AuditLogRecord,
  DashboardSummary,
  DiagnosticLogRecord,
  HealthCheckReport,
  Incident,
  IncidentSeverity,
  RecoveryActionType,
  SimulationEnvironmentMode,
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
import { GeminiInvestigationError, runGeminiInvestigation } from '../services/gemini';
import { analyzeDiagnosticLogs } from '../services/log-analyzer';
import {
  executeSimulatedRecoveryAndVerify,
  generateRecoveryPlan,
  getRankedRecoveryOptions,
  type RankedRecoveryOption,
  validateExecutionAuthorization,
} from '../services/recovery-engine';
import { computeEnterpriseSnapshot, NEXUS_MART_SCENARIOS } from '../services/seed';
import type { StorageAdapter } from '../services/storage';
import type { WorkerEnv } from '../types/env';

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
    incidentId,
    eventType,
    actor,
    description,
    metadata,
    createdAt: new Date().toISOString(),
  };
  await storage.addAuditLog(entry);
  return entry;
}

export async function handleHealth(storage: StorageAdapter, env: WorkerEnv, runtimeLabel: string): Promise<Response> {
  const checkedAt = new Date().toISOString();
  const dbCheck = await storage.checkConnectivity();
  const geminiKey = env.GEMINI_API_KEY?.trim();
  const geminiConfigured = Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY');
  const recentSystemEvents = await storage.listSystemEvents(15);

  const databaseStatus: HealthCheckReport['database']['status'] =
    storage.mode === 'CLOUDFLARE_D1'
      ? dbCheck.ok
        ? 'HEALTHY'
        : 'ERROR'
      : 'DEMO_ADAPTER';

  const geminiStatus: HealthCheckReport['gemini']['status'] = geminiConfigured ? 'CONFIGURED' : 'NOT_CONFIGURED';

  const overallStatus: HealthCheckReport['overallStatus'] =
    databaseStatus === 'ERROR'
      ? 'DEGRADED'
      : !geminiConfigured
        ? 'NOT_CONFIGURED'
        : 'HEALTHY';

  const report: HealthCheckReport = {
    overallStatus,
    checkedAt,
    environment: env.ENVIRONMENT || (storage.mode === 'CLOUDFLARE_D1' ? 'cloudflare-production' : 'aistudio-demo-preview'),
    workerRuntime: {
      status: storage.mode === 'CLOUDFLARE_D1' ? 'HEALTHY' : 'PREVIEW_ADAPTER',
      runtime: runtimeLabel,
      detail:
        storage.mode === 'CLOUDFLARE_D1'
          ? 'Running directly inside Cloudflare Workers runtime.'
          : 'Running in Google AI Studio preview Express adapter with Cloudflare Worker-compatible API handlers.',
    },
    api: {
      status: 'HEALTHY',
      version: 'v1',
      basePath: '/api/v1',
    },
    database: {
      status: databaseStatus,
      engine: storage.mode === 'CLOUDFLARE_D1' ? 'Cloudflare D1 (SQLite)' : 'Demo In-Memory + Local Snapshot Adapter',
      detail: dbCheck.detail,
    },
    gemini: {
      status: geminiStatus,
      model: env.GEMINI_MODEL || 'gemini-4-hydrogen',
      detail: geminiConfigured
        ? `Server-side Gemini API key configured (${env.GEMINI_MODEL || 'gemini-4-hydrogen'}).`
        : 'GEMINI_API_KEY is not configured on the server; deterministic demo analysis is active.',
    },
    frontend: {
      status: 'HEALTHY',
      detail: 'Single-page React application reachable and serving API responses.',
    },
    recentSystemEvents,
  };

  return jsonResponse(report);
}

export async function handleEnterpriseSnapshot(storage: StorageAdapter): Promise<Response> {
  const [environmentMode, incidents, executions, auditLogs] = await Promise.all([
    storage.getEnvironmentMode(),
    storage.listIncidents(),
    storage.listExecutions(),
    storage.listAuditLogs(),
  ]);

  const enterprise = computeEnterpriseSnapshot({
    environmentMode,
    incidents,
    executions,
    auditLogs,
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
    `Switched NEXUS MART simulated environment mode to ${updatedMode}.`,
    null,
    { mode: updatedMode }
  );

  const [incidents, executions, auditLogs] = await Promise.all([
    storage.listIncidents(),
    storage.listExecutions(),
    storage.listAuditLogs(),
  ]);
  const enterprise = computeEnterpriseSnapshot({
    environmentMode: updatedMode,
    incidents,
    executions,
    auditLogs,
  });

  return jsonResponse({ environmentMode: updatedMode, enterprise });
}

export async function handleListScenarios(storage: StorageAdapter): Promise<Response> {
  const incidents = await storage.listIncidents();
  const incMap = new Map(incidents.map((i) => [i.id, i]));
  return jsonResponse({
    scenarios: NEXUS_MART_SCENARIOS.map((s) => ({
      ...s,
      incident: incMap.get(s.incidentId) || null,
    })),
  });
}

export async function handleResetScenario(
  storage: StorageAdapter,
  scenarioId: string,
  request: Request
): Promise<Response> {
  const normalizedId = cleanString(scenarioId, 40).toUpperCase();
  const known = NEXUS_MART_SCENARIOS.some((s) => s.incidentId === normalizedId);
  if (!known) {
    return errorResponse(`Demo scenario ${normalizedId} not found.`, 404, 'NOT_FOUND');
  }

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;

  const result = await storage.resetScenario(normalizedId, actor);
  if (!result.ok) {
    return errorResponse(`Unable to reset scenario ${normalizedId}.`, 404, 'NOT_FOUND');
  }

  const [environmentMode, incidents, executions, auditLogs] = await Promise.all([
    storage.getEnvironmentMode(),
    storage.listIncidents(),
    storage.listExecutions(),
    storage.listAuditLogs(),
  ]);

  const enterprise = computeEnterpriseSnapshot({
    environmentMode,
    incidents,
    executions,
    auditLogs,
  });

  return jsonResponse({
    ok: true,
    incident: result.incident,
    enterprise,
    message: `Scenario ${normalizedId} reset independently to synthetic baseline.`,
  });
}

export async function handleDashboardSummary(storage: StorageAdapter, env: WorkerEnv): Promise<Response> {
  const [incidents, investigations, approvals, executions, auditLogs, environmentMode] = await Promise.all([
    storage.listIncidents(),
    storage.listInvestigations(),
    storage.listApprovals(),
    storage.listExecutions(),
    storage.listAuditLogs(),
    storage.getEnvironmentMode(),
  ]);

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

  const incidentMap = new Map(incidents.map((i) => [i.id, i]));
  const geminiKey = env.GEMINI_API_KEY?.trim();
  const geminiConfigured = Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY');

  const enterprise = computeEnterpriseSnapshot({
    environmentMode,
    incidents,
    executions,
    auditLogs,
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

  return jsonResponse({ incident, log: attachedLog }, 201);
}

export async function handleGetIncident(storage: StorageAdapter, id: string): Promise<Response> {
  const bundle = await storage.getIncidentBundle(id);
  if (!bundle) return errorResponse(`Incident ${id} not found.`, 404, 'NOT_FOUND');
  return jsonResponse(bundle);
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
  const normalizedId = cleanString(id, 40).toUpperCase();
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
    await appendAudit(
      storage,
      'ROOT_CAUSE_GENERATED',
      result.record.provider === 'GEMINI' ? 'NEXUS AI (Gemini)' : 'NEXUS AI (Demo Analyzer)',
      `Root cause assessment: ${result.record.report.primaryRootCause}`,
      normalizedId,
      {
        investigationId: result.record.id,
        hypothesesCount: Array.isArray(result.record.report.hypotheses) ? result.record.report.hypotheses.length : 0,
      }
    );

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
      message: `Investigation failed for ${normalizedId} (${formatted.code}): ${formatted.message}`,
      details: { incidentId: normalizedId, code: formatted.code, statusCode: formatted.statusCode },
      createdAt: new Date().toISOString(),
    });
    await appendAudit(
      storage,
      'INVESTIGATION_FAILED',
      actor,
      `Gemini investigation failed for ${normalizedId}: ${formatted.message}`,
      normalizedId,
      { code: formatted.code, statusCode: formatted.statusCode }
    );
    return errorResponse(formatted.message, formatted.statusCode, formatted.code);
  }
}

export async function handleGetAnalysis(storage: StorageAdapter, id: string): Promise<Response> {
  const normalizedId = cleanString(id, 40).toUpperCase();
  if (!isValidIncidentId(normalizedId)) {
    return errorResponse('Invalid incident ID.', 400, 'INVALID_INCIDENT_ID');
  }

  const incident = await storage.getIncident(normalizedId);
  if (!incident) return errorResponse(`Incident ${normalizedId} not found.`, 404, 'NOT_FOUND');

  const [rawInvestigations, logs] = await Promise.all([
    storage.listInvestigations(normalizedId),
    storage.listLogs(normalizedId),
  ]);

  const investigations = rawInvestigations
    .filter((inv) => inv && typeof inv === 'object' && inv.report && typeof inv.report === 'object')
    .map((inv) => ({
      ...inv,
      report: {
        ...inv.report,
        incidentId: inv.report.incidentId || inv.incidentId,
      },
    }));

  const latestInvestigation = investigations[0] ?? null;

  return apiSuccessResponse({
    incident,
    latestInvestigation,
    report: latestInvestigation?.report ?? null,
    engine: latestInvestigation
      ? ((latestInvestigation.provider === 'GEMINI' ? 'Gemini' : 'Demo Analyzer') as 'Gemini' | 'Demo Analyzer')
      : null,
    investigations,
    logsCount: logs.length,
  });
}

export async function handleCopilotQuestion(
  storage: StorageAdapter,
  env: WorkerEnv,
  id: string,
  request: Request
): Promise<Response> {
  const normalizedId = cleanString(id, 40).toUpperCase();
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

  const [logs, investigations] = await Promise.all([
    storage.listLogs(normalizedId),
    storage.listInvestigations(normalizedId),
  ]);
  const latestInvestigation = investigations[0] ?? null;

  try {
    const response = await runCopilotQuestion({
      incident,
      logs,
      investigation: latestInvestigation,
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
  if (preferred && !RECOVERY_ACTION_TYPES.includes(preferred)) {
    return errorResponse(`Unsupported actionType. Allowed: ${RECOVERY_ACTION_TYPES.join(', ')}`, 400);
  }
  const actor = cleanString(body.actor, 100) || DEFAULT_DEMO_OPERATOR;

  const investigations = await storage.listInvestigations(id);
  const latestInvestigation = investigations[0] ?? null;

  const plan = await generateRecoveryPlan({
    incident,
    investigation: latestInvestigation,
    preferredActionType: preferred,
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

  await appendAudit(
    storage,
    'RECOVERY_PLAN_CREATED',
    actor,
    `Generated recovery plan ${plan.id} (${plan.actionName}) for ${id}.`,
    id,
    { recoveryPlanId: plan.id, actionType: plan.actionType, riskLevel: plan.riskLevel }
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

  return jsonResponse({
    execution,
    incidentStatus: nextIncidentStatus,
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
