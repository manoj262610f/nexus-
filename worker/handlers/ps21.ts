import type {
  AITriageResult,
  ApprovalRecord,
  AuditEventType,
  DiagnosticLogRecord,
  ExecutionRecord,
  ITTicket,
  Incident,
  RecoveryPlan,
  RunbookRecord,
  ScorecardMetrics,
  TicketPriority,
  TicketStatus,
} from '../../src/types/nexus';
import {
  cleanString,
  errorResponse,
  INCIDENT_CATEGORIES,
  INCIDENT_SEVERITIES,
  jsonResponse,
  parseJsonBody,
  RECOVERY_ACTION_TYPES,
} from '../middleware/validation';
import { analyzeDiagnosticLogs } from '../services/log-analyzer';
import { generateRecoveryPlan } from '../services/recovery-engine';
import { recommendRunbooksForIncident } from '../services/runbook-engine';
import type { StorageAdapter } from '../services/storage';
import {
  buildActivity,
  createTicketForIncident,
  defaultAssignedTeam,
  ticketIdForIncident,
} from '../services/ticket-engine';
import { GeminiInvestigationError } from '../services/gemini';
import { runAITriage, severityToPriority } from '../services/triage-engine';
import type { WorkerEnv } from '../types/env';

const DEFAULT_OPERATOR = 'Alex Rivera (Demo SRE Lead)';

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

const RUNBOOK_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

async function appendAudit(
  storage: StorageAdapter,
  eventType: AuditEventType,
  actor: string,
  description: string,
  incidentId: string | null = null,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  await storage.addAuditLog({
    id: newId('AUD'),
    incidentId: incidentId ? cleanString(incidentId, 64) || null : null,
    eventType: (cleanString(eventType, 80) || 'INCIDENT_UPDATED') as AuditEventType,
    actor: cleanString(actor, 120) || DEFAULT_OPERATOR,
    description: cleanString(description, 2000),
    metadata,
    createdAt: new Date().toISOString(),
  });
}

export async function ensureTicketSynced(
  storage: StorageAdapter,
  incident: Incident,
  opts: {
    actor: string;
    action: string;
    note: string;
    nextStatus?: TicketStatus;
    patch?: Partial<ITTicket>;
  }
): Promise<ITTicket> {
  const existing = await storage.getTicketByIncident(incident.id);
  const base: ITTicket =
    existing ||
    createTicketForIncident({
      incident,
      actor: opts.actor,
    });

  const now = new Date().toISOString();
  const nextStatus = opts.nextStatus ?? base.status;
  const activity = buildActivity({
    actor: cleanString(opts.actor, 120) || DEFAULT_OPERATOR,
    action: cleanString(opts.action, 80) || 'TICKET_UPDATED',
    fromStatus: existing ? base.status : null,
    toStatus: nextStatus,
    note: cleanString(opts.note, 2000),
    timestamp: now,
  });

  const merged: ITTicket = {
    ...base,
    ...opts.patch,
    status: nextStatus,
    updatedAt: now,
    activityHistory: [...base.activityHistory, activity],
  };

  const updated: ITTicket = {
    ...merged,
    title: cleanString(merged.title, 240) || `Ticket ${merged.id}`,
    description: cleanString(merged.description, 4000),
    assignedTeam: cleanString(merged.assignedTeam, 120) || 'SRE Operations',
    assignedOperator: cleanString(merged.assignedOperator, 120) || DEFAULT_OPERATOR,
    affectedService: cleanString(merged.affectedService, 160) || 'order-api',
    aiDiagnosis: merged.aiDiagnosis ? cleanString(merged.aiDiagnosis, 2000) || null : null,
    selectedRunbookId: merged.selectedRunbookId ? cleanString(merged.selectedRunbookId, 64) || null : null,
    selectedRunbookName: merged.selectedRunbookName ? cleanString(merged.selectedRunbookName, 180) || null : null,
    approvalStatus: (cleanString(merged.approvalStatus, 64) || 'NOT_REQUESTED') as ITTicket['approvalStatus'],
    executionStatus: (cleanString(merged.executionStatus, 64) || 'NOT_STARTED') as ITTicket['executionStatus'],
    verificationResult: merged.verificationResult
      ? (cleanString(merged.verificationResult, 1000) as ITTicket['verificationResult']) || null
      : null,
    resolutionNotes: merged.resolutionNotes ? cleanString(merged.resolutionNotes, 2000) || null : null,
  };

  await storage.upsertTicket(updated);
  return updated;
}

export async function handleListRunbooks(storage: StorageAdapter): Promise<Response> {
  const runbooks = await storage.listRunbooks();
  return jsonResponse({ runbooks });
}

export async function handleSaveRunbook(
  storage: StorageAdapter,
  request: Request,
  existingId?: string
): Promise<Response> {
  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const actor = cleanString(body.actor, 100) || DEFAULT_OPERATOR;

  let rawId = '';
  if (existingId !== undefined) {
    rawId = existingId.trim();
    if (!RUNBOOK_ID_REGEX.test(rawId)) {
      return errorResponse(
        'Invalid runbook ID. Must be 1-64 characters matching ^[a-zA-Z0-9_-]{1,64}$.',
        400,
        'INVALID_RUNBOOK_ID'
      );
    }
  } else if (body.id !== undefined && body.id !== null) {
    if (typeof body.id !== 'string') {
      return errorResponse('Runbook ID must be a string.', 400, 'INVALID_RUNBOOK_ID');
    }
    rawId = body.id.trim();
    if (rawId.length > 0 && !RUNBOOK_ID_REGEX.test(rawId)) {
      return errorResponse(
        'Invalid runbook ID. Must be 1-64 characters matching ^[a-zA-Z0-9_-]{1,64}$.',
        400,
        'INVALID_RUNBOOK_ID'
      );
    }
  }

  const existing = rawId ? await storage.getRunbook(rawId) : null;

  let id = rawId;
  if (!id) {
    const all = await storage.listRunbooks();
    const maxNum = all.reduce((m, r) => {
      const match = r.id.match(/^RB-(\d+)$/);
      return Math.max(m, match ? parseInt(match[1], 10) : 9);
    }, 9);
    id = `RB-${String(maxNum + 1).padStart(3, '0')}`;
  }

  const name = cleanString(body.name, 140);
  const description = cleanString(body.description, 1200);
  if (name.length < 3) return errorResponse('Runbook name must be at least 3 characters.', 400);
  if (description.length < 5) return errorResponse('Runbook description must be at least 5 characters.', 400);

  const category = String(body.category || existing?.category || 'APPLICATION').toUpperCase() as RunbookRecord['category'];
  if (!INCIDENT_CATEGORIES.includes(category)) return errorResponse('Invalid runbook category.', 400);

  const actionType = String(body.actionType || existing?.actionType || 'SIMULATED_HEALTH_CHECK').toUpperCase() as RunbookRecord['actionType'];
  if (!RECOVERY_ACTION_TYPES.includes(actionType)) return errorResponse('Invalid runbook actionType.', 400);

  const riskLevel = String(body.riskLevel || existing?.riskLevel || 'LOW').toUpperCase() as RunbookRecord['riskLevel'];
  if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(riskLevel)) {
    return errorResponse('Invalid riskLevel.', 400);
  }

  const toStringList = (val: unknown, fallback: string[]): string[] => {
    if (Array.isArray(val)) return val.map((x) => cleanString(String(x), 300)).filter(Boolean);
    if (typeof val === 'string') return val.split('\n').map((s) => s.trim()).filter(Boolean);
    return fallback;
  };

  const rawActions = Array.isArray(body.recoveryActions)
    ? body.recoveryActions
    : existing?.recoveryActions || [{ order: 1, title: name, detail: description }];

  const recoveryActions = rawActions
    .map((s: unknown, i: number) => {
      if (typeof s === 'string') return { order: i + 1, title: `Step ${i + 1}`, detail: cleanString(s, 300) };
      const obj = (s || {}) as Record<string, unknown>;
      return {
        order: Number(obj.order || i + 1),
        title: cleanString(obj.title, 120) || `Step ${i + 1}`,
        detail: cleanString(obj.detail, 400) || description,
      };
    })
    .filter((s) => s.detail.length > 0);

  const runbook: RunbookRecord = {
    id,
    name,
    description,
    category,
    targetServices: toStringList(body.targetServices, existing?.targetServices || ['order-api']),
    triggerConditions: toStringList(body.triggerConditions, existing?.triggerConditions || ['Service anomaly detected']),
    preconditions: toStringList(body.preconditions, existing?.preconditions || ['Diagnostic logs attached']),
    diagnosticSteps: toStringList(body.diagnosticSteps, existing?.diagnosticSteps || ['Inspect service logs & health telemetry']),
    recoveryActions: recoveryActions.length > 0 ? recoveryActions : [{ order: 1, title: name, detail: description }],
    actionType,
    riskLevel,
    approvalPolicy: cleanString(body.approvalPolicy, 300) || existing?.approvalPolicy || 'Requires Human Operator approval before execution.',
    expectedResults: cleanString(body.expectedResults, 400) || existing?.expectedResults || 'Target service returns HTTP 200 HEALTHY.',
    verificationCriteria: toStringList(body.verificationCriteria, existing?.verificationCriteria || ['Verify target service HTTP 200 OK']),
    rollbackInstructions: cleanString(body.rollbackInstructions, 400) || existing?.rollbackInstructions || 'Revert simulated configuration and escalate.',
    isCustom: existing ? existing.isCustom : true,
    updatedAt: new Date().toISOString(),
  };

  await storage.saveRunbook(runbook);
  await appendAudit(
    storage,
    existing ? 'RUNBOOK_UPDATED' : 'RUNBOOK_CREATED',
    actor,
    `${existing ? 'Updated' : 'Created'} runbook ${runbook.id} (${runbook.name}).`,
    null,
    { runbookId: runbook.id, actionType: runbook.actionType, riskLevel: runbook.riskLevel }
  );

  return jsonResponse({ runbook }, existing ? 200 : 201);
}

export async function handleDeleteRunbook(
  storage: StorageAdapter,
  id: string,
  request: Request
): Promise<Response> {
  const cleanId = id.trim();
  if (!RUNBOOK_ID_REGEX.test(cleanId)) {
    return errorResponse(
      'Invalid runbook ID. Must be 1-64 characters matching ^[a-zA-Z0-9_-]{1,64}$.',
      400,
      'INVALID_RUNBOOK_ID'
    );
  }

  const existing = await storage.getRunbook(cleanId);
  if (!existing) return errorResponse(`Runbook ${cleanId} not found.`, 404, 'NOT_FOUND');

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_OPERATOR;

  const deleted = await storage.deleteRunbook(cleanId);
  if (!deleted) return errorResponse(`Runbook ${cleanId} not found.`, 404, 'NOT_FOUND');

  await appendAudit(
    storage,
    'RUNBOOK_DELETED',
    actor,
    `Deleted runbook ${cleanId} (${existing.name}).`,
    null,
    { runbookId: cleanId, name: existing.name }
  );

  return jsonResponse({ ok: true, deletedId: cleanId });
}

export async function handleRecommendRunbook(storage: StorageAdapter, incidentId: string): Promise<Response> {
  const incident = await storage.getIncident(incidentId);
  if (!incident) return errorResponse(`Incident ${incidentId} not found.`, 404, 'NOT_FOUND');

  const [logs, investigations, runbooks] = await Promise.all([
    storage.listLogs(incidentId),
    storage.listInvestigations(incidentId),
    storage.listRunbooks(),
  ]);

  const recommendation = recommendRunbooksForIncident({
    incident,
    logs,
    investigation: investigations[0] ?? null,
    runbooks,
  });

  if (recommendation.selectedRunbook) {
    await ensureTicketSynced(storage, incident, {
      actor: 'NEXUS Runbook Engine',
      action: 'RUNBOOK_RECOMMENDED',
      note: `Recommended ${recommendation.selectedRunbook.id} (${recommendation.selectedRunbook.name}) · Preconditions ${recommendation.preconditionsSatisfied ? 'satisfied' : 'blocked'}.`,
      patch: {
        selectedRunbookId: recommendation.selectedRunbook.id,
        selectedRunbookName: recommendation.selectedRunbook.name,
      },
    });

    await appendAudit(
      storage,
      'RUNBOOK_RECOMMENDED',
      'NEXUS Runbook Engine',
      `Recommended ${recommendation.selectedRunbook.id} (${recommendation.selectedRunbook.name}) for ${incidentId} (confidence ${recommendation.confidenceScore}%).`,
      incidentId,
      {
        runbookId: recommendation.selectedRunbook.id,
        preconditionsSatisfied: recommendation.preconditionsSatisfied,
        confidenceScore: recommendation.confidenceScore,
      }
    );
  }

  return jsonResponse({ recommendation });
}

export async function handleListTriage(storage: StorageAdapter, url: URL): Promise<Response> {
  const incidentId = url.searchParams.get('incidentId') || undefined;
  const [triageResults, incidents, runbooks] = await Promise.all([
    storage.listTriageResults(incidentId),
    storage.listIncidents(),
    storage.listRunbooks(),
  ]);
  return jsonResponse({ triageResults, incidents, runbooks });
}

export async function handleRunTriage(
  storage: StorageAdapter,
  env: WorkerEnv,
  incidentId: string,
  request: Request
): Promise<Response> {
  const incident = await storage.getIncident(incidentId);
  if (!incident) return errorResponse(`Incident ${incidentId} not found.`, 404, 'NOT_FOUND');

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_OPERATOR;
  const useDemoFallback = Boolean(body.useDemoFallback);
  const autoProcessed = Boolean(body.autoProcessed);

  const [logs, runbooks] = await Promise.all([
    storage.listLogs(incidentId),
    storage.listRunbooks(),
  ]);

  try {
    const { triage, engine } = await runAITriage({
      incident,
      logs,
      runbooks,
      apiKey: env.GEMINI_API_KEY,
      modelName: env.GEMINI_MODEL || 'gemini-4-hydrogen',
      explicitDemoFallback: useDemoFallback,
      allowAutoFallback: false,
      autoProcessed,
    });

    await storage.addTriageResult(triage);

    if (incident.status === 'OPEN') {
      await storage.updateIncident(incidentId, {
        acknowledgedAt: incident.acknowledgedAt || new Date().toISOString(),
      });
    }

    const matchedRb = triage.recommendedRunbookId
      ? runbooks.find((r) => r.id === triage.recommendedRunbookId) || null
      : null;

    const currentTicket = await storage.getTicketByIncident(incidentId);
    const shouldMoveToTriaged = !currentTicket || currentTicket.status === 'NEW' || currentTicket.status === 'REOPENED';

    const ticket = await ensureTicketSynced(storage, incident, {
      actor: engine === 'Gemini' ? 'NEXUS AI Triage (Gemini)' : 'NEXUS AI Triage (Demo)',
      action: 'AI_TRIAGE_COMPLETED',
      nextStatus: shouldMoveToTriaged ? 'TRIAGED' : currentTicket.status,
      note: `Classified ${triage.category} / ${triage.severity} (${triage.priority}) with ${triage.confidenceScore}% confidence. Recommended ${matchedRb ? `${matchedRb.id} (${matchedRb.name})` : 'further evidence collection'}.`,
      patch: {
        category: triage.category,
        severity: triage.severity,
        priority: triage.priority,
        aiDiagnosis: triage.detectedIssue,
        selectedRunbookId: matchedRb?.id || null,
        selectedRunbookName: matchedRb?.name || null,
      },
    });

    await appendAudit(
      storage,
      'AI_TRIAGE_COMPLETED',
      actor,
      `AI triage (${engine}) classified ${incidentId} as ${triage.category} / ${triage.priority} (${triage.confidenceScore}% confidence).`,
      incidentId,
      {
        triageId: triage.id,
        engine,
        recommendedRunbookId: triage.recommendedRunbookId,
        ticketId: ticket.id,
      }
    );

    return jsonResponse({ triage, ticket, engine });
  } catch (err) {
    if (err instanceof GeminiInvestigationError) {
      return errorResponse(err.message, err.statusCode, err.code);
    }
    return errorResponse(err instanceof Error ? err.message : 'AI Triage execution failed.', 502, 'TRIAGE_FAILED');
  }
}

export async function handleAutoProcessTriage(
  storage: StorageAdapter,
  env: WorkerEnv,
  request: Request
): Promise<Response> {
  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || 'NEXUS Auto-Triage Daemon';

  const [incidents, existingTriage, runbooks] = await Promise.all([
    storage.listIncidents(),
    storage.listTriageResults(),
    storage.listRunbooks(),
  ]);

  const triagedIds = new Set(existingTriage.map((t) => t.incidentId));
  const candidates = incidents.filter(
    (inc) => inc.status === 'OPEN' && !triagedIds.has(inc.id)
  );

  const isLiveFirestore = storage.mode === 'FIRESTORE';
  const processed: { incidentId: string; triageId: string; ticketId: string }[] = [];

  for (const inc of candidates) {
    const logs = await storage.listLogs(inc.id);
    let triageResult: Awaited<ReturnType<typeof runAITriage>>;
    try {
      triageResult = await runAITriage({
        incident: inc,
        logs,
        runbooks,
        apiKey: env.GEMINI_API_KEY,
        modelName: env.GEMINI_MODEL || 'gemini-4-hydrogen',
        explicitDemoFallback: !isLiveFirestore,
        allowAutoFallback: !isLiveFirestore,
        autoProcessed: true,
      });
    } catch (err) {
      if (err instanceof GeminiInvestigationError) {
        return errorResponse(err.message, err.statusCode, err.code);
      }
      const msg = err instanceof Error ? err.message : 'AI auto-triage execution failed.';
      const status = msg.includes('GEMINI_API_KEY') ? 503 : 502;
      return errorResponse(msg, status, status === 503 ? 'GEMINI_NOT_CONFIGURED' : 'TRIAGE_FAILED');
    }
    const { triage } = triageResult;
    await storage.addTriageResult(triage);
    await storage.updateIncident(inc.id, { acknowledgedAt: inc.acknowledgedAt || new Date().toISOString() });
    const matchedRb = triage.recommendedRunbookId
      ? runbooks.find((r) => r.id === triage.recommendedRunbookId) || null
      : null;
    const ticket = await ensureTicketSynced(storage, inc, {
      actor,
      action: 'AI_TRIAGE_AUTO_PROCESSED',
      nextStatus: 'TRIAGED',
      note: `Auto-triaged ${inc.id} as ${triage.category} ${triage.priority} (${triage.confidenceScore}%).`,
      patch: {
        category: triage.category,
        severity: triage.severity,
        priority: triage.priority,
        aiDiagnosis: triage.detectedIssue,
        selectedRunbookId: matchedRb?.id || null,
        selectedRunbookName: matchedRb?.name || null,
      },
    });
    await appendAudit(
      storage,
      'AI_TRIAGE_COMPLETED',
      actor,
      `Auto-triaged incoming incident ${inc.id} -> ticket ${ticket.id} (${triage.priority}).`,
      inc.id,
      { triageId: triage.id, autoProcessed: true }
    );
    processed.push({ incidentId: inc.id, triageId: triage.id, ticketId: ticket.id });
  }

  return jsonResponse({ processedCount: processed.length, processed });
}

export async function handleImportSyntheticAlert(
  storage: StorageAdapter,
  env: WorkerEnv,
  request: Request
): Promise<Response> {
  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const actor = cleanString(body.actor, 100) || 'QBite Synthetic Monitor Feed';
  const title = cleanString(body.title, 180) || 'Simulated QBite order-api write timeout spike';
  const service = cleanString(body.affectedService, 100) || 'order-api';
  const category = String(body.category || 'APPLICATION').toUpperCase() as Incident['category'];
  const severity = String(body.severity || 'HIGH').toUpperCase() as Incident['severity'];
  const rawLogs =
    typeof body.diagnosticLogs === 'string' && body.diagnosticLogs.trim()
      ? body.diagnosticLogs.slice(0, 50_000)
      : `2026-12-03T13:10:01Z ERROR [${service}] Synthetic alert threshold exceeded on health probe\n2026-12-03T13:10:04Z WARN [${service}] Latency spike >2400ms detected in QBite sandbox`;
  const autoTriage = body.autoTriage !== false;

  if (!INCIDENT_CATEGORIES.includes(category)) return errorResponse('Invalid category.', 400);
  if (!INCIDENT_SEVERITIES.includes(severity)) return errorResponse('Invalid severity.', 400);

  const id = await storage.nextIncidentId();
  const now = new Date().toISOString();
  const incident: Incident = {
    id,
    title,
    description: cleanString(body.description, 1200) || `[Imported Synthetic Monitoring Alert] ${title} impacting ${service}.`,
    category,
    severity,
    status: 'OPEN',
    affectedApplication: cleanString(body.affectedApplication, 120) || 'QBite – SVCE Smart Cafe',
    affectedService: service,
    environment: 'qbite-simulation',
    source: 'Synthetic Monitoring Alert Importer',
    reporter: actor,
    isDemo: true,
    syntheticTelemetry: {
      healthStatus: severity === 'CRITICAL' ? 'UNHEALTHY' : severity === 'LOW' ? 'HEALTHY' : 'DEGRADED',
      httpCode: severity === 'CRITICAL' ? 503 : severity === 'LOW' ? 200 : 502,
      responseTimeMs: severity === 'LOW' ? 45 : 2480,
      errorRatePercent: severity === 'LOW' ? 0.2 : 24.5,
      note: 'Imported synthetic monitoring alert (simulated)',
    },
    acknowledgedAt: null,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  await storage.createIncident(incident);
  const analyzed = analyzeDiagnosticLogs(rawLogs);
  const log: DiagnosticLogRecord = {
    id: newId('LOG'),
    incidentId: id,
    sourceName: `${service}-alert-capture.log`,
    rawContent: rawLogs,
    parsedEntries: analyzed.parsedEntries,
    analysisSummary: analyzed.analysisSummary,
    entryCount: analyzed.parsedEntries.length,
    errorCount: analyzed.analysisSummary.errorCount + analyzed.analysisSummary.criticalCount,
    warningCount: analyzed.analysisSummary.warningCount,
    submittedBy: actor,
    createdAt: now,
  };
  await storage.addLog(log);

  await appendAudit(
    storage,
    'ALERT_IMPORTED',
    actor,
    `Imported synthetic monitoring alert ${id} (${title}) for ${service}.`,
    id,
    { severity, service }
  );

  let ticket = createTicketForIncident({ incident, actor });
  await storage.upsertTicket(ticket);
  await appendAudit(
    storage,
    'TICKET_CREATED',
    'NEXUS Ticket Automator',
    `Auto-created ticket ${ticket.id} (NEW) for imported alert ${id}.`,
    id,
    { ticketId: ticket.id }
  );

  const isLiveFirestore = storage.mode === 'FIRESTORE';
  let triage: AITriageResult | null = null;
  if (autoTriage) {
    const runbooks = await storage.listRunbooks();
    let res: Awaited<ReturnType<typeof runAITriage>>;
    try {
      res = await runAITriage({
        incident,
        logs: [log],
        runbooks,
        apiKey: env.GEMINI_API_KEY,
        modelName: env.GEMINI_MODEL || 'gemini-4-hydrogen',
        explicitDemoFallback: !isLiveFirestore,
        allowAutoFallback: !isLiveFirestore,
        autoProcessed: true,
      });
    } catch (err) {
      if (err instanceof GeminiInvestigationError) {
        return errorResponse(err.message, err.statusCode, err.code);
      }
      const msg = err instanceof Error ? err.message : 'AI Triage execution failed for imported alert.';
      const status = msg.includes('GEMINI_API_KEY') ? 503 : 502;
      return errorResponse(msg, status, status === 503 ? 'GEMINI_NOT_CONFIGURED' : 'TRIAGE_FAILED');
    }
    const computedTriage = res.triage;
    triage = computedTriage;
    await storage.addTriageResult(computedTriage);
    const matchedRb = computedTriage.recommendedRunbookId
      ? runbooks.find((r) => r.id === computedTriage.recommendedRunbookId) || null
      : null;
    ticket = await ensureTicketSynced(storage, incident, {
      actor: 'NEXUS AI Auto-Triage',
      action: 'AI_TRIAGE_COMPLETED',
      nextStatus: 'TRIAGED',
      note: `Auto-classified alert as ${computedTriage.category} ${computedTriage.priority} (${computedTriage.confidenceScore}% confidence).`,
      patch: {
        category: computedTriage.category,
        severity: computedTriage.severity,
        priority: computedTriage.priority,
        aiDiagnosis: computedTriage.detectedIssue,
        selectedRunbookId: matchedRb?.id || null,
        selectedRunbookName: matchedRb?.name || null,
      },
    });
    await appendAudit(
      storage,
      'AI_TRIAGE_COMPLETED',
      'NEXUS AI Auto-Triage',
      `Auto-triaged alert ${id} -> ${computedTriage.priority} (${matchedRb?.id || 'pending runbook'}).`,
      id,
      { triageId: computedTriage.id, ticketId: ticket.id }
    );
  }

  return jsonResponse({ incident, log, ticket, triage }, 201);
}

export async function handleListTickets(storage: StorageAdapter, url: URL): Promise<Response> {
  let tickets = await storage.listTickets();
  const status = (url.searchParams.get('status') || '').trim().toUpperCase();
  const priority = (url.searchParams.get('priority') || '').trim().toUpperCase();
  const search = (url.searchParams.get('search') || '').trim().toLowerCase();

  if (status && status !== 'ALL') tickets = tickets.filter((t) => t.status === status);
  if (priority && priority !== 'ALL') tickets = tickets.filter((t) => t.priority === priority);
  if (search) {
    tickets = tickets.filter(
      (t) =>
        t.id.toLowerCase().includes(search) ||
        t.incidentId.toLowerCase().includes(search) ||
        t.title.toLowerCase().includes(search) ||
        t.affectedService.toLowerCase().includes(search) ||
        t.assignedTeam.toLowerCase().includes(search)
    );
  }

  return jsonResponse({ tickets });
}

export async function handleGetTicket(storage: StorageAdapter, ticketId: string): Promise<Response> {
  const ticket = await storage.getTicket(ticketId);
  if (!ticket) return errorResponse(`Ticket ${ticketId} not found.`, 404, 'NOT_FOUND');
  const bundle = await storage.getIncidentBundle(ticket.incidentId);
  return jsonResponse({ ticket, bundle });
}

export async function handleCreateTicket(storage: StorageAdapter, request: Request): Promise<Response> {
  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const actor = cleanString(body.actor, 100) || DEFAULT_OPERATOR;
  const title = cleanString(body.title, 180);
  const description = cleanString(body.description, 2000);
  const service = cleanString(body.affectedService, 100) || 'order-api';
  const category = String(body.category || 'APPLICATION').toUpperCase() as Incident['category'];
  const severity = String(body.severity || 'MEDIUM').toUpperCase() as Incident['severity'];
  const priority = (String(body.priority || severityToPriority(severity)).toUpperCase() || 'P3') as TicketPriority;
  const assignedTeam = cleanString(body.assignedTeam, 100) || defaultAssignedTeam(service);
  const assignedOperator = cleanString(body.assignedOperator, 100) || actor;

  if (title.length < 3) return errorResponse('Ticket title must be at least 3 characters.', 400);
  if (description.length < 5) return errorResponse('Ticket description must be at least 5 characters.', 400);
  if (!INCIDENT_CATEGORIES.includes(category)) return errorResponse('Invalid category.', 400);
  if (!INCIDENT_SEVERITIES.includes(severity)) return errorResponse('Invalid severity.', 400);
  if (!['P1', 'P2', 'P3', 'P4'].includes(priority)) return errorResponse('Invalid priority.', 400);

  const incidentId = await storage.nextIncidentId();
  const now = new Date().toISOString();
  const incident: Incident = {
    id: incidentId,
    title,
    description,
    category,
    severity,
    status: 'OPEN',
    affectedApplication: 'QBite – SVCE Smart Cafe',
    affectedService: service,
    environment: 'qbite-simulation',
    source: 'IT Service Desk Ticket Intake',
    reporter: actor,
    isDemo: true,
    syntheticTelemetry: {
      healthStatus: severity === 'CRITICAL' ? 'UNHEALTHY' : 'DEGRADED',
      httpCode: severity === 'CRITICAL' ? 503 : 500,
      note: 'Simulated ticket intake telemetry',
    },
    acknowledgedAt: null,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await storage.createIncident(incident);

  if (typeof body.diagnosticLogs === 'string' && body.diagnosticLogs.trim().length > 0) {
    const rawDiagnosticLogs = body.diagnosticLogs.slice(0, 120_000);
    const analyzed = analyzeDiagnosticLogs(rawDiagnosticLogs);
    await storage.addLog({
      id: newId('LOG'),
      incidentId,
      sourceName: 'ticket-intake.log',
      rawContent: rawDiagnosticLogs,
      parsedEntries: analyzed.parsedEntries,
      analysisSummary: analyzed.analysisSummary,
      entryCount: analyzed.parsedEntries.length,
      errorCount: analyzed.analysisSummary.errorCount + analyzed.analysisSummary.criticalCount,
      warningCount: analyzed.analysisSummary.warningCount,
      submittedBy: actor,
      createdAt: now,
    });
  }

  const baseTicket = createTicketForIncident({ incident, actor });
  const ticket: ITTicket = {
    ...baseTicket,
    priority,
    assignedTeam,
    assignedOperator,
  };
  await storage.upsertTicket(ticket);

  await appendAudit(
    storage,
    'INCIDENT_CREATED',
    actor,
    `Created incident ${incident.id} via Ticket Desk (${ticket.id}).`,
    incident.id,
    { ticketId: ticket.id, priority }
  );
  await appendAudit(
    storage,
    'TICKET_CREATED',
    actor,
    `Created IT ticket ${ticket.id} (${priority}, assigned to ${assignedTeam}).`,
    incident.id,
    { ticketId: ticket.id, assignedTeam }
  );

  return jsonResponse({ ticket, incident }, 201);
}

export async function handleUpdateTicket(
  storage: StorageAdapter,
  ticketId: string,
  request: Request
): Promise<Response> {
  const existing = await storage.getTicket(ticketId);
  if (!existing) return errorResponse(`Ticket ${ticketId} not found.`, 404, 'NOT_FOUND');

  const body = await parseJsonBody(request);
  if (!body) return errorResponse('Invalid JSON request body.', 400);

  const actor = cleanString(body.actor, 100) || DEFAULT_OPERATOR;
  const action = cleanString(body.action, 40).toUpperCase();
  const note = cleanString(body.note, 600);
  const now = new Date().toISOString();

  let nextStatus: TicketStatus = existing.status;
  let auditEvent: AuditEventType = 'TICKET_UPDATED';
  let activityAction = 'TICKET_UPDATED';
  let activityNote = note || 'Ticket properties updated by operator.';

  if (action === 'ESCALATE') {
    nextStatus = 'ESCALATED';
    auditEvent = 'TICKET_ESCALATED';
    activityAction = 'TICKET_ESCALATED';
    activityNote = note || 'Escalated ticket for senior engineering review.';
    await storage.updateIncident(existing.incidentId, { status: 'FAILED' });
  } else if (action === 'REOPEN') {
    nextStatus = 'REOPENED';
    auditEvent = 'TICKET_REOPENED';
    activityAction = 'TICKET_REOPENED';
    activityNote = note || 'Reopened ticket for additional investigation and verification.';
    await storage.updateIncident(existing.incidentId, { status: 'OPEN', resolvedAt: null });
  } else if (body.status) {
    const requestedStatus = String(body.status).toUpperCase() as TicketStatus;
    if (requestedStatus === 'RESOLVED' && existing.verificationResult !== 'VERIFIED') {
      return errorResponse(
        'Cannot mark ticket RESOLVED until independent verification has passed.',
        409,
        'VERIFICATION_REQUIRED'
      );
    }
    nextStatus = requestedStatus;
    activityNote = note || `Status changed from ${existing.status} to ${nextStatus}.`;
  }

  const nextPriority = body.priority ? (String(body.priority).toUpperCase() as TicketPriority) : existing.priority;
  if (!['P1', 'P2', 'P3', 'P4'].includes(nextPriority)) {
    return errorResponse('Invalid priority. Allowed: P1, P2, P3, P4.', 400);
  }

  const nextTeam = body.assignedTeam !== undefined ? cleanString(body.assignedTeam, 100) || existing.assignedTeam : existing.assignedTeam;
  const nextOperator =
    body.assignedOperator !== undefined ? cleanString(body.assignedOperator, 100) || existing.assignedOperator : existing.assignedOperator;

  const updated: ITTicket = {
    ...existing,
    priority: nextPriority,
    assignedTeam: nextTeam,
    assignedOperator: nextOperator,
    status: nextStatus,
    updatedAt: now,
    activityHistory: [
      ...existing.activityHistory,
      buildActivity({
        actor,
        action: activityAction,
        fromStatus: existing.status,
        toStatus: nextStatus,
        note: activityNote,
        timestamp: now,
      }),
    ],
  };

  await storage.upsertTicket(updated);
  await appendAudit(
    storage,
    auditEvent,
    actor,
    `${ticketId}: ${activityNote}`,
    existing.incidentId,
    { ticketId, priority: nextPriority, status: nextStatus, assignedTeam: nextTeam }
  );

  return jsonResponse({ ticket: updated });
}

export async function handleCancelExecution(
  storage: StorageAdapter,
  executionId: string,
  request: Request
): Promise<Response> {
  const exe = await storage.getExecution(executionId);
  if (!exe) return errorResponse(`Execution ${executionId} not found.`, 404, 'NOT_FOUND');

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_OPERATOR;
  const now = new Date().toISOString();

  await storage.updateExecution(executionId, {
    status: 'CANCELLED',
    cancelled: true,
    completedAt: now,
    executionLogs: [
      ...exe.executionLogs,
      {
        timestamp: now,
        stage: 'EXECUTION_CANCELLED',
        message: `[SIMULATED] Execution ${executionId} cancelled by ${actor}.`,
        level: 'ERROR',
      },
    ],
  });

  const incident = await storage.getIncident(exe.incidentId);
  if (incident) {
    await storage.updateIncident(incident.id, { status: 'INVESTIGATING', resolvedAt: null });
    await ensureTicketSynced(storage, incident, {
      actor,
      action: 'RUNBOOK_EXECUTION_CANCELLED',
      nextStatus: 'INVESTIGATING',
      note: `Operator cancelled simulated execution ${executionId}; ticket returned to INVESTIGATING.`,
      patch: {
        executionStatus: 'CANCELLED',
        verificationResult: 'FAILED',
        resolutionNotes: null,
      },
    });
  }

  await appendAudit(
    storage,
    'RUNBOOK_EXECUTION_CANCELLED',
    actor,
    `Cancelled simulated execution ${executionId} on ${exe.incidentId}.`,
    exe.incidentId,
    { executionId }
  );

  const updated = await storage.getExecution(executionId);
  return jsonResponse({ execution: updated });
}

export async function handleRollbackExecution(
  storage: StorageAdapter,
  executionId: string,
  request: Request
): Promise<Response> {
  const exe = await storage.getExecution(executionId);
  if (!exe) return errorResponse(`Execution ${executionId} not found.`, 404, 'NOT_FOUND');

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_OPERATOR;
  const now = new Date().toISOString();

  const updatedSteps = (exe.stepResults || []).map((s) => ({
    ...s,
    status: 'ROLLED_BACK' as const,
    resultSummary: `Rolled back simulated change on step ${s.order}.`,
  }));

  await storage.updateExecution(executionId, {
    status: 'ROLLED_BACK',
    rolledBack: true,
    stepResults: updatedSteps,
    completedAt: now,
    executionLogs: [
      ...exe.executionLogs,
      {
        timestamp: now,
        stage: 'RUNBOOK_ROLLED_BACK',
        message: `[SIMULATED] Rolled back ${executionId} actions per runbook rollback instructions.`,
        level: 'INFO',
      },
    ],
  });

  const incident = await storage.getIncident(exe.incidentId);
  if (incident) {
    await storage.updateIncident(incident.id, { status: 'FAILED', resolvedAt: null });
    await ensureTicketSynced(storage, incident, {
      actor,
      action: 'RUNBOOK_ROLLED_BACK',
      nextStatus: 'ESCALATED',
      note: `Rolled back simulated execution ${executionId}; escalated ticket for engineering follow-up.`,
      patch: {
        executionStatus: 'ROLLED_BACK',
        verificationResult: 'FAILED',
        resolutionNotes: null,
      },
    });
  }

  await appendAudit(
    storage,
    'RUNBOOK_ROLLED_BACK',
    actor,
    `Executed simulated rollback for ${executionId} on ${exe.incidentId}.`,
    exe.incidentId,
    { executionId }
  );

  const updated = await storage.getExecution(executionId);
  return jsonResponse({ execution: updated });
}

export async function handleRetryRecoveryPlan(
  storage: StorageAdapter,
  planId: string,
  request: Request
): Promise<Response> {
  const oldPlan = await storage.getRecoveryPlan(planId);
  if (!oldPlan) return errorResponse(`Recovery plan ${planId} not found.`, 404, 'NOT_FOUND');

  const incident = await storage.getIncident(oldPlan.incidentId);
  if (!incident) return errorResponse(`Incident ${oldPlan.incidentId} not found.`, 404, 'NOT_FOUND');

  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || DEFAULT_OPERATOR;

  const [investigations, runbook] = await Promise.all([
    storage.listInvestigations(incident.id),
    oldPlan.runbookId ? storage.getRunbook(oldPlan.runbookId) : Promise.resolve(null),
  ]);

  const retryPlan = await generateRecoveryPlan({
    incident,
    investigation: investigations[0] ?? null,
    preferredActionType: oldPlan.actionType,
    runbook,
  });
  await storage.addRecoveryPlan(retryPlan);

  const approval: ApprovalRecord = {
    id: newId('APR'),
    incidentId: incident.id,
    recoveryPlanId: retryPlan.id,
    requestedAction: retryPlan.actionName,
    riskLevel: retryPlan.riskLevel,
    planHashAtRequest: retryPlan.planHash,
    status: 'PENDING',
    requestedBy: 'NEXUS RECOVERY ORCHESTRATOR (Retry)',
    requestedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    decidedBy: null,
    decisionNote: null,
    decidedAt: null,
  };
  await storage.addApproval(approval);
  await storage.updateIncident(incident.id, { status: 'AWAITING_APPROVAL' });

  await ensureTicketSynced(storage, incident, {
    actor,
    action: 'RECOVERY_RETRY_QUEUED',
    nextStatus: 'AWAITING_APPROVAL',
    note: `Queued safe retry plan ${retryPlan.id} awaiting fresh human approval ${approval.id}.`,
    patch: {
      approvalStatus: 'PENDING',
      executionStatus: 'NOT_STARTED',
    },
  });

  await appendAudit(
    storage,
    'RECOVERY_PLAN_CREATED',
    actor,
    `Created retry recovery plan ${retryPlan.id} from ${planId}; queued approval ${approval.id}.`,
    incident.id,
    { previousPlanId: planId, recoveryPlanId: retryPlan.id, approvalId: approval.id }
  );

  return jsonResponse({ recoveryPlan: retryPlan, approval }, 201);
}

export async function handleTriggerLiveDemo(storage: StorageAdapter, request: Request): Promise<Response> {
  const body = (await parseJsonBody(request)) || {};
  const actor = cleanString(body.actor, 100) || 'Live Demo Operator (SVCE Student Order)';

  const incidentId = await storage.nextIncidentId();
  const now = new Date().toISOString();
  const demoLogs = [
    `${now} INFO [student-portal] Student S-4092 initiated cafeteria order #QB-LIVE-108 (2x Masala Dosa, 1x Cold Coffee)`,
    `${now} ERROR [order-api] POST /api/orders failed (HTTP 503): database write queue lock timeout after 3000ms`,
    `${now} CRITICAL [firebase-database] Simulated orders ledger write queue saturated (52 pending writes)`,
    `${now} ERROR [student-portal] Checkout confirmation failed with HTTP 503; student order blocked`,
  ].join('\n');

  const incident: Incident = {
    id: incidentId,
    title: 'Live Demo: Student order submission rejected with HTTP 503 on order-api & firebase-database',
    description:
      '[PS 2.1 Live Guided Demo] SVCE student attempted to submit a cafeteria lunch order via student-portal, triggering an order-api HTTP 503 write-queue failure.',
    category: 'DATABASE',
    severity: 'CRITICAL',
    status: 'OPEN',
    affectedApplication: 'QBite – SVCE Smart Cafe',
    affectedService: 'firebase-database',
    environment: 'qbite-simulation',
    source: 'PS 2.1 Live Student Order Simulator',
    reporter: actor,
    isDemo: true,
    syntheticTelemetry: {
      healthStatus: 'UNHEALTHY',
      httpCode: 503,
      cpuPercent: 78,
      memoryPercent: 71,
      responseTimeMs: 3480,
      errorRatePercent: 44.0,
      requestCount: 1520,
      poolState: 'WRITE QUEUE BLOCKED (52 pending)',
      note: 'Live Guided Demo Synthetic Order Failure',
    },
    acknowledgedAt: null,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  await storage.createIncident(incident);
  await storage.setEnvironmentMode('INCIDENT');

  const analyzed = analyzeDiagnosticLogs(demoLogs);
  const log: DiagnosticLogRecord = {
    id: newId('LOG'),
    incidentId,
    sourceName: 'qbite-live-student-order.log',
    rawContent: demoLogs,
    parsedEntries: analyzed.parsedEntries,
    analysisSummary: analyzed.analysisSummary,
    entryCount: analyzed.parsedEntries.length,
    errorCount: analyzed.analysisSummary.errorCount + analyzed.analysisSummary.criticalCount,
    warningCount: analyzed.analysisSummary.warningCount,
    submittedBy: actor,
    createdAt: now,
  };
  await storage.addLog(log);

  const ticket = createTicketForIncident({ incident, actor: 'NEXUS Ticket Automator' });
  await storage.upsertTicket(ticket);

  await appendAudit(
    storage,
    'LIVE_DEMO_TRIGGERED',
    actor,
    `Triggered Live Incident Demo ${incidentId} (Student Order -> order-api 503) and auto-created ticket ${ticket.id}.`,
    incidentId,
    { ticketId: ticket.id, service: incident.affectedService }
  );
  await appendAudit(
    storage,
    'TICKET_CREATED',
    'NEXUS Ticket Automator',
    `Auto-created IT ticket ${ticket.id} (${ticket.priority}) for Live Demo incident ${incidentId}.`,
    incidentId,
    { ticketId: ticket.id }
  );

  return jsonResponse({ incident, log, ticket }, 201);
}

export async function handleScorecard(storage: StorageAdapter): Promise<Response> {
  const [incidents, triageResults, approvals, executions, tickets, runbooks] = await Promise.all([
    storage.listIncidents(),
    storage.listTriageResults(),
    storage.listApprovals(),
    storage.listExecutions(),
    storage.listTickets(),
    storage.listRunbooks(),
  ]);

  const triagedIncidentIds = new Set(triageResults.map((t) => t.incidentId));
  const evaluatedCases = incidents.filter((i) => triagedIncidentIds.has(i.id));
  const correctMatches = evaluatedCases.filter((inc) => {
    const tri = triageResults.find((t) => t.incidentId === inc.id);
    if (!tri?.recommendedRunbookId) return false;
    return runbooks.some((r) => r.id === tri.recommendedRunbookId);
  }).length;

  const approvedRecoveries = approvals.filter((a) => a.status === 'APPROVED').length;
  const successfulRecoveries = executions.filter((e) => e.status === 'SUCCESS').length;
  const failedRecoveries = executions.filter((e) => e.status === 'FAILED' || e.status === 'PARTIAL_SUCCESS').length;
  const verifiedResolutions = executions.filter((e) => e.verification.passed).length;

  const triageDeltas = triageResults
    .map((tri) => {
      const inc = incidents.find((i) => i.id === tri.incidentId);
      if (!inc) return null;
      return Math.max(0.2, (new Date(tri.createdAt).getTime() - new Date(inc.createdAt).getTime()) / 60000);
    })
    .filter((n): n is number => n !== null);

  const avgSimulatedTriageMinutes =
    triageDeltas.length > 0
      ? Number((triageDeltas.reduce((s, v) => s + v, 0) / triageDeltas.length).toFixed(1))
      : 0;

  const resolvedIncidents = incidents.filter((i) => i.resolvedAt);
  const avgSimulatedResolutionMinutes =
    resolvedIncidents.length > 0
      ? Number(
          (
            resolvedIncidents.reduce(
              (s, i) => s + Math.max(1, (new Date(i.resolvedAt!).getTime() - new Date(i.createdAt).getTime()) / 60000),
              0
            ) / resolvedIncidents.length
          ).toFixed(1)
        )
      : 0;

  const ticketsAwaitingAction = tickets.filter(
    (t) => t.status !== 'RESOLVED' && t.status !== 'REJECTED'
  ).length;

  const statusMap = new Map<string, number>();
  for (const t of tickets) {
    statusMap.set(t.status, (statusMap.get(t.status) || 0) + 1);
  }
  const ticketsByStatus = Array.from(statusMap.entries()).map(([status, count]) => ({ status, count }));

  const rbCounts = new Map<string, number>();
  for (const t of tickets) {
    if (t.selectedRunbookId) {
      rbCounts.set(t.selectedRunbookId, (rbCounts.get(t.selectedRunbookId) || 0) + 1);
    }
  }
  const runbookCoverage = runbooks.map((r) => ({
    runbookId: r.id,
    name: r.name,
    matchedCount: rbCounts.get(r.id) || 0,
  }));

  const scorecard: ScorecardMetrics = {
    syntheticBanner:
      'SIMULATED / CALCULATED FROM DEMONSTRATION DATA — Metrics reflect synthetic incidents, simulated triage runs, and sandbox executions.',
    totalIncidentsReceived: incidents.length,
    automaticallyClassifiedIncidents: triagedIncidentIds.size,
    correctRunbookMatches: correctMatches,
    evaluatedRunbookCases: evaluatedCases.length,
    approvedRecoveries,
    successfulRecoveries,
    failedRecoveries,
    verifiedResolutions,
    avgSimulatedTriageMinutes,
    avgSimulatedResolutionMinutes,
    ticketsAwaitingAction,
    ticketsByStatus,
    runbookCoverage,
  };

  return jsonResponse({ scorecard });
}

export async function syncWorkflowTicketHooks(params: {
  storage: StorageAdapter;
  incident: Incident;
  actor: string;
  action: string;
  note: string;
  nextStatus?: TicketStatus;
  patch?: Partial<ITTicket>;
}): Promise<ITTicket> {
  return ensureTicketSynced(params.storage, params.incident, {
    actor: params.actor,
    action: params.action,
    note: params.note,
    nextStatus: params.nextStatus,
    patch: params.patch,
  });
}

export function ticketIdPreview(incidentId: string): string {
  return ticketIdForIncident(incidentId);
}
