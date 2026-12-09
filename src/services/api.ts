import type {
  AITriageResult,
  AiDiagnosticsReport,
  ApiResponse,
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
  InvestigationRecord,
  InvestigationReport,
  LiveDemoTriggerResult,
  QBiteIntegrationMode,
  QBiteOperationalEventRecord,
  RecoveryActionType,
  RecoveryPlan,
  RiskLevel,
  RunbookRecommendation,
  RunbookRecord,
  ScorecardMetrics,
  SimulatedFaultResult,
  SimulatedFaultType,
  SimulationEnvironmentMode,
  SimulationStreamEvent,
  SymptomCauseLink,
  SyntheticTelemetrySnapshot,
  TicketPriority,
  TicketStatus,
} from '../types/nexus';
import { auth, firebaseMetadata } from '../firebase/config';
import { diagnoseFirebaseIdTokenClaims } from '../firebase/tokenClaimsDiagnostic';
import { getOperatingMode } from '../context/OperatingModeContext';
import type { DemoLogFilterParams } from '../demo/demoLogEngine';
import { demoProvider } from '../demo/demoProvider';
import { ApiError } from './apiError';
import { applyFirebaseAuthHeader, buildNonJsonApiError, resolveLiveNexusApiBase } from './apiTransport';

export { ApiError };

const RAW_NEXUS_API_BASE = (
  (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_NEXUS_API_BASE_URL || ''
)
  .trim()
  .replace(/\/+$/, '');

export function resolveNexusApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const baseUrl = resolveLiveNexusApiBase(RAW_NEXUS_API_BASE);
  if (!baseUrl) return path;
  return `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

async function resolveCurrentUserIdToken(forceRefresh = false): Promise<string | null> {
  try {
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady();
    }
    if (!auth.currentUser) return null;
    let idToken = await auth.currentUser.getIdToken(forceRefresh);
    if (!forceRefresh && idToken) {
      const diag = diagnoseFirebaseIdTokenClaims(idToken, {
        expectedProjectId: firebaseMetadata.projectId,
      });
      const nowSec = Math.floor(Date.now() / 1000);
      const expiresSoon = diag.exp === null || diag.exp <= nowSec + 60;
      if (!diag.notExpired || expiresSoon) {
        idToken = await auth.currentUser.getIdToken(true);
      }
    }
    return idToken || null;
  } catch {
    return null;
  }
}

async function fetchWithFirebaseAuth(
  targetUrl: string,
  baseHeaders: Record<string, string>,
  options?: RequestInit
): Promise<Response> {
  const idToken = await resolveCurrentUserIdToken(false);
  const headers = idToken ? applyFirebaseAuthHeader(baseHeaders, idToken, targetUrl) : baseHeaders;
  const res = await fetch(targetUrl, {
    ...options,
    headers,
  });

  if (res.status === 401 && auth.currentUser) {
    const refreshedToken = await resolveCurrentUserIdToken(true);
    if (refreshedToken && refreshedToken !== idToken) {
      const retryHeaders = applyFirebaseAuthHeader(baseHeaders, refreshedToken, targetUrl);
      return fetch(targetUrl, {
        ...options,
        headers: retryHeaders,
      });
    }
  }

  return res;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const targetUrl = resolveNexusApiUrl(url);
  if (getOperatingMode() === 'DEMO') {
    throw new ApiError(
      `External network/Firestore request (${url}) blocked while DEMO MODE is active.`,
      403,
      'DEMO_MODE_ISOLATED'
    );
  }

  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) || {}),
  };

  let res: Response;
  try {
    res = await fetchWithFirebaseAuth(targetUrl, baseHeaders, options);
  } catch (err) {
    throw new ApiError(
      err instanceof Error ? `Network error reaching API: ${err.message}` : 'Network error reaching API.',
      0,
      'NETWORK_ERROR'
    );
  }

  const text = await res.text();
  if (!text || !text.trim()) {
    throw new ApiError(`Server returned an empty response (${res.status}).`, res.status || 502, 'EMPTY_RESPONSE');
  }

  let data: Record<string, unknown>;
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected JSON object');
    }
    data = parsed as Record<string, unknown>;
  } catch {
    throw buildNonJsonApiError(res.status, text, url);
  }

  if (!res.ok || data.success === false) {
    const errObj = data.error as { message?: string; code?: string } | undefined;
    throw new ApiError(errObj?.message || `Request failed (${res.status})`, res.status || 502, errObj?.code || 'API_ERROR');
  }
  return data as T;
}

async function requestText(url: string): Promise<string> {
  const targetUrl = resolveNexusApiUrl(url);
  if (getOperatingMode() === 'DEMO') {
    throw new ApiError(
      `External network/Firestore request (${url}) blocked while DEMO MODE is active.`,
      403,
      'DEMO_MODE_ISOLATED'
    );
  }
  let res: Response;
  try {
    res = await fetchWithFirebaseAuth(targetUrl, {});
  } catch (err) {
    throw new ApiError(
      err instanceof Error ? `Network error reaching API: ${err.message}` : 'Network error reaching API.',
      0,
      'NETWORK_ERROR'
    );
  }
  const text = await res.text();
  if (!res.ok) {
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string; code?: string } };
      if (parsed?.error?.message) {
        throw new ApiError(parsed.error.message, res.status || 502, parsed.error.code || 'API_ERROR');
      }
    } catch (parseErr) {
      if (parseErr instanceof ApiError) throw parseErr;
    }
    throw buildNonJsonApiError(res.status, text, url);
  }
  return text;
}

function unwrapEnvelope<T>(payload: unknown): T {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ApiError('Unexpected API response format.', 502, 'INVALID_RESPONSE_CONTRACT');
  }
  const env = payload as ApiResponse<T>;
  if (env.success !== true || env.data === null || env.data === undefined) {
    throw new ApiError(
      env.error?.message || 'API response indicated failure without error details.',
      502,
      env.error?.code || 'INVALID_RESPONSE_CONTRACT'
    );
  }
  return env.data;
}

function validateAndNormalizeInvestigation(
  rawInvestigation: unknown,
  rawReportFallback?: unknown,
  expectedIncidentId?: string
): InvestigationRecord {
  if (!rawInvestigation || typeof rawInvestigation !== 'object' || Array.isArray(rawInvestigation)) {
    throw new ApiError(
      'Invalid investigation response: missing investigation record.',
      502,
      'INVALID_RESPONSE_CONTRACT'
    );
  }
  const inv = rawInvestigation as Record<string, unknown>;
  const rawReport = (inv.report && typeof inv.report === 'object' ? inv.report : rawReportFallback) as
    | Record<string, unknown>
    | undefined;

  if (!rawReport || typeof rawReport !== 'object' || Array.isArray(rawReport)) {
    throw new ApiError(
      'Invalid investigation response: missing report object.',
      502,
      'INVALID_RESPONSE_CONTRACT'
    );
  }

  const primaryRootCause =
    typeof rawReport.primaryRootCause === 'string' && rawReport.primaryRootCause.trim()
      ? rawReport.primaryRootCause
      : 'Unconfirmed Root Cause';
  const incidentSummary =
    typeof rawReport.incidentSummary === 'string' && rawReport.incidentSummary.trim()
      ? rawReport.incidentSummary
      : 'Investigation report summary pending verification.';

  if (typeof rawReport.primaryRootCause !== 'string' || typeof rawReport.incidentSummary !== 'string') {
    throw new ApiError(
      'Invalid investigation response: report is missing required root-cause fields.',
      502,
      'INVALID_RESPONSE_CONTRACT'
    );
  }

  const incidentId = String(rawReport.incidentId || inv.incidentId || expectedIncidentId || '');
  if (expectedIncidentId && incidentId && incidentId.toUpperCase() !== expectedIncidentId.toUpperCase()) {
    throw new ApiError(
      `Investigation report incident mismatch (expected ${expectedIncidentId}, got ${incidentId}).`,
      502,
      'INCIDENT_MISMATCH'
    );
  }

  const normalizedReport: InvestigationReport = {
    incidentId: incidentId || expectedIncidentId || '',
    incidentSummary,
    evidenceSufficiency:
      rawReport.evidenceSufficiency === 'SUFFICIENT' ||
      rawReport.evidenceSufficiency === 'PARTIAL' ||
      rawReport.evidenceSufficiency === 'INSUFFICIENT'
        ? rawReport.evidenceSufficiency
        : 'PARTIAL',
    observedEvidence: Array.isArray(rawReport.observedEvidence) ? rawReport.observedEvidence.map(String) : [],
    evidenceReferences: Array.isArray(rawReport.evidenceReferences) ? rawReport.evidenceReferences.map(String) : [],
    hypotheses: Array.isArray(rawReport.hypotheses)
      ? rawReport.hypotheses.map((h: Record<string, unknown>, idx: number) => ({
          id: String(h?.id || `HYP-${idx + 1}`),
          title: String(h?.title || 'Unconfirmed Hypothesis'),
          explanation: String(h?.explanation || ''),
          confidenceLabel: (h?.confidenceLabel as InvestigationReport['hypotheses'][number]['confidenceLabel']) || 'LOW',
          confidencePercent: typeof h?.confidencePercent === 'number' ? h.confidencePercent : null,
          confidenceRationale: String(h?.confidenceRationale || ''),
          supportingEvidence: Array.isArray(h?.supportingEvidence) ? h.supportingEvidence.map(String) : [],
          contradictingEvidence: Array.isArray(h?.contradictingEvidence) ? h.contradictingEvidence.map(String) : [],
          affectedComponents: Array.isArray(h?.affectedComponents)
            ? (h.affectedComponents as InvestigationReport['implicatedComponents'])
            : [],
          contributingFactors: Array.isArray(h?.contributingFactors) ? h.contributingFactors.map(String) : [],
          additionalEvidenceNeeded: Array.isArray(h?.additionalEvidenceNeeded)
            ? h.additionalEvidenceNeeded.map(String)
            : [],
        }))
      : [],
    primaryRootCause,
    rootCauseExplanation: String(rawReport.rootCauseExplanation || ''),
    confidenceEstimate: String(rawReport.confidenceEstimate || 'Unconfirmed'),
    supportingEvidence: Array.isArray(rawReport.supportingEvidence) ? rawReport.supportingEvidence.map(String) : [],
    contradictingEvidence: Array.isArray(rawReport.contradictingEvidence)
      ? rawReport.contradictingEvidence.map(String)
      : [],
    missingInformation: Array.isArray(rawReport.missingInformation) ? rawReport.missingInformation.map(String) : [],
    recommendedDiagnosticSteps: Array.isArray(rawReport.recommendedDiagnosticSteps)
      ? rawReport.recommendedDiagnosticSteps.map(String)
      : [],
    recommendedRecoveryActions: Array.isArray(rawReport.recommendedRecoveryActions)
      ? (rawReport.recommendedRecoveryActions as InvestigationReport['recommendedRecoveryActions'])
      : [],
    implicatedComponents: Array.isArray(rawReport.implicatedComponents)
      ? (rawReport.implicatedComponents as InvestigationReport['implicatedComponents'])
      : [],
    componentProofStatus:
      rawReport.componentProofStatus && typeof rawReport.componentProofStatus === 'object'
        ? (rawReport.componentProofStatus as InvestigationReport['componentProofStatus'])
        : {
            User: 'NO_EVIDENCE',
            Application: 'NO_EVIDENCE',
            API: 'NO_EVIDENCE',
            Database: 'NO_EVIDENCE',
            Infrastructure: 'NO_EVIDENCE',
          },
    symptomCauseLinks: Array.isArray(rawReport.symptomCauseLinks)
      ? (rawReport.symptomCauseLinks as SymptomCauseLink[])
      : [],
    businessImpact: typeof rawReport.businessImpact === 'string' ? rawReport.businessImpact : undefined,
    verificationCriteria: Array.isArray(rawReport.verificationCriteria)
      ? rawReport.verificationCriteria.map(String)
      : [],
    requiresHumanApproval: rawReport.requiresHumanApproval !== false,
  };

  return {
    id: String(inv.id || `INV-${Date.now()}`),
    incidentId: incidentId || expectedIncidentId || '',
    provider: inv.provider === 'GEMINI' ? 'GEMINI' : 'DEMO_DETERMINISTIC',
    engineName: String(
      inv.engineName || (inv.provider === 'GEMINI' ? 'GEMINI AI' : 'DETERMINISTIC DEMO ANALYZER')
    ),
    modelName: String(inv.modelName || 'unknown'),
    status: (inv.status as InvestigationRecord['status']) || 'COMPLETED',
    apiStatus: (inv.apiStatus as InvestigationRecord['apiStatus']) || (inv.provider === 'GEMINI' ? 'SUCCESS' : 'DEMO_FALLBACK'),
    apiStatusDetail: String(inv.apiStatusDetail || ''),
    fallbackUsed: Boolean(inv.fallbackUsed),
    logsAnalyzedCount: typeof inv.logsAnalyzedCount === 'number' ? inv.logsAnalyzedCount : 0,
    logBundlesCount: typeof inv.logBundlesCount === 'number' ? inv.logBundlesCount : 0,
    evidenceCompleteness: normalizedReport.evidenceSufficiency,
    stages: Array.isArray(inv.stages) ? (inv.stages as InvestigationRecord['stages']) : [],
    report: normalizedReport,
    createdAt: String(inv.createdAt || new Date().toISOString()),
  };
}

export interface RankedRecoveryOptionDto {
  rank: number;
  actionType: RecoveryActionType;
  actionName: string;
  description: string;
  expectedOutcome: string;
  riskLevel: RiskLevel;
  suitabilityReason: string;
  preconditions: string[];
  verificationCriteria: string[];
  rollbackRecommendation: string;
}

export interface AnalyticsResponse {
  totals: {
    incidentVolume: number;
    mttaMinutes: number;
    mttrMinutes: number;
    successfulRecoveries: number;
    failedRecoveries: number;
    approvalTurnaroundMinutes: number;
    pendingApprovals: number;
  };
  severityBreakdown: { name: IncidentSeverity; count: number }[];
  categoryBreakdown: { name: string; count: number }[];
  recurringServices: { service: string; count: number }[];
  approvalBreakdown?: { name: string; count: number }[];
  verificationBreakdown?: { name: string; count: number }[];
  investigationBreakdown?: { name: string; count: number }[];
  incidents: Incident[];
}

export const liveNexusApi = {
  getHealth: () => requestJson<HealthCheckReport>('/api/v1/health'),

  probeAiHealth: () =>
    requestJson<{ aiDiagnostics: AiDiagnosticsReport; gemini: HealthCheckReport['gemini'] }>(
      '/api/v1/ai/health',
      { method: 'POST' }
    ),

  getEnterprise: () => requestJson<{ enterprise: EnterpriseSnapshot }>('/api/v1/enterprise'),

  setEnvironmentMode: (mode: SimulationEnvironmentMode, actor: string) =>
    requestJson<{ environmentMode: SimulationEnvironmentMode; enterprise: EnterpriseSnapshot }>(
      '/api/v1/enterprise/environment-mode',
      {
        method: 'POST',
        body: JSON.stringify({ mode, actor }),
      }
    ),

  listScenarios: () =>
    requestJson<{ scenarios: (DemoScenario & { incident: Incident | null })[] }>('/api/v1/scenarios'),

  resetScenario: (scenarioId: string, actor: string) =>
    requestJson<{ ok: boolean; incident: Incident | null; enterprise: EnterpriseSnapshot; message: string }>(
      `/api/v1/scenarios/${encodeURIComponent(scenarioId)}/reset`,
      {
        method: 'POST',
        body: JSON.stringify({ actor }),
      }
    ),

  injectQBiteScenario: (scenarioId: string, actor: string) =>
    requestJson<{
      ok: boolean;
      incident: Incident | null;
      scenario: DemoScenario;
      enterprise: EnterpriseSnapshot;
      message: string;
    }>(`/api/v1/qbite/inject/${encodeURIComponent(scenarioId)}`, {
      method: 'POST',
      body: JSON.stringify({ actor }),
    }),

  resetQBiteScenario: (scenarioId: string, actor: string) =>
    requestJson<{ ok: boolean; incident: Incident | null; enterprise: EnterpriseSnapshot; message: string }>(
      `/api/v1/qbite/reset/${encodeURIComponent(scenarioId)}`,
      {
        method: 'POST',
        body: JSON.stringify({ actor }),
      }
    ),

  resetAllQBite: (actor: string) =>
    requestJson<{ ok: boolean; enterprise: EnterpriseSnapshot; message: string }>('/api/v1/qbite/reset-all', {
      method: 'POST',
      body: JSON.stringify({ actor }),
    }),

  getIntegrationStatus: () => requestJson<{ integration: IntegrationStatusReport }>('/api/v1/integration/status'),

  listQBiteEvents: (limit = 25) =>
    requestJson<{ events: QBiteOperationalEventRecord[]; total: number }>(
      `/api/v1/qbite/events?limit=${encodeURIComponent(String(limit))}`
    ),

  setIntegrationMode: (mode: QBiteIntegrationMode, actor: string) =>
    requestJson<{
      switched: boolean;
      activeMode: QBiteIntegrationMode;
      message: string;
      integration: IntegrationStatusReport;
    }>('/api/v1/integration/mode', {
      method: 'POST',
      body: JSON.stringify({ mode, actor }),
    }),

  testIntegration: (actor: string) =>
    requestJson<{
      ok: boolean;
      checks: unknown[];
      liveProbes?: { checkName: string; ok: boolean; detail: string; simulated: boolean }[];
      liveDiagnostics?: IntegrationStatusReport['liveDiagnostics'];
      integration: IntegrationStatusReport;
    }>('/api/v1/integration/test', {
      method: 'POST',
      body: JSON.stringify({ actor }),
    }),

  getDashboardSummary: async (): Promise<DashboardSummary> => {
    const summary = await requestJson<DashboardSummary>('/api/v1/dashboard/summary');
    return {
      ...summary,
      activeInvestigations: Array.isArray(summary.activeInvestigations)
        ? summary.activeInvestigations
            .map((inv) => {
              try {
                const norm = validateAndNormalizeInvestigation(inv, undefined, inv.incidentId);
                return { ...norm, incidentTitle: inv.incidentTitle || norm.incidentId };
              } catch {
                return null;
              }
            })
            .filter((x): x is DashboardSummary['activeInvestigations'][number] => x !== null)
        : [],
    };
  },

  listIncidents: (params?: {
    search?: string;
    severity?: string;
    category?: string;
    status?: string;
    service?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
  }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.severity && params.severity !== 'ALL') qs.set('severity', params.severity);
    if (params?.category && params.category !== 'ALL') qs.set('category', params.category);
    if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
    if (params?.service && params.service !== 'ALL') qs.set('service', params.service);
    if (params?.sortBy) qs.set('sortBy', params.sortBy);
    if (params?.sortDir) qs.set('sortDir', params.sortDir);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ incidents: Incident[] }>(`/api/v1/incidents${suffix}`);
  },

  createIncident: (payload: {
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
  }) =>
    requestJson<{ incident: Incident; log?: DiagnosticLogRecord | null }>('/api/v1/incidents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getIncidentDetail: async (id: string): Promise<IncidentDetailBundle> => {
    const bundle = await requestJson<IncidentDetailBundle>(`/api/v1/incidents/${encodeURIComponent(id)}`);
    return {
      ...bundle,
      notes: Array.isArray(bundle.notes) ? bundle.notes : [],
      logs: Array.isArray(bundle.logs) ? bundle.logs : [],
      investigations: Array.isArray(bundle.investigations)
        ? bundle.investigations
            .map((item) => {
              try {
                return validateAndNormalizeInvestigation(item, undefined, id);
              } catch {
                return null;
              }
            })
            .filter((x): x is InvestigationRecord => x !== null)
        : [],
      recoveryPlans: Array.isArray(bundle.recoveryPlans) ? bundle.recoveryPlans : [],
      approvals: Array.isArray(bundle.approvals) ? bundle.approvals : [],
      executions: Array.isArray(bundle.executions) ? bundle.executions : [],
      auditLogs: Array.isArray(bundle.auditLogs) ? bundle.auditLogs : [],
    };
  },

  updateIncident: (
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
  ) =>
    requestJson<{ incident: Incident }>(`/api/v1/incidents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteIncident: (id: string, actor?: string) =>
    requestJson<{ ok: boolean; deletedId: string }>(`/api/v1/incidents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      body: JSON.stringify({ actor }),
    }),

  addNote: (id: string, content: string, author: string) =>
    requestJson<{ note: IncidentNote }>(`/api/v1/incidents/${encodeURIComponent(id)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ content, author }),
    }),

  listLogs: (incidentId?: string) =>
    requestJson<{ logs: DiagnosticLogRecord[] }>(
      incidentId ? `/api/v1/logs?incidentId=${encodeURIComponent(incidentId)}` : '/api/v1/logs'
    ),

  submitLogs: (id: string, rawContent: string, sourceName: string, submittedBy: string) =>
    requestJson<{ log: DiagnosticLogRecord }>(`/api/v1/incidents/${encodeURIComponent(id)}/logs`, {
      method: 'POST',
      body: JSON.stringify({ rawContent, sourceName, submittedBy }),
    }),

  investigateIncident: async (id: string, actor: string, useDemoFallback = false): Promise<InvestigateIncidentData> => {
    const cleanId = id.trim();
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(cleanId)) {
      throw new ApiError('Please select a valid incident ID before starting an investigation.', 400, 'INVALID_INCIDENT_ID');
    }
    const envelope = await requestJson<ApiResponse<InvestigateIncidentData>>(
      `/api/v1/incidents/${encodeURIComponent(cleanId)}/investigate`,
      {
        method: 'POST',
        body: JSON.stringify({ actor, useDemoFallback }),
      }
    );
    const data = unwrapEnvelope<InvestigateIncidentData>(envelope);
    const investigation = validateAndNormalizeInvestigation(data.investigation, data.report, cleanId);
    return {
      investigation,
      report: investigation.report,
      engine: data.engine || (investigation.provider === 'GEMINI' ? 'Gemini' : 'Demo Analyzer'),
      geminiConfigured: Boolean(data.geminiConfigured),
      warning: data.warning ?? null,
    };
  },

  getAnalysis: async (id: string): Promise<IncidentAnalysisData> => {
    const cleanId = id.trim();
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(cleanId)) {
      throw new ApiError('Invalid incident ID.', 400, 'INVALID_INCIDENT_ID');
    }
    const envelope = await requestJson<ApiResponse<IncidentAnalysisData>>(
      `/api/v1/incidents/${encodeURIComponent(cleanId)}/analysis`
    );
    const data = unwrapEnvelope<IncidentAnalysisData>(envelope);
    if (!data.incident || typeof data.incident !== 'object') {
      throw new ApiError('Invalid analysis response: missing incident metadata.', 502, 'INVALID_RESPONSE_CONTRACT');
    }
    const investigations = Array.isArray(data.investigations)
      ? data.investigations
          .map((item) => {
            try {
              return validateAndNormalizeInvestigation(item, undefined, cleanId);
            } catch {
              return null;
            }
          })
          .filter((item): item is InvestigationRecord => item !== null)
      : [];
    const latestInvestigation = data.latestInvestigation
      ? validateAndNormalizeInvestigation(data.latestInvestigation, data.report, cleanId)
      : investigations[0] ?? null;

    return {
      incident: data.incident,
      latestInvestigation,
      report: latestInvestigation?.report ?? null,
      engine: latestInvestigation ? (latestInvestigation.provider === 'GEMINI' ? 'Gemini' : 'Demo Analyzer') : null,
      investigations,
      logsCount: typeof data.logsCount === 'number' ? data.logsCount : 0,
      correlation: data.correlation,
      timeline: Array.isArray(data.timeline) ? data.timeline : [],
      symptomCauseLinks: Array.isArray(data.symptomCauseLinks)
        ? data.symptomCauseLinks
        : latestInvestigation?.report?.symptomCauseLinks ?? [],
      lifecycleSummary: data.lifecycleSummary,
    };
  },

  askCopilot: async (id: string, question: string, useRuleFallback = false): Promise<CopilotResponse> => {
    const cleanId = id.trim();
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(cleanId)) {
      throw new ApiError('Please select a valid incident ID.', 400, 'INVALID_INCIDENT_ID');
    }
    const envelope = await requestJson<ApiResponse<{ response: CopilotResponse }>>(
      `/api/v1/incidents/${encodeURIComponent(cleanId)}/copilot`,
      {
        method: 'POST',
        body: JSON.stringify({ question, useRuleFallback }),
      }
    );
    const data = unwrapEnvelope<{ response: CopilotResponse }>(envelope);
    if (!data.response || typeof data.response.answer !== 'string') {
      throw new ApiError('Invalid Copilot response contract.', 502, 'INVALID_RESPONSE_CONTRACT');
    }
    return data.response;
  },

  createRecoveryPlan: (id: string, actionType?: RecoveryActionType, actor?: string, runbookId?: string) =>
    requestJson<{ recoveryPlan: RecoveryPlan; approval: ApprovalRecord }>(
      `/api/v1/incidents/${encodeURIComponent(id)}/recovery-plan`,
      {
        method: 'POST',
        body: JSON.stringify({ actionType, actor, runbookId }),
      }
    ),

  listApprovals: () =>
    requestJson<{
      approvals: (ApprovalRecord & {
        incidentTitle: string;
        severity: IncidentSeverity;
        plan: RecoveryPlan | null;
      })[];
    }>('/api/v1/approvals'),

  approveAction: (approvalId: string, decisionNote: string, actor: string) =>
    requestJson<{ approval: ApprovalRecord }>(`/api/v1/approvals/${encodeURIComponent(approvalId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ decisionNote, actor }),
    }),

  rejectAction: (approvalId: string, decisionNote: string, actor: string) =>
    requestJson<{ approval: ApprovalRecord }>(`/api/v1/approvals/${encodeURIComponent(approvalId)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ decisionNote, actor }),
    }),

  requestMoreEvidence: (approvalId: string, decisionNote: string, actor: string) =>
    requestJson<{ approval: ApprovalRecord }>(
      `/api/v1/approvals/${encodeURIComponent(approvalId)}/request-evidence`,
      {
        method: 'POST',
        body: JSON.stringify({ decisionNote, actor }),
      }
    ),

  getRecoveryCenter: () =>
    requestJson<{
      plans: RecoveryPlan[];
      approvals: ApprovalRecord[];
      executions: ExecutionRecord[];
      incidents: Incident[];
      rankedOptionsByIncident?: Record<string, RankedRecoveryOptionDto[]>;
    }>('/api/v1/recovery-center'),

  executeRecovery: (
    incidentId: string,
    payload: {
      recoveryPlanId: string;
      approvalId: string;
      actor: string;
      simulateVerificationFailure?: boolean;
    }
  ) =>
    requestJson<{ execution: ExecutionRecord; incidentStatus: IncidentStatus; ticket?: ITTicket }>(
      `/api/v1/incidents/${encodeURIComponent(incidentId)}/execute`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  cancelExecution: (executionId: string, actor: string) =>
    requestJson<{ execution: ExecutionRecord }>(`/api/v1/executions/${encodeURIComponent(executionId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ actor }),
    }),

  rollbackExecution: (executionId: string, actor: string) =>
    requestJson<{ execution: ExecutionRecord }>(`/api/v1/executions/${encodeURIComponent(executionId)}/rollback`, {
      method: 'POST',
      body: JSON.stringify({ actor }),
    }),

  retryRecoveryPlan: (planId: string, actor: string) =>
    requestJson<{ recoveryPlan: RecoveryPlan; approval: ApprovalRecord }>(
      `/api/v1/recovery-plans/${encodeURIComponent(planId)}/retry`,
      {
        method: 'POST',
        body: JSON.stringify({ actor }),
      }
    ),

  importSyntheticAlert: (payload: {
    title: string;
    description?: string;
    affectedService: string;
    category: IncidentCategory;
    severity: IncidentSeverity;
    diagnosticLogs?: string;
    autoTriage?: boolean;
    actor?: string;
  }) =>
    requestJson<{
      incident: Incident;
      log: DiagnosticLogRecord;
      ticket: ITTicket;
      triage: AITriageResult | null;
    }>('/api/v1/alerts/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listTriage: (incidentId?: string) =>
    requestJson<{ triageResults: AITriageResult[]; incidents: Incident[]; runbooks: RunbookRecord[] }>(
      incidentId ? `/api/v1/triage?incidentId=${encodeURIComponent(incidentId)}` : '/api/v1/triage'
    ),

  runTriage: (incidentId: string, actor: string, useDemoFallback = false) =>
    requestJson<{ triage: AITriageResult; ticket: ITTicket; engine: 'Gemini' | 'Demo Analyzer' }>(
      `/api/v1/incidents/${encodeURIComponent(incidentId)}/triage`,
      {
        method: 'POST',
        body: JSON.stringify({ actor, useDemoFallback }),
      }
    ),

  autoProcessTriage: (actor: string) =>
    requestJson<{ processedCount: number; processed: { incidentId: string; triageId: string; ticketId: string }[] }>(
      '/api/v1/triage/auto-process',
      {
        method: 'POST',
        body: JSON.stringify({ actor }),
      }
    ),

  listRunbooks: () => requestJson<{ runbooks: RunbookRecord[] }>('/api/v1/runbooks'),

  createRunbook: (payload: Partial<RunbookRecord> & { actor?: string }) =>
    requestJson<{ runbook: RunbookRecord }>('/api/v1/runbooks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateRunbook: (id: string, payload: Partial<RunbookRecord> & { actor?: string }) =>
    requestJson<{ runbook: RunbookRecord }>(`/api/v1/runbooks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteRunbook: (id: string, actor?: string) =>
    requestJson<{ ok: boolean; deletedId: string }>(`/api/v1/runbooks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      body: JSON.stringify({ actor }),
    }),

  recommendRunbook: (incidentId: string) =>
    requestJson<{ recommendation: RunbookRecommendation }>(
      `/api/v1/incidents/${encodeURIComponent(incidentId)}/runbook-recommendation`
    ),

  listTickets: (params?: { status?: string; priority?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
    if (params?.priority && params.priority !== 'ALL') qs.set('priority', params.priority);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ tickets: ITTicket[] }>(`/api/v1/tickets${suffix}`);
  },

  getTicket: (ticketId: string) =>
    requestJson<{ ticket: ITTicket; bundle: IncidentDetailBundle | null }>(`/api/v1/tickets/${encodeURIComponent(ticketId)}`),

  createTicket: (payload: {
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
  }) =>
    requestJson<{ ticket: ITTicket; incident: Incident }>('/api/v1/tickets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTicket: (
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
  ) =>
    requestJson<{ ticket: ITTicket }>(`/api/v1/tickets/${encodeURIComponent(ticketId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  triggerLiveDemo: (actor: string) =>
    requestJson<LiveDemoTriggerResult>('/api/v1/demo/live-qbite-incident', {
      method: 'POST',
      body: JSON.stringify({ actor }),
    }),

  triggerSimulatedFault: (payload: {
    faultType: SimulatedFaultType;
    targetService: string;
    actor?: string;
    scenarioKey?: DemoScenarioKey;
    severity?: IncidentSeverity;
    description?: string;
  }) =>
    requestJson<SimulatedFaultResult>('/api/v1/simulation/fault', {
      method: 'POST',
      body: JSON.stringify({
        faultType: payload.faultType,
        targetService: payload.targetService,
        actor: payload.actor,
      }),
    }),

  getScorecard: () => requestJson<{ scorecard: ScorecardMetrics }>('/api/v1/scorecard'),

  listAuditLogs: (params?: {
    incidentId?: string;
    severity?: string;
    service?: string;
    actionType?: string;
    from?: string;
    to?: string;
    result?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.incidentId) qs.set('incidentId', params.incidentId);
    if (params?.severity && params.severity !== 'ALL') qs.set('severity', params.severity);
    if (params?.service && params.service !== 'ALL') qs.set('service', params.service);
    if (params?.actionType && params.actionType !== 'ALL') qs.set('actionType', params.actionType);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.result && params.result !== 'ALL') qs.set('result', params.result);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ auditLogs: AuditLogRecord[] }>(`/api/v1/audit${suffix}`);
  },

  getAnalytics: (from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<AnalyticsResponse>(`/api/v1/analytics${suffix}`);
  },

  exportAnalyticsCsvContent: async (from?: string, to?: string): Promise<{ csv: string; filename: string }> => {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const csv = await requestText(`/api/v1/analytics/export.csv${suffix}`);
    return { csv, filename: 'qbite-nexus-incidents-report.csv' };
  },

  resetDemoData: (actor: string) =>
    requestJson<{ ok: boolean; message: string }>('/api/v1/demo/reset', {
      method: 'POST',
      body: JSON.stringify({ actor }),
    }),

  listEventLogs: async (
    params?: DemoLogFilterParams
  ): Promise<{ logs: SimulationStreamEvent[]; totalStored: number; liveModeIsolated?: boolean }> => {
    // Strictly isolate LIVE MODE from DEMO synthetic logs; map real diagnostic log entries read-only if requested
    const { logs } = await liveNexusApi.listLogs(params?.incidentId || undefined);
    const converted: SimulationStreamEvent[] = logs
      .flatMap((bundle) =>
        bundle.parsedEntries.map((entry, idx) => ({
          id: `${bundle.id}-${idx + 1}`,
          timestamp: entry.timestamp || bundle.createdAt,
          service: bundle.sourceName,
          severity: (entry.level === 'UNKNOWN' ? 'NOTICE' : entry.level) as SimulationStreamEvent['severity'],
          category: 'LIVE_DIAGNOSTIC',
          incidentId: bundle.incidentId,
          traceId: null,
          message: entry.message,
          details: { sourceName: bundle.sourceName, bundleId: bundle.id, suspicious: entry.suspicious },
          source: bundle.submittedBy || 'Live Diagnostic Bundle',
        }))
      )
      .filter((ev) => {
        if (params?.severity && params.severity !== 'ALL' && ev.severity !== params.severity) return false;
        if (params?.service && params.service !== 'ALL' && !ev.service.toLowerCase().includes(params.service.toLowerCase())) return false;
        if (params?.search && !ev.message.toLowerCase().includes(params.search.toLowerCase())) return false;
        return true;
      });
    const limited = typeof params?.limit === 'number' && params.limit > 0 ? converted.slice(0, params.limit) : converted;
    return {
      logs: limited,
      totalStored: converted.length,
      liveModeIsolated: true,
    };
  },

  clearDemoEventLogs: async (_actor: string): Promise<{ ok: boolean; remaining: number }> => {
    throw new ApiError(
      'Cannot clear synthetic demo logs while LIVE MODE is active.',
      403,
      'LIVE_MODE_PROTECTED'
    );
  },

  exportDemoEventLogs: async (
    format: 'json' | 'csv',
    params?: DemoLogFilterParams
  ): Promise<{ content: string; filename: string; count: number }> => {
    const res = await liveNexusApi.listEventLogs(params);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    if (format === 'csv') {
      const header = 'id,timestamp,severity,service,category,incidentId,message';
      const rows = res.logs.map((l) =>
        [l.id, l.timestamp, l.severity, l.service, l.category || '', l.incidentId || '', l.message]
          .map((c) => `"${String(c).replace(/"/g, '""')}"`)
          .join(',')
      );
      return {
        content: [header, ...rows].join('\n'),
        filename: `qbite-live-logs-${stamp}.csv`,
        count: res.logs.length,
      };
    }
    return {
      content: JSON.stringify(res.logs, null, 2),
      filename: `qbite-live-logs-${stamp}.json`,
      count: res.logs.length,
    };
  },
};

type LiveApiType = typeof liveNexusApi;

function dispatchMode<K extends keyof LiveApiType>(key: K): LiveApiType[K] {
  return ((...args: unknown[]) => {
    const provider = getOperatingMode() === 'DEMO' ? (demoProvider as unknown as LiveApiType) : liveNexusApi;
    const fn = provider[key] as (...fnArgs: unknown[]) => unknown;
    return fn(...args);
  }) as LiveApiType[K];
}

export const nexusApi: LiveApiType = {
  getHealth: dispatchMode('getHealth'),
  probeAiHealth: dispatchMode('probeAiHealth'),
  getEnterprise: dispatchMode('getEnterprise'),
  setEnvironmentMode: dispatchMode('setEnvironmentMode'),
  listScenarios: dispatchMode('listScenarios'),
  resetScenario: dispatchMode('resetScenario'),
  injectQBiteScenario: dispatchMode('injectQBiteScenario'),
  resetQBiteScenario: dispatchMode('resetQBiteScenario'),
  resetAllQBite: dispatchMode('resetAllQBite'),
  getIntegrationStatus: dispatchMode('getIntegrationStatus'),
  listQBiteEvents: dispatchMode('listQBiteEvents'),
  setIntegrationMode: dispatchMode('setIntegrationMode'),
  testIntegration: dispatchMode('testIntegration'),
  getDashboardSummary: dispatchMode('getDashboardSummary'),
  listIncidents: dispatchMode('listIncidents'),
  createIncident: dispatchMode('createIncident'),
  getIncidentDetail: dispatchMode('getIncidentDetail'),
  updateIncident: dispatchMode('updateIncident'),
  deleteIncident: dispatchMode('deleteIncident'),
  addNote: dispatchMode('addNote'),
  listLogs: dispatchMode('listLogs'),
  submitLogs: dispatchMode('submitLogs'),
  investigateIncident: dispatchMode('investigateIncident'),
  getAnalysis: dispatchMode('getAnalysis'),
  askCopilot: dispatchMode('askCopilot'),
  createRecoveryPlan: dispatchMode('createRecoveryPlan'),
  listApprovals: dispatchMode('listApprovals'),
  approveAction: dispatchMode('approveAction'),
  rejectAction: dispatchMode('rejectAction'),
  requestMoreEvidence: dispatchMode('requestMoreEvidence'),
  getRecoveryCenter: dispatchMode('getRecoveryCenter'),
  executeRecovery: dispatchMode('executeRecovery'),
  cancelExecution: dispatchMode('cancelExecution'),
  rollbackExecution: dispatchMode('rollbackExecution'),
  retryRecoveryPlan: dispatchMode('retryRecoveryPlan'),
  importSyntheticAlert: dispatchMode('importSyntheticAlert'),
  listTriage: dispatchMode('listTriage'),
  runTriage: dispatchMode('runTriage'),
  autoProcessTriage: dispatchMode('autoProcessTriage'),
  listRunbooks: dispatchMode('listRunbooks'),
  createRunbook: dispatchMode('createRunbook'),
  updateRunbook: dispatchMode('updateRunbook'),
  deleteRunbook: dispatchMode('deleteRunbook'),
  recommendRunbook: dispatchMode('recommendRunbook'),
  listTickets: dispatchMode('listTickets'),
  getTicket: dispatchMode('getTicket'),
  createTicket: dispatchMode('createTicket'),
  updateTicket: dispatchMode('updateTicket'),
  triggerLiveDemo: dispatchMode('triggerLiveDemo'),
  triggerSimulatedFault: dispatchMode('triggerSimulatedFault'),
  getScorecard: dispatchMode('getScorecard'),
  listAuditLogs: dispatchMode('listAuditLogs'),
  getAnalytics: dispatchMode('getAnalytics'),
  exportAnalyticsCsvContent: dispatchMode('exportAnalyticsCsvContent'),
  resetDemoData: dispatchMode('resetDemoData'),
  listEventLogs: dispatchMode('listEventLogs'),
  clearDemoEventLogs: dispatchMode('clearDemoEventLogs'),
  exportDemoEventLogs: dispatchMode('exportDemoEventLogs'),
};

