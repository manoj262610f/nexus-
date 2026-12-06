import type { HealthCheckReport } from '../types/nexus';
import { ApiError } from './apiError';

const BOOTSTRAP_ADMIN_EMAIL = 'manojreddy8022@gmail.com';

export const PRODUCTION_NEXUS_WORKER_URL = 'https://nexus.manojreddy8022.workers.dev';
export const FIREBASE_AUTH_FALLBACK_HEADER = 'X-Nexus-Firebase-Auth';

export function resolveLiveNexusApiBase(configuredBase?: string, currentOrigin?: string): string {
  const explicit = (configuredBase || '').trim().replace(/\/+$/, '');
  if (explicit) {
    return explicit;
  }

  const origin =
    currentOrigin !== undefined
      ? currentOrigin
      : typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';

  if (origin) {
    try {
      const parsed = new URL(origin);
      const hostname = parsed.hostname.toLowerCase();
      if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') {
        return '';
      }
    } catch {
      // Fall back to production Worker URL below
    }
  }

  return PRODUCTION_NEXUS_WORKER_URL;
}

export function shouldUseAlternateFirebaseAuthHeader(targetUrl: string, currentOrigin?: string): boolean {
  const origin =
    currentOrigin !== undefined
      ? currentOrigin
      : typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
  if (!origin) return false;

  try {
    const originUrl = new URL(origin);
    if (!/\.run\.app$/i.test(originUrl.hostname)) {
      return false;
    }
    const resolvedTarget = new URL(targetUrl, originUrl.origin);
    return resolvedTarget.origin === originUrl.origin;
  } catch {
    return false;
  }
}

export function applyFirebaseAuthHeader(
  headers: Record<string, string>,
  idToken: string,
  targetUrl: string,
  currentOrigin?: string
): Record<string, string> {
  const cleanToken = idToken.trim();
  if (!cleanToken) return headers;

  const hasExplicitAuth = Boolean(
    headers.Authorization ||
      headers.authorization ||
      headers[FIREBASE_AUTH_FALLBACK_HEADER] ||
      headers[FIREBASE_AUTH_FALLBACK_HEADER.toLowerCase()]
  );
  if (hasExplicitAuth) return headers;

  const headerName = shouldUseAlternateFirebaseAuthHeader(targetUrl, currentOrigin)
    ? FIREBASE_AUTH_FALLBACK_HEADER
    : 'Authorization';

  return {
    ...headers,
    [headerName]: `Bearer ${cleanToken}`,
  };
}

function summarizeNonJsonBody(rawBody: string): string {
  const withoutScripts = rawBody.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const plain = withoutScripts.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!plain) return '';
  return plain.length > 140 ? `${plain.slice(0, 140)}…` : plain;
}

export function buildNonJsonApiError(status: number, rawBody: string, endpoint?: string): ApiError {
  if (status >= 200 && status < 300) {
    return new ApiError('Server returned malformed JSON.', status || 502, 'INVALID_JSON');
  }

  const snippet = summarizeNonJsonBody(rawBody);
  const routeNote = endpoint ? ` on ${endpoint}` : '';

  if (status === 403) {
    const looksLikeProxyHtml = /<!doctype|<html|\b403\b|forbidden|access denied/i.test(rawBody);
    const detail = looksLikeProxyHtml
      ? `Upstream edge/proxy rejected request${routeNote} with non-JSON HTTP 403${snippet ? ` (${snippet})` : ''}.`
      : `Request${routeNote} failed with non-JSON HTTP 403${snippet ? ` (${snippet})` : ''}.`;
    return new ApiError(detail, 403, 'PROXY_OR_WAF_FORBIDDEN');
  }

  const detail = snippet
    ? `Request${routeNote} failed with HTTP ${status} (${snippet}).`
    : `Request${routeNote} failed with status ${status}`;
  return new ApiError(detail, status || 502, 'INVALID_JSON');
}

export interface LiveConnectionIssue {
  kind: 'AUTH_REQUIRED' | 'FORBIDDEN' | 'PROXY_FORBIDDEN' | 'BACKEND_UNREACHABLE';
  status: number;
  code: string;
  title: string;
  message: string;
}

export function buildUnauthenticatedLiveIssue(health: HealthCheckReport | null): LiveConnectionIssue {
  const apiReachable = health?.api.status === 'HEALTHY';
  return {
    kind: 'AUTH_REQUIRED',
    status: 401,
    code: 'AUTH_REQUIRED',
    title: 'Sign in Required for LIVE MODE',
    message: apiReachable
      ? `NEXUS Backend API is reachable (${health.workerRuntime.runtime}). Sign in with authorized Google operator account (${BOOTSTRAP_ADMIN_EMAIL}) to query Cloud Firestore operations.`
      : `Sign in with authorized Google operator account (${BOOTSTRAP_ADMIN_EMAIL}) to access LIVE MODE Cloud Firestore operations.`,
  };
}

export function classifyLiveConnectionIssue(params: {
  err: unknown;
  health: HealthCheckReport | null;
  userEmail?: string | null;
  emailVerified?: boolean;
}): LiveConnectionIssue | null {
  const { err, health, userEmail, emailVerified } = params;
  if (!(err instanceof ApiError)) return null;

  const apiReachable = health?.api.status === 'HEALTHY';

  if (err.status === 401) {
    return {
      kind: 'AUTH_REQUIRED',
      status: 401,
      code: err.code || 'AUTH_REQUIRED',
      title: 'LIVE MODE Authentication Required (HTTP 401)',
      message: `${err.message}${apiReachable ? ' (NEXUS /api/v1/health is reachable).' : ''}`,
    };
  }

  if (err.status === 403) {
    if (err.code === 'PROXY_OR_WAF_FORBIDDEN' || err.code === 'INVALID_JSON') {
      return {
        kind: 'PROXY_FORBIDDEN',
        status: 403,
        code: err.code,
        title: 'Upstream Proxy / Origin Rejected Live Request (HTTP 403)',
        message: err.message,
      };
    }

    if (err.code === 'ORIGIN_NOT_ALLOWED') {
      return {
        kind: 'FORBIDDEN',
        status: 403,
        code: err.code,
        title: 'Origin Not Allowlisted by NEXUS API (HTTP 403)',
        message: err.message,
      };
    }

    const normalizedEmail = (userEmail || '').trim().toLowerCase();
    const mismatchNote =
      normalizedEmail && normalizedEmail !== BOOTSTRAP_ADMIN_EMAIL
        ? ` Signed-in account (${normalizedEmail}) does not match bootstrap administrator ${BOOTSTRAP_ADMIN_EMAIL}.`
        : emailVerified === false
          ? ' Signed-in Google account email is not verified (email_verified=false).'
          : normalizedEmail === BOOTSTRAP_ADMIN_EMAIL && emailVerified === true
            ? ` Signed-in claims verified (email=${normalizedEmail}, email_verified=true); ensure /firestore.rules is deployed to named database ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2.`
            : '';

    return {
      kind: 'FORBIDDEN',
      status: 403,
      code: err.code || 'FIRESTORE_PERMISSION_DENIED',
      title: `LIVE MODE Authorization Denied (HTTP 403 · ${err.code})`,
      message: `${err.message}${mismatchNote}`,
    };
  }

  if (err.status === 0 || err.status >= 500) {
    if (apiReachable && err.code === 'FIRESTORE_SERVICE_AUTH_REQUIRED') {
      return {
        kind: 'AUTH_REQUIRED',
        status: err.status,
        code: err.code,
        title: 'LIVE MODE Cloud Firestore Credentials Required',
        message: err.message,
      };
    }

    return {
      kind: 'BACKEND_UNREACHABLE',
      status: err.status,
      code: err.code || 'API_UNAVAILABLE',
      title: apiReachable
        ? `LIVE MODE Service Error (HTTP ${err.status} · ${err.code})`
        : 'LIVE MODE Backend Unreachable',
      message: err.message,
    };
  }

  return null;
}
