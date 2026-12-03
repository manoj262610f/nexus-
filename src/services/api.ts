import type {
  ApiResponse,
  ApprovalRecord,
  AuditLogRecord,
  CopilotResponse,
  DashboardSummary,
  DemoScenario,
  DiagnosticLogRecord,
  EnterpriseSnapshot,
  ExecutionRecord,
  HealthCheckReport,
  Incident,
  IncidentAnalysisData,
  IncidentCategory,
  IncidentDetailBundle,
  IncidentNote,
  IncidentSeverity,
  IncidentStatus,
  InvestigateIncidentData,
  InvestigationRecord,
  InvestigationReport,
  RecoveryActionType,
  RecoveryPlan,
  RiskLevel,
  SimulationEnvironmentMode,
  SyntheticTelemetrySnapshot,
} from '../types/nexus';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options?.headers || {}),
      },
    });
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
    throw new ApiError(
      res.ok ? 'Server returned malformed JSON.' : `Request failed with status ${res.status}`,
      res.status || 502,
      'INVALID_JSON'
    );
  }

  if (!res.ok || data.success === false) {
    const errObj = data.error as { message?: string; code?: string } | undefined;
    throw new ApiError(errObj?.message || `Request failed (${res.status})`, res.status || 502, errObj?.code || 'API_ERROR');
  }
  return data as T;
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
    incidentSummary: rawReport.incidentSummary,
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
    primaryRootCause: rawReport.primaryRootCause,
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

export const nexusApi = {
  getHealth: () => requestJson<HealthCheckReport>('/api/v1/health'),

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

  getDashboardSummary: () => requestJson<DashboardSummary>('/api/v1/dashboard/summary'),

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

  getIncidentDetail: (id: string) => requestJson<IncidentDetailBundle>(`/api/v1/incidents/${encodeURIComponent(id)}`),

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
    const cleanId = id.trim().toUpperCase();
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(cleanId)) {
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
    const cleanId = id.trim().toUpperCase();
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(cleanId)) {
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
    };
  },

  askCopilot: async (id: string, question: string, useRuleFallback = false): Promise<CopilotResponse> => {
    const cleanId = id.trim().toUpperCase();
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

  createRecoveryPlan: (id: string, actionType?: RecoveryActionType, actor?: string) =>
    requestJson<{ recoveryPlan: RecoveryPlan; approval: ApprovalRecord }>(
      `/api/v1/incidents/${encodeURIComponent(id)}/recovery-plan`,
      {
        method: 'POST',
        body: JSON.stringify({ actionType, actor }),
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
    requestJson<{ execution: ExecutionRecord; incidentStatus: IncidentStatus }>(
      `/api/v1/incidents/${encodeURIComponent(incidentId)}/execute`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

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

  resetDemoData: (actor: string) =>
    requestJson<{ ok: boolean; message: string }>('/api/v1/demo/reset', {
      method: 'POST',
      body: JSON.stringify({ actor }),
    }),
};
