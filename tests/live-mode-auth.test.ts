import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../src/services/apiError';
import {
  applyFirebaseAuthHeader,
  buildNonJsonApiError,
  buildUnauthenticatedLiveIssue,
  classifyLiveConnectionIssue,
  FIREBASE_AUTH_FALLBACK_HEADER,
  PRODUCTION_NEXUS_WORKER_URL,
  resolveLiveNexusApiBase,
  shouldUseAlternateFirebaseAuthHeader,
} from '../src/services/apiTransport';
import type { HealthCheckReport } from '../src/types/nexus';
import workerEntry from '../worker/index';
import { extractBearerTokenFromRequest } from '../worker/services/firestore-adapter';
import { authenticateQBiteEventsReadRequest } from '../worker/services/qbite-event-auth';
import type { WorkerEnv } from '../worker/types/env';

const AI_STUDIO_DEV_ORIGIN = 'https://ais-dev-5vs3ykmsoq7ezvriccbr4r-316718521676.asia-southeast1.run.app';
const AI_STUDIO_PRE_ORIGIN = 'https://ais-pre-5vs3ykmsoq7ezvriccbr4r-316718521676.asia-southeast1.run.app';
const WORKER_ORIGIN = 'https://nexus.manojreddy8022.workers.dev';

function makeHealthyReport(): HealthCheckReport {
  return {
    overallStatus: 'NOT_CONFIGURED',
    checkedAt: '2026-12-06T03:00:00.000Z',
    environment: 'aistudio-development',
    workerRuntime: {
      status: 'PREVIEW_ADAPTER',
      runtime: 'Node/Express Preview Adapter',
      detail: 'Running in preview adapter.',
    },
    api: {
      status: 'HEALTHY',
      version: 'v1',
      basePath: '/api/v1',
    },
    database: {
      status: 'NOT_CONFIGURED',
      engine: 'Google Cloud Firestore (Named Database)',
      detail: 'Authentication required.',
    },
    gemini: {
      status: 'CONFIGURED',
      model: 'gemini-4-hydrogen',
      detail: 'Configured.',
    },
    frontend: {
      status: 'HEALTHY',
      detail: 'Reachable.',
    },
    recentSystemEvents: [],
  };
}

test('NEXUS LIVE MODE Auth Transport, Proxy 403 Diagnostics & Error Classification', async (t) => {
  await t.test('1. Cloud Run same-origin preview routes Firebase ID tokens via X-Nexus-Firebase-Auth instead of Authorization', () => {
    assert.equal(shouldUseAlternateFirebaseAuthHeader('/api/v1/enterprise', AI_STUDIO_DEV_ORIGIN), true);
    assert.equal(shouldUseAlternateFirebaseAuthHeader(`${AI_STUDIO_PRE_ORIGIN}/api/v1/incidents`, AI_STUDIO_PRE_ORIGIN), true);
    assert.equal(shouldUseAlternateFirebaseAuthHeader(`${WORKER_ORIGIN}/api/v1/enterprise`, AI_STUDIO_DEV_ORIGIN), false);
    assert.equal(shouldUseAlternateFirebaseAuthHeader('/api/v1/enterprise', 'http://localhost:3000'), false);

    const previewHeaders = applyFirebaseAuthHeader(
      { 'Content-Type': 'application/json' },
      'firebase-jwt-token',
      '/api/v1/enterprise',
      AI_STUDIO_DEV_ORIGIN
    );
    assert.equal(previewHeaders[FIREBASE_AUTH_FALLBACK_HEADER], 'Bearer firebase-jwt-token');
    assert.equal(previewHeaders.Authorization, undefined);

    const workerHeaders = applyFirebaseAuthHeader(
      { 'Content-Type': 'application/json' },
      'firebase-jwt-token',
      `${WORKER_ORIGIN}/api/v1/enterprise`,
      AI_STUDIO_DEV_ORIGIN
    );
    assert.equal(workerHeaders.Authorization, 'Bearer firebase-jwt-token');
    assert.equal(workerHeaders[FIREBASE_AUTH_FALLBACK_HEADER], undefined);

    const req = new Request('https://example.run.app/api/v1/incidents', {
      headers: { [FIREBASE_AUTH_FALLBACK_HEADER]: 'Bearer extracted-preview-jwt' },
    });
    assert.equal(extractBearerTokenFromRequest(req), 'extracted-preview-jwt');
  });

  await t.test('2. Non-JSON HTML 403 responses produce diagnostic PROXY_OR_WAF_FORBIDDEN errors rather than opaque Request failed with status 403', () => {
    const html403 = '<!doctype html><html><head><title>403 Forbidden</title></head><body><h1>Error: Forbidden</h1><p>Your client does not have permission.</p></body></html>';
    const err = buildNonJsonApiError(403, html403, '/api/v1/enterprise');
    assert.equal(err.status, 403);
    assert.equal(err.code, 'PROXY_OR_WAF_FORBIDDEN');
    assert.match(err.message, /edge\/proxy/i);
    assert.match(err.message, /\/api\/v1\/enterprise/);
    assert.match(err.message, /Forbidden/);
  });

  await t.test('3. LIVE MODE error classifier distinguishes unauthenticated, wrong-account 403, proxy 403, and unreachable backend cleanly', () => {
    const healthy = makeHealthyReport();

    const unauthed = buildUnauthenticatedLiveIssue(healthy);
    assert.equal(unauthed.kind, 'AUTH_REQUIRED');
    assert.match(unauthed.title, /Sign in Required/i);
    assert.doesNotMatch(unauthed.title, /External Integration Not Connected/i);
    assert.match(unauthed.message, /manojreddy8022@gmail\.com/);

    const wrongAdmin = classifyLiveConnectionIssue({
      err: new ApiError('Caller lacks administrator permission in Cloud Firestore security rules for NEXUS operations.', 403, 'FIRESTORE_PERMISSION_DENIED'),
      health: healthy,
      userEmail: 'other.operator@gmail.com',
      emailVerified: true,
    });
    assert.ok(wrongAdmin);
    assert.equal(wrongAdmin.kind, 'FORBIDDEN');
    assert.match(wrongAdmin.title, /Authorization Denied/i);
    assert.match(wrongAdmin.message, /other\.operator@gmail\.com/);
    assert.match(wrongAdmin.message, /manojreddy8022@gmail\.com/);

    const bootstrap403 = classifyLiveConnectionIssue({
      err: new ApiError('Caller lacks administrator permission in Cloud Firestore security rules for NEXUS operations.', 403, 'FIRESTORE_PERMISSION_DENIED'),
      health: healthy,
      userEmail: 'manojreddy8022@gmail.com',
      emailVerified: true,
    });
    assert.ok(bootstrap403);
    assert.equal(bootstrap403.kind, 'FORBIDDEN');
    assert.match(bootstrap403.message, /email=manojreddy8022@gmail\.com/);
    assert.match(bootstrap403.message, /email_verified=true/);
    assert.match(bootstrap403.message, /ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2/);

    const proxy403 = classifyLiveConnectionIssue({
      err: buildNonJsonApiError(403, '<html><title>403 Forbidden</title></html>', '/api/v1/enterprise'),
      health: healthy,
      userEmail: 'manojreddy8022@gmail.com',
      emailVerified: true,
    });
    assert.ok(proxy403);
    assert.equal(proxy403.kind, 'PROXY_FORBIDDEN');
    assert.match(proxy403.title, /Proxy \/ Origin Rejected/i);
  });

  await t.test('4. Worker CORS preflight advertises X-Nexus-Firebase-Auth for allowlisted preview origins and keeps 403 ORIGIN_NOT_ALLOWED for unknown origins', async () => {
    const env: WorkerEnv = {
      ENVIRONMENT: 'production',
      STORAGE_MODE: 'firestore',
      NEXUS_FIREBASE_PROJECT_ID: 'hypnic-factor-nlcf1',
      NEXUS_FIREBASE_DATABASE_ID: 'ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2',
    };

    const allowedPreflight = await workerEntry.fetch(
      new Request(`${WORKER_ORIGIN}/api/v1/enterprise`, {
        method: 'OPTIONS',
        headers: { Origin: AI_STUDIO_DEV_ORIGIN },
      }),
      env
    );
    assert.equal(allowedPreflight.status, 204);
    assert.equal(allowedPreflight.headers.get('Access-Control-Allow-Origin'), AI_STUDIO_DEV_ORIGIN);
    assert.match(allowedPreflight.headers.get('Access-Control-Allow-Headers') || '', /X-Nexus-Firebase-Auth/);

    const blockedPreflight = await workerEntry.fetch(
      new Request(`${WORKER_ORIGIN}/api/v1/enterprise`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://untrusted.example.com' },
      }),
      env
    );
    assert.equal(blockedPreflight.status, 403);
    const blockedJson = (await blockedPreflight.json()) as { error?: { code?: string } };
    assert.equal(blockedJson.error?.code, 'ORIGIN_NOT_ALLOWED');

    const opsTokenAuth = await authenticateQBiteEventsReadRequest(
      new Request(`${WORKER_ORIGIN}/api/v1/qbite/events`, {
        headers: { [FIREBASE_AUTH_FALLBACK_HEADER]: 'Bearer ops-secret-token-0123456789abcdef' },
      }),
      { ...env, NEXUS_OPS_TOKEN: 'ops-secret-token-0123456789abcdef' }
    );
    assert.equal(opsTokenAuth.authorized, true);
  });

  await t.test('5. AI Studio preview origins route LIVE requests to workers.dev with Authorization header while honoring explicit base URLs', () => {
    assert.equal(resolveLiveNexusApiBase('', AI_STUDIO_DEV_ORIGIN), PRODUCTION_NEXUS_WORKER_URL);
    assert.equal(resolveLiveNexusApiBase('', AI_STUDIO_PRE_ORIGIN), PRODUCTION_NEXUS_WORKER_URL);
    assert.equal(resolveLiveNexusApiBase('', 'http://localhost:3000'), '');
    assert.equal(
      resolveLiveNexusApiBase('https://custom-api.example.com/', AI_STUDIO_DEV_ORIGIN),
      'https://custom-api.example.com'
    );

    const targetUrl = `${resolveLiveNexusApiBase('', AI_STUDIO_DEV_ORIGIN)}/api/v1/enterprise`;
    assert.equal(targetUrl, `${WORKER_ORIGIN}/api/v1/enterprise`);

    const workerHeaders = applyFirebaseAuthHeader(
      { 'Content-Type': 'application/json' },
      'firebase-id-token-123',
      targetUrl,
      AI_STUDIO_DEV_ORIGIN
    );
    assert.equal(workerHeaders.Authorization, 'Bearer firebase-id-token-123');
    assert.equal(workerHeaders[FIREBASE_AUTH_FALLBACK_HEADER], undefined);
  });
});
