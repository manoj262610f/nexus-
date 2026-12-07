import {
  handleAddNote,
  handleAiHealth,
  handleAnalytics,
  handleAnalyticsCsv,
  handleApproveOrReject,
  handleAuditLogs,
  handleCopilotQuestion,
  handleCreateIncident,
  handleCreateRecoveryPlan,
  handleDashboardSummary,
  handleDeleteIncident,
  handleEnterpriseSnapshot,
  handleExecuteRecovery,
  handleGetAnalysis,
  handleGetIncident,
  handleGetIntegrationStatus,
  handleGetRecoveryCenter,
  handleHealth,
  handleInjectQBiteScenario,
  handleInvestigate,
  handleListIncidents,
  handleListScenarios,
  handleRequestMoreEvidence,
  handleResetAllQBite,
  handleResetQBiteScenario,
  handleResetScenario,
  handleSetEnvironmentMode,
  handleSetIntegrationMode,
  handleSimulateFault,
  handleSubmitLogs,
  handleTestIntegration,
  handleUpdateIncident,
} from './handlers/api';
import {
  handleAutoProcessTriage,
  handleCancelExecution,
  handleCreateTicket,
  handleDeleteRunbook,
  handleGetTicket,
  handleImportSyntheticAlert,
  handleListRunbooks,
  handleListTickets,
  handleListTriage,
  handleRecommendRunbook,
  handleRetryRecoveryPlan,
  handleRollbackExecution,
  handleRunTriage,
  handleSaveRunbook,
  handleScorecard,
  handleTriggerLiveDemo,
  handleUpdateTicket,
} from './handlers/ps21';
import {
  handleIngestQBiteEvent,
  handleListQBiteEvents,
  handleOptionsQBiteEvents,
} from './handlers/qbite-events';
import { cleanString, errorResponse, jsonResponse, parseJsonBody } from './middleware/validation';
import { FirestoreAdapterAuthError, FirestoreSchemaValidationError } from './services/firestore-adapter';
import type { StorageAdapter } from './services/storage';
import type { WorkerEnv } from './types/env';

export async function handleApiRequest(
  request: Request,
  storage: StorageAdapter,
  env: WorkerEnv,
  runtimeLabel = 'Cloudflare Workers'
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  try {
    if (method === 'GET' && path === '/api/v1/health') {
      return await handleHealth(storage, env, runtimeLabel, request);
    }

    if ((method === 'GET' || method === 'POST') && path === '/api/v1/ai/health') {
      return await handleAiHealth(env, request);
    }

    if (path === '/api/v1/qbite/events') {
      if (method === 'OPTIONS') return await handleOptionsQBiteEvents(env, request);
      if (method === 'POST') return await handleIngestQBiteEvent(storage, env, request);
      if (method === 'GET') return await handleListQBiteEvents(storage, env, request, url);
    }

    await storage.ensureInitialized();

    if (method === 'GET' && path === '/api/v1/enterprise') {
      return await handleEnterpriseSnapshot(storage, env);
    }

    if (method === 'POST' && path === '/api/v1/enterprise/environment-mode') {
      return await handleSetEnvironmentMode(storage, request);
    }

    if (method === 'GET' && path === '/api/v1/scenarios') {
      return await handleListScenarios(storage);
    }

    const scenarioResetMatch = path.match(/^\/api\/v1\/scenarios\/([A-Za-z0-9_-]+)\/reset$/);
    if (scenarioResetMatch && method === 'POST') {
      const scenarioId = decodeURIComponent(scenarioResetMatch[1]);
      return await handleResetScenario(storage, scenarioId, request);
    }

    const qbiteInjectMatch = path.match(/^\/api\/v1\/qbite\/inject\/([A-Za-z0-9_-]+)$/);
    if (qbiteInjectMatch && method === 'POST') {
      return await handleInjectQBiteScenario(storage, decodeURIComponent(qbiteInjectMatch[1]), request);
    }

    if (method === 'POST' && path === '/api/v1/qbite/reset-all') {
      return await handleResetAllQBite(storage, request);
    }

    const qbiteResetMatch = path.match(/^\/api\/v1\/qbite\/reset\/([A-Za-z0-9_-]+)$/);
    if (qbiteResetMatch && method === 'POST') {
      return await handleResetQBiteScenario(storage, decodeURIComponent(qbiteResetMatch[1]), request);
    }

    if (method === 'GET' && path === '/api/v1/integration/status') {
      return await handleGetIntegrationStatus(storage, env);
    }

    if (method === 'POST' && path === '/api/v1/integration/mode') {
      return await handleSetIntegrationMode(storage, env, request);
    }

    if (method === 'POST' && path === '/api/v1/integration/test') {
      return await handleTestIntegration(storage, env, request);
    }

    if (method === 'GET' && path === '/api/v1/dashboard/summary') {
      return await handleDashboardSummary(storage, env);
    }

    if (method === 'GET' && path === '/api/v1/incidents') {
      return await handleListIncidents(storage, url);
    }

    if (method === 'POST' && path === '/api/v1/incidents') {
      return await handleCreateIncident(storage, request);
    }

    // PS 2.1 Alerts, Triage, Runbooks, Tickets, Scorecard, Live Demo
    if (method === 'POST' && path === '/api/v1/alerts/import') {
      return await handleImportSyntheticAlert(storage, env, request);
    }

    if (method === 'GET' && path === '/api/v1/triage') {
      return await handleListTriage(storage, url);
    }

    if (method === 'POST' && path === '/api/v1/triage/auto-process') {
      return await handleAutoProcessTriage(storage, env, request);
    }

    if (method === 'GET' && path === '/api/v1/runbooks') {
      return await handleListRunbooks(storage);
    }

    if (method === 'POST' && path === '/api/v1/runbooks') {
      return await handleSaveRunbook(storage, request);
    }

    const runbookMatch = path.match(/^\/api\/v1\/runbooks\/([A-Za-z0-9_-]+)$/);
    if (runbookMatch) {
      const runbookId = decodeURIComponent(runbookMatch[1]);
      if (method === 'PATCH') return await handleSaveRunbook(storage, request, runbookId);
      if (method === 'DELETE') return await handleDeleteRunbook(storage, runbookId, request);
    }

    if (method === 'GET' && path === '/api/v1/tickets') {
      return await handleListTickets(storage, url);
    }

    if (method === 'POST' && path === '/api/v1/tickets') {
      return await handleCreateTicket(storage, request);
    }

    const ticketMatch = path.match(/^\/api\/v1\/tickets\/([A-Za-z0-9_-]+)$/);
    if (ticketMatch) {
      const ticketId = decodeURIComponent(ticketMatch[1]);
      if (method === 'GET') return await handleGetTicket(storage, ticketId);
      if (method === 'PATCH') return await handleUpdateTicket(storage, ticketId, request);
    }

    if (method === 'POST' && path === '/api/v1/demo/live-qbite-incident') {
      return await handleTriggerLiveDemo(storage, request);
    }

    if (method === 'POST' && path === '/api/v1/simulation/fault') {
      return await handleSimulateFault(storage, request);
    }

    if (method === 'GET' && path === '/api/v1/scorecard') {
      return await handleScorecard(storage);
    }

    const exeActionMatch = path.match(/^\/api\/v1\/executions\/([A-Za-z0-9_-]+)\/(cancel|rollback)$/);
    if (exeActionMatch && method === 'POST') {
      const exeId = decodeURIComponent(exeActionMatch[1]);
      if (exeActionMatch[2] === 'cancel') return await handleCancelExecution(storage, exeId, request);
      return await handleRollbackExecution(storage, exeId, request);
    }

    const retryPlanMatch = path.match(/^\/api\/v1\/recovery-plans\/([A-Za-z0-9_-]+)\/retry$/);
    if (retryPlanMatch && method === 'POST') {
      return await handleRetryRecoveryPlan(storage, decodeURIComponent(retryPlanMatch[1]), request);
    }

    if (method === 'GET' && path === '/api/v1/logs') {
      const incidentId = url.searchParams.get('incidentId') || undefined;
      const logs = await storage.listLogs(incidentId);
      return jsonResponse({ logs });
    }

    if (method === 'GET' && path === '/api/v1/approvals') {
      const approvals = await storage.listApprovals();
      const [incidents, plans] = await Promise.all([storage.listIncidents(), storage.listRecoveryPlans()]);
      const incMap = new Map(incidents.map((i) => [i.id, i]));
      const planMap = new Map(plans.map((p) => [p.id, p]));
      return jsonResponse({
        approvals: approvals.map((a) => ({
          ...a,
          incidentTitle: incMap.get(a.incidentId)?.title || a.incidentId,
          severity: incMap.get(a.incidentId)?.severity || 'MEDIUM',
          plan: planMap.get(a.recoveryPlanId) || null,
        })),
      });
    }

    if (method === 'GET' && path === '/api/v1/recovery-center') {
      return await handleGetRecoveryCenter(storage);
    }

    if (method === 'GET' && path === '/api/v1/audit') {
      return await handleAuditLogs(storage, url);
    }

    if (method === 'GET' && path === '/api/v1/analytics') {
      return await handleAnalytics(storage, url);
    }

    if (method === 'GET' && path === '/api/v1/analytics/export.csv') {
      return await handleAnalyticsCsv(storage, url);
    }

    if (method === 'POST' && path === '/api/v1/demo/reset') {
      const body = (await parseJsonBody(request)) || {};
      const actor = cleanString(body.actor, 100) || 'Alex Rivera (Demo SRE Lead)';
      await storage.resetDemoData(actor);
      return jsonResponse({ ok: true, message: 'Demo data reset to baseline synthetic scenarios.' });
    }

    // Parameterized routes under /api/v1/incidents/:id...
    const incSubMatch = path.match(
      /^\/api\/v1\/incidents\/([A-Za-z0-9_-]+)(?:\/(notes|logs|triage|runbook-recommendation|investigate|analysis|copilot|recovery-plan|execute|audit))?$/
    );
    if (incSubMatch) {
      const id = decodeURIComponent(incSubMatch[1]);
      const action = incSubMatch[2];

      if (!action && method === 'GET') return await handleGetIncident(storage, id);
      if (!action && method === 'PATCH') return await handleUpdateIncident(storage, id, request);
      if (!action && method === 'DELETE') return await handleDeleteIncident(storage, id, request);
      if (action === 'notes' && method === 'POST') return await handleAddNote(storage, id, request);
      if (action === 'logs' && method === 'POST') return await handleSubmitLogs(storage, id, request);
      if (action === 'triage' && method === 'POST') return await handleRunTriage(storage, env, id, request);
      if (action === 'runbook-recommendation' && method === 'GET') return await handleRecommendRunbook(storage, id);
      if (action === 'investigate' && method === 'POST') return await handleInvestigate(storage, env, id, request);
      if (action === 'analysis' && method === 'GET') return await handleGetAnalysis(storage, id);
      if (action === 'copilot' && method === 'POST') return await handleCopilotQuestion(storage, env, id, request);
      if (action === 'recovery-plan' && method === 'POST') return await handleCreateRecoveryPlan(storage, id, request);
      if (action === 'execute' && method === 'POST') return await handleExecuteRecovery(storage, id, request);
      if (action === 'audit' && method === 'GET') {
        const incident = await storage.getIncident(id);
        if (!incident) return errorResponse(`Incident ${id} not found.`, 404, 'NOT_FOUND');
        const auditLogs = await storage.listAuditLogs(id);
        return jsonResponse({ auditLogs });
      }
    }

    // Parameterized routes under /api/v1/approvals/:id/(approve|reject|request-evidence)
    const aprMatch = path.match(/^\/api\/v1\/approvals\/([A-Za-z0-9_-]+)\/(approve|reject|request-evidence)$/);
    if (aprMatch && method === 'POST') {
      const approvalId = decodeURIComponent(aprMatch[1]);
      if (aprMatch[2] === 'request-evidence') {
        return await handleRequestMoreEvidence(storage, approvalId, request);
      }
      const decision = aprMatch[2] === 'approve' ? 'APPROVED' : 'REJECTED';
      return await handleApproveOrReject(storage, approvalId, decision, request);
    }

    return errorResponse(`Route ${method} ${path} not found.`, 404, 'NOT_FOUND');
  } catch (err) {
    if (err instanceof FirestoreAdapterAuthError || err instanceof FirestoreSchemaValidationError) {
      return errorResponse(err.message, err.status, err.code);
    }
    console.error('[NEXUS API Error]', err instanceof Error ? err.message : 'Unknown error');
    return errorResponse('Internal server error while processing request.', 500, 'INTERNAL_ERROR');
  }
}
