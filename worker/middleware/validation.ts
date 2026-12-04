import type {
  IncidentCategory,
  IncidentSeverity,
  IncidentStatus,
  QBiteOperationalEventType,
  QBiteOperationalServiceId,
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

export function errorResponse(
  message: string,
  status = 400,
  code = 'BAD_REQUEST',
  extraHeaders?: Record<string, string>
): Response {
  return jsonResponse(
    { success: false, data: null, error: { code, message }, requestId: createRequestId() },
    status,
    extraHeaders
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

export const QBITE_EVENT_MAX_BYTES = 32_768;

export const QBITE_OPERATIONAL_EVENT_TYPES: QBiteOperationalEventType[] = [
  'ORDER_WRITE_FAILURE',
  'ORDER_STATUS_STALL',
  'KITCHEN_QUEUE_LAG',
  'MENU_SYNC_MISMATCH',
  'NOTIFICATION_DELIVERY_FAILURE',
  'CANTEEN_SETTINGS_CHANGED',
  'CLIENT_RUNTIME_ERROR',
  'SERVICE_LATENCY_SPIKE',
];

export const QBITE_OPERATIONAL_SERVICES: QBiteOperationalServiceId[] = [
  'student-portal',
  'kitchen-portal',
  'admin-portal',
  'order-api',
  'firebase-database',
  'notification-service',
];

const QBITE_EVENT_MAX_PAST_MS = 24 * 60 * 60 * 1000;
const QBITE_EVENT_MAX_FUTURE_MS = 5 * 60 * 1000;

const PII_AND_PRIVILEGE_KEYS = new Set([
  'email',
  'useremail',
  'studentemail',
  'username',
  'studentname',
  'name',
  'displayname',
  'userid',
  'studentuid',
  'uid',
  'phone',
  'phonenumber',
  'mobile',
  'role',
  'userrole',
  'isadmin',
  'permissions',
  'token',
  'idtoken',
  'accesstoken',
  'authorization',
  'secret',
  'password',
  'authinfo',
  'notes',
  'address',
  'items',
  'orderitems',
  'photourl',
  'ip',
  'ipaddress',
]);

function isForbiddenPiiOrPrivilegeKey(rawKey: string): boolean {
  const normalized = rawKey.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (PII_AND_PRIVILEGE_KEYS.has(normalized)) return true;
  return /(email|phone|mobile|token|secret|password|studentname|studentuid|userid|authinfo|isadmin|role)/.test(
    normalized
  );
}

export function scrubPiiText(input: string): string {
  return input
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_TOKEN]')
    .replace(/(?:\+?\d{1,3}[\s.-]?)?\b\d{10}\b/g, '[REDACTED_PHONE]');
}

export type QBiteEventValidationResult =
  | {
      valid: true;
      data: {
        eventId: string;
        eventType: QBiteOperationalEventType;
        service: QBiteOperationalServiceId;
        severity: IncidentSeverity;
        occurredAt: string;
        summary: string;
        metrics: Record<string, string | number | boolean>;
        strippedPiiFields: string[];
      };
    }
  | {
      valid: false;
      status: 400 | 413;
      code: string;
      message: string;
    };

export function validateQBiteEventPayload(
  rawText: string,
  nowMs = Date.now()
): QBiteEventValidationResult {
  if (!rawText || !rawText.trim()) {
    return { valid: false, status: 400, code: 'EMPTY_BODY', message: 'Request body cannot be empty.' };
  }

  const byteLen = new TextEncoder().encode(rawText).byteLength;
  if (byteLen > QBITE_EVENT_MAX_BYTES) {
    return {
      valid: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: `QBite event payload exceeds ${QBITE_EVENT_MAX_BYTES} bytes limit.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { valid: false, status: 400, code: 'INVALID_JSON', message: 'Malformed JSON payload.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, status: 400, code: 'INVALID_JSON', message: 'Event payload must be a JSON object.' };
  }

  const body = parsed as Record<string, unknown>;
  const strippedPiiFields: string[] = [];

  for (const key of Object.keys(body)) {
    if (isForbiddenPiiOrPrivilegeKey(key)) {
      strippedPiiFields.push(key);
    }
  }

  const eventId = cleanString(body.eventId, 128);
  if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(eventId)) {
    return {
      valid: false,
      status: 400,
      code: 'INVALID_EVENT_ID',
      message: 'eventId is required (8-128 chars: alphanumeric, _, ., :, -).',
    };
  }

  const eventType = String(body.eventType || '').trim().toUpperCase() as QBiteOperationalEventType;
  if (!QBITE_OPERATIONAL_EVENT_TYPES.includes(eventType)) {
    return {
      valid: false,
      status: 400,
      code: 'INVALID_EVENT_TYPE',
      message: `Invalid eventType. Allowed: ${QBITE_OPERATIONAL_EVENT_TYPES.join(', ')}.`,
    };
  }

  const service = String(body.service || '').trim().toLowerCase() as QBiteOperationalServiceId;
  if (!QBITE_OPERATIONAL_SERVICES.includes(service)) {
    return {
      valid: false,
      status: 400,
      code: 'INVALID_SERVICE',
      message: `Invalid service. Allowed: ${QBITE_OPERATIONAL_SERVICES.join(', ')}.`,
    };
  }

  const severity = String(body.severity || '').trim().toUpperCase() as IncidentSeverity;
  if (!INCIDENT_SEVERITIES.includes(severity)) {
    return {
      valid: false,
      status: 400,
      code: 'INVALID_SEVERITY',
      message: `Invalid severity. Allowed: ${INCIDENT_SEVERITIES.join(', ')}.`,
    };
  }

  const occurredAtRaw = cleanString(body.occurredAt, 64);
  const occurredMs = Date.parse(occurredAtRaw);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(occurredAtRaw) ||
    Number.isNaN(occurredMs)
  ) {
    return {
      valid: false,
      status: 400,
      code: 'INVALID_TIMESTAMP',
      message: 'occurredAt must be a valid ISO-8601 timestamp.',
    };
  }

  if (occurredMs > nowMs + QBITE_EVENT_MAX_FUTURE_MS) {
    return {
      valid: false,
      status: 400,
      code: 'INVALID_TIMESTAMP',
      message: 'occurredAt timestamp cannot be more than 5 minutes in the future.',
    };
  }

  if (occurredMs < nowMs - QBITE_EVENT_MAX_PAST_MS) {
    return {
      valid: false,
      status: 400,
      code: 'STALE_TIMESTAMP',
      message: 'occurredAt timestamp is older than 24 hours.',
    };
  }

  const rawSummary = cleanString(body.summary, 300);
  const summary = scrubPiiText(rawSummary).trim();
  if (summary.length < 5) {
    return {
      valid: false,
      status: 400,
      code: 'INVALID_SUMMARY',
      message: 'summary is required and must be at least 5 characters.',
    };
  }

  const metrics: Record<string, string | number | boolean> = {};
  if (body.metrics !== undefined) {
    if (!body.metrics || typeof body.metrics !== 'object' || Array.isArray(body.metrics)) {
      return {
        valid: false,
        status: 400,
        code: 'INVALID_METRICS',
        message: 'metrics must be a flat key-value object when provided.',
      };
    }

    const entries = Object.entries(body.metrics as Record<string, unknown>);
    if (entries.length > 25) {
      return {
        valid: false,
        status: 400,
        code: 'INVALID_METRICS',
        message: 'metrics cannot exceed 25 fields.',
      };
    }

    for (const [k, v] of entries) {
      const cleanKey = cleanString(k, 60);
      if (!cleanKey) continue;
      if (isForbiddenPiiOrPrivilegeKey(cleanKey)) {
        strippedPiiFields.push(`metrics.${cleanKey}`);
        continue;
      }
      if (typeof v === 'number' && Number.isFinite(v)) {
        metrics[cleanKey] = v;
      } else if (typeof v === 'boolean') {
        metrics[cleanKey] = v;
      } else if (typeof v === 'string') {
        metrics[cleanKey] = scrubPiiText(cleanString(v, 120));
      }
    }
  }

  return {
    valid: true,
    data: {
      eventId,
      eventType,
      service,
      severity,
      occurredAt: new Date(occurredMs).toISOString(),
      summary,
      metrics,
      strippedPiiFields,
    },
  };
}

