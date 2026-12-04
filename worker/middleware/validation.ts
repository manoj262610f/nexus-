import type {
  IncidentCategory,
  IncidentSeverity,
  IncidentStatus,
  RecoveryActionType,
  SimulationEnvironmentMode,
  SyntheticTelemetrySnapshot,
} from '../../src/types/nexus';

export const INCIDENT_CATEGORIES: IncidentCategory[] = [
  'APPLICATION',
  'DATABASE',
  'NETWORK',
  'SERVER',
  'SECURITY',
  'CLOUD',
  'STORAGE',
  'OTHER',
];

export const INCIDENT_SEVERITIES: IncidentSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export const INCIDENT_STATUSES: IncidentStatus[] = [
  'OPEN',
  'INVESTIGATING',
  'AWAITING_APPROVAL',
  'RESOLVING',
  'RESOLVED',
  'CLOSED',
  'FAILED',
];

export const RECOVERY_ACTION_TYPES: RecoveryActionType[] = [
  'SIMULATED_RESTART',
  'SIMULATED_WORKLOAD_THROTTLE',
  'SIMULATED_CACHE_CLEAR',
  'SIMULATED_CONNECTION_RETRY',
  'SIMULATED_KITCHEN_RESYNC',
  'SIMULATED_MENU_SYNC_REFRESH',
  'SIMULATED_NOTIFICATION_RETRY',
  'SIMULATED_LATENCY_MITIGATION',
  'SIMULATED_HEALTH_CHECK',
  'SIMULATED_AVAILABILITY_VERIFY',
  'SIMULATED_MONITOR_ONLY',
];

export const ENVIRONMENT_MODES: SimulationEnvironmentMode[] = ['NORMAL', 'INCIDENT', 'RECOVERED'];

export function createRequestId(): string {
  return `req-${crypto.randomUUID().slice(0, 8).toLowerCase()}`;
}

export function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

export function apiSuccessResponse<T>(data: T, status = 200, extraHeaders?: Record<string, string>): Response {
  return jsonResponse({ success: true, data, error: null, requestId: createRequestId() }, status, extraHeaders);
}

export function errorResponse(message: string, status = 400, code = 'BAD_REQUEST'): Response {
  return jsonResponse(
    { success: false, data: null, error: { code, message }, requestId: createRequestId() },
    status
  );
}

export function isValidIncidentId(id: string): boolean {
  return /^[A-Za-z0-9_-]{3,40}$/.test(id.trim());
}

export async function parseJsonBody<T = Record<string, unknown>>(request: Request): Promise<T | null> {
  try {
    const text = await request.text();
    if (!text || text.length > 512_000) return null;
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export function cleanString(value: unknown, maxLen = 400): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeTelemetry(raw: unknown): SyntheticTelemetrySnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const t = raw as Record<string, unknown>;
  const out: SyntheticTelemetrySnapshot = {};
  if (t.healthStatus === 'HEALTHY' || t.healthStatus === 'DEGRADED' || t.healthStatus === 'UNHEALTHY') {
    out.healthStatus = t.healthStatus;
  }
  if (typeof t.httpCode === 'number' && Number.isFinite(t.httpCode) && t.httpCode >= 100 && t.httpCode <= 599) {
    out.httpCode = Math.round(t.httpCode);
  }
  if (typeof t.cpuPercent === 'number' && Number.isFinite(t.cpuPercent)) {
    out.cpuPercent = Math.max(0, Math.min(100, Math.round(t.cpuPercent)));
  }
  if (typeof t.memoryPercent === 'number' && Number.isFinite(t.memoryPercent)) {
    out.memoryPercent = Math.max(0, Math.min(100, Math.round(t.memoryPercent)));
  }
  if (typeof t.responseTimeMs === 'number' && Number.isFinite(t.responseTimeMs)) {
    out.responseTimeMs = Math.max(0, Math.round(t.responseTimeMs));
  }
  if (typeof t.errorRatePercent === 'number' && Number.isFinite(t.errorRatePercent)) {
    out.errorRatePercent = Math.max(0, Math.min(100, Number(t.errorRatePercent.toFixed(2))));
  }
  if (typeof t.requestCount === 'number' && Number.isFinite(t.requestCount)) {
    out.requestCount = Math.max(0, Math.round(t.requestCount));
  }
  if (typeof t.latencyStatus === 'string' && t.latencyStatus.trim()) {
    out.latencyStatus = cleanString(t.latencyStatus, 80);
  }
  if (typeof t.poolState === 'string' && t.poolState.trim()) {
    out.poolState = cleanString(t.poolState, 80);
  }
  if (typeof t.paymentConnectivity === 'string' && t.paymentConnectivity.trim()) {
    out.paymentConnectivity = cleanString(t.paymentConnectivity, 80);
  }
  if (typeof t.syncState === 'string' && t.syncState.trim()) {
    out.syncState = cleanString(t.syncState, 80);
  }
  if (typeof t.note === 'string' && t.note.trim()) {
    out.note = cleanString(t.note, 200);
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function validateCreateIncidentBody(body: Record<string, unknown>): {
  valid: true;
  data: {
    title: string;
    description: string;
    category: IncidentCategory;
    severity: IncidentSeverity;
    affectedApplication: string;
    affectedService: string;
    environment: string;
    source: string;
    reporter: string;
    diagnosticLogs: string;
    logSourceName: string;
    syntheticTelemetry: SyntheticTelemetrySnapshot | null;
  };
} | { valid: false; message: string } {
  const title = cleanString(body.title, 180);
  const description = cleanString(body.description, 2000);
  const category = String(body.category || '').toUpperCase() as IncidentCategory;
  const severity = String(body.severity || '').toUpperCase() as IncidentSeverity;
  const affectedApplication = cleanString(body.affectedApplication, 120) || 'QBite – SVCE Smart Cafe';
  const affectedService = cleanString(body.affectedService, 120);
  const environment = cleanString(body.environment, 60) || 'qbite-simulation';
  const source = cleanString(body.source, 100) || 'Custom Incident Builder';
  const reporter = cleanString(body.reporter, 100) || 'Alex Rivera (Demo SRE Lead)';
  const diagnosticLogs = typeof body.diagnosticLogs === 'string' ? body.diagnosticLogs.slice(0, 100_000) : '';
  const logSourceName = cleanString(body.logSourceName, 120) || 'custom-incident-capture.log';
  const syntheticTelemetry = sanitizeTelemetry(body.syntheticTelemetry);

  if (title.length < 3) return { valid: false, message: 'Incident title must be at least 3 characters.' };
  if (description.length < 5) return { valid: false, message: 'Incident description must be at least 5 characters.' };
  if (!INCIDENT_CATEGORIES.includes(category)) {
    return { valid: false, message: `Invalid category. Must be one of: ${INCIDENT_CATEGORIES.join(', ')}.` };
  }
  if (!INCIDENT_SEVERITIES.includes(severity)) {
    return { valid: false, message: `Invalid severity. Must be one of: ${INCIDENT_SEVERITIES.join(', ')}.` };
  }
  if (!affectedService) return { valid: false, message: 'Affected service is required.' };

  return {
    valid: true,
    data: {
      title,
      description,
      category,
      severity,
      affectedApplication,
      affectedService,
      environment,
      source,
      reporter,
      diagnosticLogs,
      logSourceName,
      syntheticTelemetry,
    },
  };
}
