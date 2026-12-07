export {
  diagnoseFirebaseIdTokenClaims,
  type FirebaseIdTokenClaimDiagnostic,
} from '../../src/firebase/tokenClaimsDiagnostic';
import type { QBiteEventAuthMethod } from '../../src/types/nexus';
import type { WorkerEnv } from '../types/env';

export const FIREBASE_SECURE_TOKEN_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const DEFAULT_QBITE_PROJECT_ID = 'hypnic-factor-nlcf1';
const DEFAULT_ALLOWED_ORIGIN = 'https://qbite-svce-cafe.manojreddy8022.workers.dev';
const JWKS_TIMEOUT_MS = 6000;
const CLOCK_SKEW_SEC = 60;
const HMAC_REPLAY_WINDOW_SEC = 300;

export interface JsonWebKeyWithKid extends JsonWebKey {
  kid: string;
  alg?: string;
  use?: string;
  kty: string;
}

interface CachedJwks {
  keysByKid: Map<string, JsonWebKeyWithKid>;
  fetchedAtMs: number;
  expiresAtMs: number;
}

const jwksCache = new Map<string, CachedJwks>();

export function clearQBiteEventJwksCacheForTests(): void {
  jwksCache.clear();
}

export interface VerifiedQBiteCaller {
  authenticated: true;
  authMethod: QBiteEventAuthMethod;
  sourceId: string;
  trustedRole: null;
  verifiedEmail?: string | null;
}

export interface FailedQBiteAuth {
  authenticated: false;
  status: 401 | 403 | 503;
  code:
    | 'MISSING_AUTH'
    | 'INVALID_TOKEN'
    | 'TOKEN_EXPIRED'
    | 'UNVERIFIED_EMAIL'
    | 'ADMIN_ROLE_REQUIRED'
    | 'INVALID_SIGNATURE'
    | 'HMAC_NOT_CONFIGURED'
    | 'JWKS_UNAVAILABLE';
  message: string;
}

export type QBiteAuthResult = VerifiedQBiteCaller | FailedQBiteAuth;

function base64UrlToUint8Array(b64u: string): Uint8Array | null {
  if (!b64u || !/^[A-Za-z0-9_-]+$/.test(b64u)) return null;
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function decodeBase64UrlJson<T = Record<string, unknown>>(segment: string): T | null {
  const bytes = base64UrlToUint8Array(segment);
  if (!bytes) return null;
  try {
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

async function sha256HexPrefix(input: string, hexLength = 12): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return hex.slice(0, hexLength);
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 300;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return 300;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed)) return 300;
  return Math.max(60, Math.min(3600, Math.round(parsed)));
}

async function fetchPublicJwks(
  jwksUrl: string,
  forceRefresh = false,
  timeoutMs = JWKS_TIMEOUT_MS
): Promise<Map<string, JsonWebKeyWithKid>> {
  const now = Date.now();
  const cached = jwksCache.get(jwksUrl);
  if (!forceRefresh && cached && cached.expiresAtMs > now) {
    return cached.keysByKid;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(jwksUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch {
    throw new Error('Failed to fetch Google Firebase public JWKS endpoint.');
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new Error(`Google Firebase public JWKS returned HTTP ${res.status}.`);
  }

  const body = (await res.json()) as { keys?: JsonWebKeyWithKid[] };
  if (!body || !Array.isArray(body.keys)) {
    throw new Error('Malformed public JWKS payload.');
  }

  const keysByKid = new Map<string, JsonWebKeyWithKid>();
  for (const key of body.keys) {
    if (key && typeof key.kid === 'string' && key.kid && key.kty === 'RSA') {
      keysByKid.set(key.kid, key);
    }
  }

  const maxAgeSec = parseMaxAgeSeconds(res.headers.get('cache-control'));
  jwksCache.set(jwksUrl, {
    keysByKid,
    fetchedAtMs: now,
    expiresAtMs: now + maxAgeSec * 1000,
  });

  return keysByKid;
}

export async function verifyFirebaseIdToken(
  token: string,
  env: WorkerEnv,
  opts?: {
    jwksOverride?: { keys: JsonWebKeyWithKid[] };
    nowSec?: number;
    timeoutMs?: number;
    projectIdOverride?: string;
  }
): Promise<QBiteAuthResult> {
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_TOKEN',
      message: 'Malformed Firebase ID token.',
    };
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown; typ?: unknown }>(headerB64);
  const claims = decodeBase64UrlJson<{
    iss?: unknown;
    aud?: unknown;
    sub?: unknown;
    user_id?: unknown;
    email?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    email_verified?: unknown;
    firebase?: { sign_in_provider?: unknown };
  }>(payloadB64);

  if (!header || !claims) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_TOKEN',
      message: 'Unable to decode Firebase ID token header or claims.',
    };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_TOKEN',
      message: 'Unsupported Firebase ID token signing algorithm or missing key ID.',
    };
  }

  const projectId = opts?.projectIdOverride?.trim() || env.QBITE_FIREBASE_PROJECT_ID?.trim() || DEFAULT_QBITE_PROJECT_ID;
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000);

  if (claims.iss !== expectedIssuer || claims.aud !== projectId) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_TOKEN',
      message: `Firebase ID token issuer or audience does not match project ${projectId}.`,
    };
  }

  if (typeof claims.sub !== 'string' || !claims.sub.trim() || claims.sub.length > 128) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_TOKEN',
      message: 'Firebase ID token missing valid subject.',
    };
  }

  if (typeof claims.exp !== 'number' || claims.exp <= nowSec - 30) {
    return {
      authenticated: false,
      status: 401,
      code: 'TOKEN_EXPIRED',
      message: 'Firebase ID token has expired.',
    };
  }

  if (typeof claims.iat !== 'number' || claims.iat > nowSec + CLOCK_SKEW_SEC) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_TOKEN',
      message: 'Firebase ID token issued-at timestamp is invalid.',
    };
  }

  if (typeof claims.auth_time !== 'number' || claims.auth_time > nowSec + CLOCK_SKEW_SEC) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_TOKEN',
      message: 'Firebase ID token auth_time claim is invalid.',
    };
  }

  if (claims.email_verified !== true || claims.firebase?.sign_in_provider === 'anonymous') {
    return {
      authenticated: false,
      status: 403,
      code: 'UNVERIFIED_EMAIL',
      message: 'Signed-in Firebase account with verified email is required.',
    };
  }

  const sigBytes = base64UrlToUint8Array(signatureB64);
  if (!sigBytes) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_TOKEN',
      message: 'Malformed Firebase ID token signature.',
    };
  }

  let jwk: JsonWebKeyWithKid | undefined;
  try {
    if (opts?.jwksOverride) {
      jwk = opts.jwksOverride.keys.find((k) => k.kid === header.kid);
    } else {
      let keys = await fetchPublicJwks(FIREBASE_SECURE_TOKEN_JWKS_URL, false, opts?.timeoutMs);
      jwk = keys.get(header.kid);
      if (!jwk) {
        const cached = jwksCache.get(FIREBASE_SECURE_TOKEN_JWKS_URL);
        if (!cached || Date.now() - cached.fetchedAtMs > 10_000) {
          keys = await fetchPublicJwks(FIREBASE_SECURE_TOKEN_JWKS_URL, true, opts?.timeoutMs);
          jwk = keys.get(header.kid);
        }
      }
    }
  } catch {
    return {
      authenticated: false,
      status: 503,
      code: 'JWKS_UNAVAILABLE',
      message: 'Unable to retrieve Google Firebase public verification keys.',
    };
  }

  if (!jwk) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_TOKEN',
      message: 'Unknown Firebase signing key ID.',
    };
  }

  try {
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const validSig = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      publicKey,
      new Uint8Array(sigBytes),
      signingInput
    );

    if (!validSig) {
      return {
        authenticated: false,
        status: 401,
        code: 'INVALID_SIGNATURE',
        message: 'Firebase ID token signature verification failed.',
      };
    }
  } catch {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_SIGNATURE',
      message: 'Firebase ID token cryptographic verification failed.',
    };
  }

  const hashedUid = await sha256HexPrefix(claims.sub);
  const verifiedEmail =
    typeof claims.email === 'string' && claims.email.trim() ? claims.email.trim().toLowerCase() : null;
  return {
    authenticated: true,
    authMethod: 'FIREBASE_ID_TOKEN',
    sourceId: `qbite-spa:${hashedUid}`,
    trustedRole: null,
    verifiedEmail,
  };
}

function isConfiguredSecret(val?: string): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  if (trimmed.length < 16) return false;
  return !/^(NOT_CONFIGURED|REPLACE_WITH_|YOUR_|MY_)/i.test(trimmed);
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function computeQBiteHmacSignature(
  secret: string,
  timestampRaw: string,
  rawBody: string
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestampRaw}.${rawBody}`)
  );
  const hex = Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sha256=${hex}`;
}

export async function verifyHmacIngestSignature(
  request: Request,
  rawBody: string,
  env: WorkerEnv,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<QBiteAuthResult> {
  const secret = env.QBITE_EVENT_INGEST_SECRET?.trim();
  if (!isConfiguredSecret(secret)) {
    return {
      authenticated: false,
      status: 503,
      code: 'HMAC_NOT_CONFIGURED',
      message: 'Server-to-server HMAC ingest secret is not configured on NEXUS.',
    };
  }

  const sigHeader = (request.headers.get('X-QBite-Signature') || '').trim().toLowerCase();
  const tsHeader = (request.headers.get('X-QBite-Timestamp') || '').trim();
  if (!sigHeader || !tsHeader) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_SIGNATURE',
      message: 'Missing X-QBite-Signature or X-QBite-Timestamp header.',
    };
  }

  let parsedTsSec: number;
  if (/^\d{10}$/.test(tsHeader)) {
    parsedTsSec = Number(tsHeader);
  } else {
    const ms = Date.parse(tsHeader);
    parsedTsSec = Number.isNaN(ms) ? NaN : Math.floor(ms / 1000);
  }

  if (!Number.isFinite(parsedTsSec) || Math.abs(nowSec - parsedTsSec) > HMAC_REPLAY_WINDOW_SEC) {
    return {
      authenticated: false,
      status: 401,
      code: 'TOKEN_EXPIRED',
      message: 'HMAC request timestamp is missing, invalid, or outside replay window.',
    };
  }

  const normalizedSig = sigHeader.startsWith('sha256=') ? sigHeader : `sha256=${sigHeader}`;
  if (!/^sha256=[a-f0-9]{64}$/.test(normalizedSig)) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_SIGNATURE',
      message: 'Malformed HMAC signature format.',
    };
  }

  const expectedSig = await computeQBiteHmacSignature(secret, tsHeader, rawBody);
  if (!constantTimeEqualHex(normalizedSig, expectedSig)) {
    return {
      authenticated: false,
      status: 401,
      code: 'INVALID_SIGNATURE',
      message: 'HMAC signature verification failed.',
    };
  }

  const rawSource = (request.headers.get('X-QBite-Source') || '').trim().toLowerCase();
  const sourceId = rawSource === 'qbite-monitor' ? 'qbite-monitor' : 'qbite-worker-relay';

  return {
    authenticated: true,
    authMethod: 'HMAC_SHA256',
    sourceId,
    trustedRole: null,
  };
}

function extractQBiteBearerToken(request: Request): string | null {
  for (const raw of [request.headers.get('X-Nexus-Firebase-Auth'), request.headers.get('Authorization')]) {
    const trimmed = (raw || '').trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^Bearer\s+(.+)$/i);
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  }
  return null;
}

export async function authenticateQBiteEventRequest(
  request: Request,
  rawBody: string,
  env: WorkerEnv,
  opts?: {
    jwksOverride?: { keys: JsonWebKeyWithKid[] };
    nowSec?: number;
  }
): Promise<QBiteAuthResult> {
  if (request.headers.has('X-QBite-Signature')) {
    return verifyHmacIngestSignature(request, rawBody, env, opts?.nowSec);
  }

  const token = extractQBiteBearerToken(request);
  if (!token) {
    return {
      authenticated: false,
      status: 401,
      code: 'MISSING_AUTH',
      message: 'Missing Authorization: Bearer <Firebase ID Token> or HMAC signature.',
    };
  }

  return verifyFirebaseIdToken(token, env, opts);
}

export async function authenticateQBiteEventsReadRequest(
  request: Request,
  env: WorkerEnv,
  opts?: {
    jwksOverride?: { keys: JsonWebKeyWithKid[] };
    nowSec?: number;
  }
): Promise<
  | { authorized: true; actor: string; method: 'HMAC_SHA256' | 'OPS_TOKEN' | 'FIREBASE_ADMIN' }
  | { authorized: false; status: 401 | 403 | 503; code: string; message: string }
> {
  if (request.headers.has('X-QBite-Signature')) {
    const hmacResult = await verifyHmacIngestSignature(request, '', env, opts?.nowSec);
    if (!hmacResult.authenticated) {
      return {
        authorized: false,
        status: hmacResult.status,
        code: hmacResult.code,
        message: hmacResult.message,
      };
    }
    return { authorized: true, actor: hmacResult.sourceId, method: 'HMAC_SHA256' };
  }

  const token = extractQBiteBearerToken(request);
  if (!token) {
    return {
      authorized: false,
      status: 401,
      code: 'MISSING_AUTH',
      message: 'Authentication required to read QBite operational events.',
    };
  }
  const opsToken = env.NEXUS_OPS_TOKEN?.trim();
  if (isConfiguredSecret(opsToken) && constantTimeEqualHex(token, opsToken)) {
    return { authorized: true, actor: 'nexus-ops-token', method: 'OPS_TOKEN' };
  }

  const firebaseResult = await verifyFirebaseIdToken(token, env, opts);
  if (!firebaseResult.authenticated) {
    return {
      authorized: false,
      status: firebaseResult.status,
      code: firebaseResult.code,
      message: firebaseResult.message,
    };
  }

  const adminEmails = (env.NEXUS_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  if (!firebaseResult.verifiedEmail || !adminEmails.includes(firebaseResult.verifiedEmail)) {
    return {
      authorized: false,
      status: 403,
      code: 'ADMIN_ROLE_REQUIRED',
      message: 'Admin email allowlist, operator token, or HMAC authorization is required to read QBite events.',
    };
  }

  return {
    authorized: true,
    actor: firebaseResult.sourceId,
    method: 'FIREBASE_ADMIN',
  };
}

export async function extractClientIpKey(request: Request, env: WorkerEnv): Promise<string> {
  const cfIp = (request.headers.get('CF-Connecting-IP') || '').trim();
  const xffFirst =
    env.ENVIRONMENT !== 'production'
      ? (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim()
      : '';
  const rawIp = cfIp || xffFirst || 'unknown-ip';
  const hashed = await sha256HexPrefix(rawIp, 16);
  return `ip:${hashed}`;
}

const DEFAULT_NEXUS_UI_ORIGINS = [
  'https://nexus.manojreddy8022.workers.dev',
  'https://ais-dev-5vs3ykmsoq7ezvriccbr4r-316718521676.asia-southeast1.run.app',
  'https://ais-pre-5vs3ykmsoq7ezvriccbr4r-316718521676.asia-southeast1.run.app',
];

function buildAllowedOriginSet(request: Request, env: WorkerEnv): Set<string> {
  const isProd = env.ENVIRONMENT === 'production';
  const configuredQbite = (env.QBITE_ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGIN)
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => {
      if (!s || s === '*') return false;
      if (isProd) return s.startsWith('https://');
      return s.startsWith('https://') || s.startsWith('http://');
    });

  const configuredNexus = (env.NEXUS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => {
      if (!s || s === '*') return false;
      if (isProd) return s.startsWith('https://');
      return s.startsWith('https://') || s.startsWith('http://');
    });

  const allowlist = new Set<string>([
    ...DEFAULT_NEXUS_UI_ORIGINS,
    ...configuredQbite,
    ...configuredNexus,
  ]);

  try {
    const reqOrigin = new URL(request.url).origin;
    if (reqOrigin && reqOrigin !== 'null') {
      allowlist.add(reqOrigin);
    }
  } catch {
    // Ignore invalid request URL
  }

  if (!isProd) {
    allowlist.add('http://localhost:3000');
    allowlist.add('http://127.0.0.1:3000');
  }

  return allowlist;
}

export function isQBiteOriginAllowed(request: Request, env: WorkerEnv): boolean {
  const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
  if (!origin) return true;
  return buildAllowedOriginSet(request, env).has(origin);
}

export function resolveQBiteEventCorsHeaders(request: Request, env: WorkerEnv): Record<string, string> {
  const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
  if (!origin) return {};

  const allowlist = buildAllowedOriginSet(request, env);
  if (!allowlist.has(origin)) {
    return {};
  }

  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Nexus-Firebase-Auth, X-QBite-Signature, X-QBite-Timestamp, X-QBite-Source',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}
