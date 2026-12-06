import type { AuditLogRecord, QBiteOperationalEventRecord } from '../../src/types/nexus';
import {
  errorResponse,
  jsonResponse,
  QBITE_EVENT_MAX_BYTES,
  validateQBiteEventPayload,
} from '../middleware/validation';
import {
  authenticateQBiteEventRequest,
  authenticateQBiteEventsReadRequest,
  extractClientIpKey,
  isQBiteOriginAllowed,
  resolveQBiteEventCorsHeaders,
} from '../services/qbite-event-auth';
import { FirestoreAdapterAuthError, FirestoreSchemaValidationError } from '../services/firestore-adapter';
import type { StorageAdapter } from '../services/storage';
import type { WorkerEnv } from '../types/env';

const RATE_LIMIT_WINDOW_SECONDS = 60;
const DEFAULT_IP_RATE_LIMIT_MAX = 60;
const DEFAULT_USER_RATE_LIMIT_MAX = 30;
const DEFAULT_HMAC_RATE_LIMIT_MAX = 120;

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

function parseLimitSetting(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

function buildRateLimitHeaders(rl: {
  limit: number;
  remaining: number;
  resetAtEpochSec: number;
  retryAfterSeconds: number;
}, includeRetryAfter = false): Record<string, string> {
  const headers: Record<string, string> = {
    'X-RateLimit-Limit': String(rl.limit),
    'X-RateLimit-Remaining': String(rl.remaining),
    'X-RateLimit-Reset': String(rl.resetAtEpochSec),
  };
  if (includeRetryAfter) {
    headers['Retry-After'] = String(rl.retryAfterSeconds);
  }
  return headers;
}

export async function handleOptionsQBiteEvents(
  env: WorkerEnv,
  request: Request
): Promise<Response> {
  const origin = (request.headers.get('Origin') || '').trim();
  const corsHeaders = resolveQBiteEventCorsHeaders(request, env);

  if (origin && (!isQBiteOriginAllowed(request, env) || Object.keys(corsHeaders).length === 0)) {
    return errorResponse('Origin is not allowlisted for QBite event ingestion.', 403, 'ORIGIN_NOT_ALLOWED');
  }

  return new Response(null, {
    status: 204,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders,
    },
  });
}

export async function handleIngestQBiteEvent(
  storage: StorageAdapter,
  env: WorkerEnv,
  request: Request
): Promise<Response> {
  if (!isQBiteOriginAllowed(request, env)) {
    return errorResponse('Origin is not allowlisted for QBite event ingestion.', 403, 'ORIGIN_NOT_ALLOWED');
  }

  const corsHeaders = resolveQBiteEventCorsHeaders(request, env);

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return errorResponse('Unable to read request body.', 400, 'INVALID_BODY', corsHeaders);
  }

  const byteLen = new TextEncoder().encode(rawBody).byteLength;
  if (byteLen > QBITE_EVENT_MAX_BYTES) {
    return errorResponse(
      `QBite event payload exceeds ${QBITE_EVENT_MAX_BYTES} bytes limit.`,
      413,
      'PAYLOAD_TOO_LARGE',
      corsHeaders
    );
  }

  // Per-IP rate limit prior to JWT/JWKS verification to prevent unauthenticated flood amplification
  const ipKey = await extractClientIpKey(request, env);
  const ipLimitMax = parseLimitSetting(env.QBITE_RATE_LIMIT_IP_MAX, DEFAULT_IP_RATE_LIMIT_MAX, 1, 600);
  try {
    const ipRate = await storage.checkAndConsumeRateLimit({
      key: `qbite:ingest:${ipKey}`,
      limit: ipLimitMax,
      windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!ipRate.allowed) {
      return errorResponse(
        `Too many requests from this client IP. Retry after ${ipRate.retryAfterSeconds}s.`,
        429,
        'RATE_LIMITED',
        { ...corsHeaders, ...buildRateLimitHeaders(ipRate, true) }
      );
    }
  } catch (err) {
    if (err instanceof FirestoreAdapterAuthError || err instanceof FirestoreSchemaValidationError) {
      return errorResponse(err.message, err.status, err.code, corsHeaders);
    }
    throw err;
  }

  const auth = await authenticateQBiteEventRequest(request, rawBody, env);
  if (!auth.authenticated) {
    return errorResponse(auth.message, auth.status, auth.code, corsHeaders);
  }

  // Per-authenticated caller (Firebase hashed UID or HMAC relay sourceId) rate limit
  const callerLimitMax =
    auth.authMethod === 'HMAC_SHA256'
      ? DEFAULT_HMAC_RATE_LIMIT_MAX
      : parseLimitSetting(env.QBITE_RATE_LIMIT_USER_MAX, DEFAULT_USER_RATE_LIMIT_MAX, 1, 300);
  let callerRate: Awaited<ReturnType<StorageAdapter['checkAndConsumeRateLimit']>>;
  try {
    callerRate = await storage.checkAndConsumeRateLimit({
      key: `qbite:caller:${auth.sourceId}`,
      limit: callerLimitMax,
      windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
    });
  } catch (err) {
    if (err instanceof FirestoreAdapterAuthError || err instanceof FirestoreSchemaValidationError) {
      return errorResponse(err.message, err.status, err.code, corsHeaders);
    }
    throw err;
  }
  if (!callerRate.allowed) {
    return errorResponse(
      `Rate limit exceeded for ${auth.sourceId}. Retry after ${callerRate.retryAfterSeconds}s.`,
      429,
      'RATE_LIMITED',
      { ...corsHeaders, ...buildRateLimitHeaders(callerRate, true) }
    );
  }

  const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return errorResponse(
      'Content-Type header must be application/json.',
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      { ...corsHeaders, ...buildRateLimitHeaders(callerRate) }
    );
  }

  const validation = validateQBiteEventPayload(rawBody);
  if (!validation.valid) {
    return errorResponse(validation.message, validation.status, validation.code, {
      ...corsHeaders,
      ...buildRateLimitHeaders(callerRate),
    });
  }

  const receivedAt = new Date().toISOString();
  const record: QBiteOperationalEventRecord = {
    ingestId: newId('QBEVT'),
    eventId: validation.data.eventId,
    sourceId: auth.sourceId,
    authMethod: auth.authMethod,
    eventType: validation.data.eventType,
    service: validation.data.service,
    severity: validation.data.severity,
    occurredAt: validation.data.occurredAt,
    receivedAt,
    summary: validation.data.summary,
    metrics: validation.data.metrics,
    simulated: false,
  };

  try {
    const result = await storage.recordQBiteEvent(record);

    if (!result.duplicate) {
      const audit: AuditLogRecord = {
        id: newId('AUD'),
        incidentId: null,
        eventType: 'QBITE_EVENT_INGESTED',
        actor: auth.sourceId.slice(0, 120),
        description: `Ingested QBite operational event ${result.event.eventType} on ${result.event.service} (${result.event.severity}).`,
        metadata: {
          ingestId: result.event.ingestId,
          eventId: result.event.eventId,
          authMethod: result.event.authMethod,
          service: result.event.service,
          severity: result.event.severity,
          strippedPiiFieldCount: validation.data.strippedPiiFields.length,
          strippedPiiFields: validation.data.strippedPiiFields,
        },
        createdAt: receivedAt,
      };
      await storage.addAuditLog(audit);

      await storage.addSystemEvent({
        id: newId('SYS'),
        component: 'QBite Event Ingest',
        severity:
          result.event.severity === 'CRITICAL'
            ? 'ERROR'
            : result.event.severity === 'HIGH'
              ? 'WARNING'
              : 'INFO',
        message: `Accepted ${result.event.eventType} for ${result.event.service} from ${result.event.sourceId} (${result.event.authMethod}).`,
        details: {
          ingestId: result.event.ingestId,
          eventId: result.event.eventId,
          service: result.event.service,
          severity: result.event.severity,
          strippedPiiFieldCount: validation.data.strippedPiiFields.length,
        },
        createdAt: receivedAt,
      });
    }

    return jsonResponse(
      {
        ok: true,
        accepted: result.accepted,
        duplicate: result.duplicate,
        ingestId: result.event.ingestId,
        eventId: result.event.eventId,
        sourceId: result.event.sourceId,
        authMethod: result.event.authMethod,
        service: result.event.service,
        severity: result.event.severity,
        receivedAt: result.event.receivedAt,
        strippedPiiFields: validation.data.strippedPiiFields,
      },
      result.duplicate ? 200 : 201,
      { ...corsHeaders, ...buildRateLimitHeaders(callerRate) }
    );
  } catch (err) {
    if (err instanceof FirestoreAdapterAuthError || err instanceof FirestoreSchemaValidationError) {
      return errorResponse(err.message, err.status, err.code, {
        ...corsHeaders,
        ...buildRateLimitHeaders(callerRate),
      });
    }
    throw err;
  }
}

export async function handleListQBiteEvents(
  storage: StorageAdapter,
  env: WorkerEnv,
  request: Request,
  url: URL
): Promise<Response> {
  if (!isQBiteOriginAllowed(request, env)) {
    return errorResponse('Origin is not allowlisted for QBite event queries.', 403, 'ORIGIN_NOT_ALLOWED');
  }

  const corsHeaders = resolveQBiteEventCorsHeaders(request, env);
  const auth = await authenticateQBiteEventsReadRequest(request, env);
  if (!auth.authorized) {
    return errorResponse(auth.message, auth.status, auth.code, corsHeaders);
  }

  const rawLimit = Number(url.searchParams.get('limit') || '50');
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.round(rawLimit))) : 50;
  try {
    const events = await storage.listQBiteEvents(limit);
    return jsonResponse({ events, total: events.length }, 200, corsHeaders);
  } catch (err) {
    if (err instanceof FirestoreAdapterAuthError) {
      return errorResponse(err.message, err.status, err.code, corsHeaders);
    }
    throw err;
  }
}
