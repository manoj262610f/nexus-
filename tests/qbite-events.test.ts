import assert from 'node:assert/strict';
import test from 'node:test';
import workerEntry from '../worker/index';
import { handleApiRequest } from '../worker/router';
import { DemoStorageAdapter } from '../worker/services/demo-adapter';
import {
  clearQBiteEventJwksCacheForTests,
  computeQBiteHmacSignature,
  FIREBASE_SECURE_TOKEN_JWKS_URL,
  type JsonWebKeyWithKid,
} from '../worker/services/qbite-event-auth';
import type { WorkerEnv } from '../worker/types/env';

const QBITE_PROJECT_ID = 'hypnic-factor-nlcf1';
const ALLOWED_ORIGIN = 'https://qbite-svce-cafe.manojreddy8022.workers.dev';

function toBase64Url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function generateTestRsaSigningPair(kid = 'qbite-test-kid-1'): Promise<{
  privateKey: CryptoKey;
  publicJwk: JsonWebKeyWithKid;
}> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const exported = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
  return {
    privateKey: keyPair.privateKey,
    publicJwk: {
      ...exported,
      kid,
      alg: 'RS256',
      use: 'sig',
      kty: exported.kty || 'RSA',
    },
  };
}

async function signTestJwt(
  privateKey: CryptoKey,
  kid: string,
  claims: Record<string, unknown>
): Promise<string> {
  const header = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const payload = toBase64Url(JSON.stringify(claims));
  const signingInput = new TextEncoder().encode(`${header}.${payload}`);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, signingInput);
  return `${header}.${payload}.${toBase64Url(new Uint8Array(sig))}`;
}

function validClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    iss: `https://securetoken.google.com/${QBITE_PROJECT_ID}`,
    aud: QBITE_PROJECT_ID,
    sub: 'firebase-student-uid-987654',
    user_id: 'firebase-student-uid-987654',
    iat: nowSec - 15,
    auth_time: nowSec - 20,
    exp: nowSec + 3600,
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
    ...overrides,
  };
}

function makeEventPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventId: `qbite-evt-${crypto.randomUUID().slice(0, 10)}`,
    eventType: 'ORDER_WRITE_FAILURE',
    service: 'order-api',
    severity: 'HIGH',
    occurredAt: new Date().toISOString(),
    summary: 'Student checkout write timed out talking to named database.',
    metrics: {
      httpStatus: 503,
      latencyMs: 2450,
    },
    ...overrides,
  };
}

async function callEventsApi(
  storage: DemoStorageAdapter,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    path?: string;
  },
  env: WorkerEnv = {}
) {
  const req = new Request(`https://nexus-test.local${init.path || '/api/v1/qbite/events'}`, {
    method: init.method || 'POST',
    headers: init.headers,
    body: init.body,
  });
  const res = await handleApiRequest(req, storage, env, 'Node Test Runner');
  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  return { status: res.status, headers: res.headers, json };
}

test('Stage 3B: QBite Operational Event Ingestion (/api/v1/qbite/events)', async (t) => {
  await t.test('1. Rejects missing and invalid authentication cleanly (401/403/503)', async () => {
    clearQBiteEventJwksCacheForTests();
    const { privateKey, publicJwk } = await generateTestRsaSigningPair('kid-auth-1');
    const storage = new DemoStorageAdapter();

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === FIREBASE_SECURE_TOKEN_JWKS_URL) {
        return new Response(JSON.stringify({ keys: [publicJwk] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    try {
      // Missing auth header
      const missingRes = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(makeEventPayload()),
      });
      assert.equal(missingRes.status, 401);
      assert.equal((missingRes.json.error as { code: string }).code, 'MISSING_AUTH');

      // Malformed JWT
      const malformedRes = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer not-a-jwt' },
        body: JSON.stringify(makeEventPayload()),
      });
      assert.equal(malformedRes.status, 401);
      assert.equal((malformedRes.json.error as { code: string }).code, 'INVALID_TOKEN');

      // Wrong audience
      const wrongAudJwt = await signTestJwt(privateKey, 'kid-auth-1', validClaims({ aud: 'other-firebase-project' }));
      const wrongAudRes = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${wrongAudJwt}` },
        body: JSON.stringify(makeEventPayload()),
      });
      assert.equal(wrongAudRes.status, 401);

      // Expired JWT
      const nowSec = Math.floor(Date.now() / 1000);
      const expiredJwt = await signTestJwt(
        privateKey,
        'kid-auth-1',
        validClaims({ iat: nowSec - 7200, auth_time: nowSec - 7200, exp: nowSec - 120 })
      );
      const expiredRes = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${expiredJwt}` },
        body: JSON.stringify(makeEventPayload()),
      });
      assert.equal(expiredRes.status, 401);
      assert.equal((expiredRes.json.error as { code: string }).code, 'TOKEN_EXPIRED');

      // Unverified email / guest anonymous token rejected
      const anonJwt = await signTestJwt(
        privateKey,
        'kid-auth-1',
        validClaims({ email_verified: false, firebase: { sign_in_provider: 'anonymous' } })
      );
      const anonRes = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${anonJwt}` },
        body: JSON.stringify(makeEventPayload()),
      });
      assert.equal(anonRes.status, 403);
      assert.equal((anonRes.json.error as { code: string }).code, 'UNVERIFIED_EMAIL');

      // Signature signed by a different RSA key
      const roguePair = await generateTestRsaSigningPair('kid-auth-1');
      const rogueJwt = await signTestJwt(roguePair.privateKey, 'kid-auth-1', validClaims());
      const badSigRes = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rogueJwt}` },
        body: JSON.stringify(makeEventPayload()),
      });
      assert.equal(badSigRes.status, 401);
      assert.equal((badSigRes.json.error as { code: string }).code, 'INVALID_SIGNATURE');

      // HMAC header sent while secret is unconfigured fails closed with 503
      const hmacUnconfiguredRes = await callEventsApi(storage, {
        headers: {
          'Content-Type': 'application/json',
          'X-QBite-Signature': 'sha256=' + 'a'.repeat(64),
          'X-QBite-Timestamp': String(nowSec),
        },
        body: JSON.stringify(makeEventPayload()),
      });
      assert.equal(hmacUnconfiguredRes.status, 503);
      assert.equal((hmacUnconfiguredRes.json.error as { code: string }).code, 'HMAC_NOT_CONFIGURED');

      assert.equal((await storage.listQBiteEvents()).length, 0);
    } finally {
      globalThis.fetch = originalFetch;
      clearQBiteEventJwksCacheForTests();
    }
  });

  await t.test('2. Verifies Firebase RS256 ID Token via mocked JWKS, caches keys, and enforces CORS allowlist', async () => {
    clearQBiteEventJwksCacheForTests();
    const { privateKey, publicJwk } = await generateTestRsaSigningPair('kid-jwks-2');
    const storage = new DemoStorageAdapter();
    let jwksFetchCount = 0;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === FIREBASE_SECURE_TOKEN_JWKS_URL) {
        jwksFetchCount += 1;
        return new Response(JSON.stringify({ keys: [publicJwk] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    try {
      // Allowlisted preflight succeeds
      const preflightOk = await callEventsApi(storage, {
        method: 'OPTIONS',
        headers: { Origin: ALLOWED_ORIGIN },
      });
      assert.equal(preflightOk.status, 204);
      assert.equal(preflightOk.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN);

      // Disallowed external preflight rejected
      const preflightBad = await callEventsApi(storage, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example.com' },
      });
      assert.equal(preflightBad.status, 403);

      const jwt = await signTestJwt(privateKey, 'kid-jwks-2', validClaims({ sub: 'student-uid-alpha' }));
      const payload1 = makeEventPayload({ eventId: 'evt-firebase-0001' });
      const res1 = await callEventsApi(storage, {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
          Origin: ALLOWED_ORIGIN,
        },
        body: JSON.stringify(payload1),
      });

      assert.equal(res1.status, 201);
      assert.equal(res1.json.accepted, true);
      assert.equal(res1.json.duplicate, false);
      assert.equal(res1.json.authMethod, 'FIREBASE_ID_TOKEN');
      assert.match(String(res1.json.sourceId), /^qbite-spa:[a-f0-9]{12}$/);
      assert.equal(res1.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN);

      // Second request should reuse cached JWKS without re-fetching
      const payload2 = makeEventPayload({ eventId: 'evt-firebase-0002', service: 'kitchen-portal' });
      const res2 = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify(payload2),
      });
      assert.equal(res2.status, 201);
      assert.equal(jwksFetchCount, 1);

      // Unauthenticated GET must fail closed with 401
      const unauthList = await callEventsApi(storage, {
        method: 'GET',
        path: '/api/v1/qbite/events?limit=10',
      });
      assert.equal(unauthList.status, 401);

      // Non-admin Firebase student token must fail closed with 403 ADMIN_ROLE_REQUIRED
      const studentList = await callEventsApi(
        storage,
        {
          method: 'GET',
          path: '/api/v1/qbite/events?limit=10',
          headers: { Authorization: `Bearer ${jwt}` },
        },
        { NEXUS_ADMIN_EMAILS: 'admin@svce.ac.in' }
      );
      assert.equal(studentList.status, 403);
      assert.equal((studentList.json.error as { code: string }).code, 'ADMIN_ROLE_REQUIRED');

      // Allowlisted admin Firebase token can list sanitized events
      const adminJwt = await signTestJwt(
        privateKey,
        'kid-jwks-2',
        validClaims({ sub: 'admin-uid-1', email: 'admin@svce.ac.in' })
      );
      const listRes = await callEventsApi(
        storage,
        {
          method: 'GET',
          path: '/api/v1/qbite/events?limit=10',
          headers: { Authorization: `Bearer ${adminJwt}` },
        },
        { NEXUS_ADMIN_EMAILS: 'admin@svce.ac.in' }
      );
      assert.equal(listRes.status, 200);
      const events = listRes.json.events as Array<{ eventId: string; simulated: boolean; sourceId: string }>;
      assert.equal(events.length, 2);
      assert.ok(events.every((e) => e.simulated === false));
      assert.ok(events.every((e) => !e.sourceId.includes('student-uid-alpha')));
    } finally {
      globalThis.fetch = originalFetch;
      clearQBiteEventJwksCacheForTests();
    }
  });

  await t.test('3. Verifies prepared HMAC-SHA256 server-to-server interface and rejects tampered/stale signatures', async () => {
    const storage = new DemoStorageAdapter();
    const env: WorkerEnv = {
      QBITE_EVENT_INGEST_SECRET: 'super-strong-qbite-relay-test-secret-0123456789',
    };
    const nowSec = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify(
      makeEventPayload({
        eventId: 'evt-hmac-relay-01',
        eventType: 'KITCHEN_QUEUE_LAG',
        service: 'kitchen-portal',
        severity: 'MEDIUM',
      })
    );
    const validSig = await computeQBiteHmacSignature(env.QBITE_EVENT_INGEST_SECRET!, nowSec, rawBody);

    const okRes = await callEventsApi(
      storage,
      {
        headers: {
          'Content-Type': 'application/json',
          'X-QBite-Signature': validSig,
          'X-QBite-Timestamp': nowSec,
          'X-QBite-Source': 'qbite-worker-relay',
        },
        body: rawBody,
      },
      env
    );
    assert.equal(okRes.status, 201);
    assert.equal(okRes.json.authMethod, 'HMAC_SHA256');
    assert.equal(okRes.json.sourceId, 'qbite-worker-relay');

    // Tampered body with previous signature -> 401
    const tamperedBody = rawBody.replace('MEDIUM', 'CRITICAL');
    const tamperedRes = await callEventsApi(
      storage,
      {
        headers: {
          'Content-Type': 'application/json',
          'X-QBite-Signature': validSig,
          'X-QBite-Timestamp': nowSec,
        },
        body: tamperedBody,
      },
      env
    );
    assert.equal(tamperedRes.status, 401);

    // Stale replay timestamp -> 401
    const staleSec = String(Math.floor(Date.now() / 1000) - 900);
    const staleSig = await computeQBiteHmacSignature(env.QBITE_EVENT_INGEST_SECRET!, staleSec, rawBody);
    const staleRes = await callEventsApi(
      storage,
      {
        headers: {
          'Content-Type': 'application/json',
          'X-QBite-Signature': staleSig,
          'X-QBite-Timestamp': staleSec,
        },
        body: rawBody,
      },
      env
    );
    assert.equal(staleRes.status, 401);
  });

  await t.test('4. Protects against duplicate events for the same (sourceId, eventId)', async () => {
    clearQBiteEventJwksCacheForTests();
    const { privateKey, publicJwk } = await generateTestRsaSigningPair('kid-dup-3');
    const storage = new DemoStorageAdapter();

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
      })) as typeof fetch;

    try {
      const jwt = await signTestJwt(privateKey, 'kid-dup-3', validClaims({ sub: 'dup-uid-1' }));
      const fixedPayload = JSON.stringify(makeEventPayload({ eventId: 'evt-duplicate-check-99' }));

      const first = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: fixedPayload,
      });
      assert.equal(first.status, 201);
      assert.equal(first.json.accepted, true);
      assert.equal(first.json.duplicate, false);

      const second = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: fixedPayload,
      });
      assert.equal(second.status, 200);
      assert.equal(second.json.accepted, false);
      assert.equal(second.json.duplicate, true);
      assert.equal(second.json.ingestId, first.json.ingestId);

      const stored = await storage.listQBiteEvents();
      assert.equal(stored.length, 1);
    } finally {
      globalThis.fetch = originalFetch;
      clearQBiteEventJwksCacheForTests();
    }
  });

  await t.test('5. Strips PII fields and browser-supplied roles, redacts sensitive strings, and enforces payload validation', async () => {
    clearQBiteEventJwksCacheForTests();
    const { privateKey, publicJwk } = await generateTestRsaSigningPair('kid-pii-4');
    const storage = new DemoStorageAdapter();

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
      })) as typeof fetch;

    try {
      const jwt = await signTestJwt(privateKey, 'kid-pii-4', validClaims({ sub: 'student-uid-pii' }));
      const payloadWithPii = {
        eventId: 'evt-pii-sanitize-01',
        eventType: 'CLIENT_RUNTIME_ERROR',
        service: 'student-portal',
        severity: 'MEDIUM',
        occurredAt: new Date().toISOString(),
        role: 'admin',
        isAdmin: true,
        userEmail: 'student123@svce.ac.in',
        userId: 'raw-student-uid-leak',
        phone: '9876543210',
        notes: 'Extra onion please',
        summary:
          'Failed checkout for student123@svce.ac.in phone 9876543210 with Bearer eyJhbGciOiJIUzI1NiJ9.payload123.sig456',
        metrics: {
          userEmail: 'nested-leak@svce.ac.in',
          token: 'secret-token-value',
          httpStatus: 500,
          retryCount: 2,
        },
      };

      const res = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify(payloadWithPii),
      });
      assert.equal(res.status, 201);

      const stripped = res.json.strippedPiiFields as string[];
      assert.ok(stripped.includes('role'));
      assert.ok(stripped.includes('isAdmin'));
      assert.ok(stripped.includes('userEmail'));
      assert.ok(stripped.includes('userId'));
      assert.ok(stripped.includes('phone'));
      assert.ok(stripped.includes('notes'));
      assert.ok(stripped.includes('metrics.userEmail'));
      assert.ok(stripped.includes('metrics.token'));

      const stored = (await storage.listQBiteEvents())[0];
      assert.ok(stored);
      const serializedRecord = JSON.stringify(stored);
      assert.ok(!serializedRecord.includes('student123@svce.ac.in'));
      assert.ok(!serializedRecord.includes('nested-leak@svce.ac.in'));
      assert.ok(!serializedRecord.includes('raw-student-uid-leak'));
      assert.ok(!serializedRecord.includes('9876543210'));
      assert.ok(!serializedRecord.includes('secret-token-value'));
      assert.ok(!serializedRecord.includes('eyJhbGciOiJIUzI1NiJ9'));
      assert.ok(!serializedRecord.includes('Extra onion please'));
      assert.match(stored.summary, /\[REDACTED_EMAIL\]/);
      assert.match(stored.summary, /\[REDACTED_PHONE\]/);
      assert.match(stored.summary, /Bearer \[REDACTED_TOKEN\]/);
      assert.equal(stored.metrics.httpStatus, 500);
      assert.equal(stored.metrics.retryCount, 2);

      // Verify audit log also contains zero raw PII values
      const audits = await storage.listAuditLogs();
      const ingestAudit = audits.find((a) => a.eventType === 'QBITE_EVENT_INGESTED');
      assert.ok(ingestAudit);
      const auditSerialized = JSON.stringify(ingestAudit);
      assert.ok(!auditSerialized.includes('student123@svce.ac.in'));
      assert.ok(!auditSerialized.includes('raw-student-uid-leak'));

      // Oversized payload (>32KB) rejected with 413
      const hugeRes = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify(makeEventPayload({ summary: 'X'.repeat(34_000) })),
      });
      assert.equal(hugeRes.status, 413);

      // Invalid eventType / service / timestamp rejected with 400
      const badTypeRes = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify(makeEventPayload({ eventType: 'DROP_DATABASE' })),
      });
      assert.equal(badTypeRes.status, 400);

      const badServiceRes = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify(makeEventPayload({ service: 'unknown-service' })),
      });
      assert.equal(badServiceRes.status, 400);

      const staleOccurredRes = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify(
          makeEventPayload({ occurredAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString() })
        ),
      });
      assert.equal(staleOccurredRes.status, 400);
    } finally {
      globalThis.fetch = originalFetch;
      clearQBiteEventJwksCacheForTests();
    }
  });

  await t.test('6. Preserves SIMULATION mode, synthetic scenarios, and never triggers auto-recovery', async () => {
    clearQBiteEventJwksCacheForTests();
    const { privateKey, publicJwk } = await generateTestRsaSigningPair('kid-sim-5');
    const storage = new DemoStorageAdapter();
    await storage.ensureInitialized();

    const baselineIncidents = await storage.listIncidents();
    const baselineExecutions = await storage.listExecutions();
    const baselinePlans = await storage.listRecoveryPlans();

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
      })) as typeof fetch;

    try {
      const jwt = await signTestJwt(privateKey, 'kid-sim-5', validClaims());
      const res = await callEventsApi(storage, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify(
          makeEventPayload({
            eventId: 'evt-sim-isolation-01',
            severity: 'CRITICAL',
          })
        ),
      });
      assert.equal(res.status, 201);

      assert.equal(await storage.getIntegrationMode(), 'SIMULATION');
      assert.equal((await storage.listIncidents()).length, baselineIncidents.length);
      assert.equal((await storage.listExecutions()).length, baselineExecutions.length);
      assert.equal((await storage.listRecoveryPlans()).length, baselinePlans.length);

      // Integration status reports eventIngestion endpoint & count without exposing secrets
      const statusRes = await callEventsApi(
        storage,
        { method: 'GET', path: '/api/v1/integration/status' },
        { QBITE_EVENT_INGEST_SECRET: 'super-secret-value-never-returned-12345' }
      );
      assert.equal(statusRes.status, 200);
      const integration = statusRes.json.integration as {
        activeMode: string;
        eventIngestion: {
          endpoint: string;
          hmacConfigured: boolean;
          totalIngestedEvents: number;
        };
      };
      assert.equal(integration.activeMode, 'SIMULATION');
      assert.equal(integration.eventIngestion.endpoint, '/api/v1/qbite/events');
      assert.equal(integration.eventIngestion.hmacConfigured, true);
      assert.equal(integration.eventIngestion.totalIngestedEvents, 1);
      assert.ok(!JSON.stringify(statusRes.json).includes('super-secret-value-never-returned-12345'));
    } finally {
      globalThis.fetch = originalFetch;
      clearQBiteEventJwksCacheForTests();
    }
  });

  await t.test('7. Enforces per-IP and per-user rate limits with 429 and Retry-After', async () => {
    clearQBiteEventJwksCacheForTests();
    const { privateKey, publicJwk } = await generateTestRsaSigningPair('kid-rl-6');
    const storage = new DemoStorageAdapter();

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
      })) as typeof fetch;

    try {
      const env: WorkerEnv = {
        QBITE_RATE_LIMIT_IP_MAX: '5',
        QBITE_RATE_LIMIT_USER_MAX: '2',
      };
      const jwt = await signTestJwt(privateKey, 'kid-rl-6', validClaims({ sub: 'rl-user-1' }));

      // 2 requests succeed for rl-user-1 from IP-A
      for (let i = 1; i <= 2; i++) {
        const res = await callEventsApi(
          storage,
          {
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${jwt}`,
              'CF-Connecting-IP': '203.0.113.10',
            },
            body: JSON.stringify(makeEventPayload({ eventId: `evt-rl-user-${i}` })),
          },
          env
        );
        assert.equal(res.status, 201);
        assert.equal(res.headers.get('X-RateLimit-Limit'), '2');
      }

      // 3rd request from same Firebase user (even from another IP) hits per-caller limit
      const userBlocked = await callEventsApi(
        storage,
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${jwt}`,
            'CF-Connecting-IP': '203.0.113.11',
          },
          body: JSON.stringify(makeEventPayload({ eventId: 'evt-rl-user-3' })),
        },
        env
      );
      assert.equal(userBlocked.status, 429);
      assert.equal((userBlocked.json.error as { code: string }).code, 'RATE_LIMITED');
      assert.ok(Number(userBlocked.headers.get('Retry-After')) >= 1);

      // Unauthenticated flood from IP-B hits per-IP limit (5 max -> 6th returns 429 before auth)
      for (let i = 1; i <= 5; i++) {
        const res = await callEventsApi(
          storage,
          {
            headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.99' },
            body: JSON.stringify(makeEventPayload({ eventId: `evt-rl-ip-${i}` })),
          },
          env
        );
        assert.equal(res.status, 401);
      }
      const ipBlocked = await callEventsApi(
        storage,
        {
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.99' },
          body: JSON.stringify(makeEventPayload({ eventId: 'evt-rl-ip-6' })),
        },
        env
      );
      assert.equal(ipBlocked.status, 429);
      assert.ok(Number(ipBlocked.headers.get('Retry-After')) >= 1);
    } finally {
      globalThis.fetch = originalFetch;
      clearQBiteEventJwksCacheForTests();
    }
  });

  await t.test('8. Enforces production Worker Firestore config, strict CORS origins, and operator read auth', async () => {
    // Production Worker entry MUST fail closed with 503 when Firestore config is missing (no DemoStorageAdapter fallback)
    const prodNoDbRes = await workerEntry.fetch(
      new Request('https://nexus-ai-incident-intelligence.example.workers.dev/api/v1/health'),
      {
        ENVIRONMENT: 'production',
        STORAGE_MODE: 'firestore',
      }
    );
    assert.equal(prodNoDbRes.status, 503);
    const prodNoDbJson = (await prodNoDbRes.json()) as { error?: { code?: string } };
    assert.equal(prodNoDbJson.error?.code, 'FIRESTORE_CONFIG_MISSING');

    const prodLegacyStorageModeRes = await workerEntry.fetch(
      new Request('https://nexus-ai-incident-intelligence.example.workers.dev/api/v1/incidents'),
      {
        ENVIRONMENT: 'production',
        STORAGE_MODE: 'demo',
      }
    );
    assert.equal(prodLegacyStorageModeRes.status, 503);
    const prodLegacyJson = (await prodLegacyStorageModeRes.json()) as { error?: { code?: string } };
    assert.equal(prodLegacyJson.error?.code, 'FIRESTORE_CONFIG_MISSING');

    // Production CORS rejects wildcard '*' or http:// origins
    const storage = new DemoStorageAdapter();
    const prodCorsBad = await callEventsApi(
      storage,
      {
        method: 'OPTIONS',
        headers: { Origin: 'http://insecure.example.com' },
      },
      {
        ENVIRONMENT: 'production',
        QBITE_ALLOWED_ORIGINS: '*,http://insecure.example.com,https://qbite-svce-cafe.manojreddy8022.workers.dev',
      }
    );
    assert.equal(prodCorsBad.status, 403);

    const prodCorsWildcardPost = await callEventsApi(
      storage,
      {
        method: 'POST',
        headers: { Origin: 'https://evil.example.com', 'Content-Type': 'application/json' },
        body: '{}',
      },
      {
        ENVIRONMENT: 'production',
        QBITE_ALLOWED_ORIGINS: '*',
      }
    );
    assert.equal(prodCorsWildcardPost.status, 403);

    // Operator token & HMAC authentication on GET /api/v1/qbite/events
    const opsEnv: WorkerEnv = {
      NEXUS_OPS_TOKEN: 'ops-bearer-secret-token-0123456789',
      QBITE_EVENT_INGEST_SECRET: 'hmac-ingest-secret-value-0123456789',
    };
    const opsGet = await callEventsApi(
      storage,
      {
        method: 'GET',
        path: '/api/v1/qbite/events',
        headers: { Authorization: `Bearer ${opsEnv.NEXUS_OPS_TOKEN}` },
      },
      opsEnv
    );
    assert.equal(opsGet.status, 200);

    const ts = String(Math.floor(Date.now() / 1000));
    const hmacGetSig = await computeQBiteHmacSignature(opsEnv.QBITE_EVENT_INGEST_SECRET!, ts, '');
    const hmacGet = await callEventsApi(
      storage,
      {
        method: 'GET',
        path: '/api/v1/qbite/events',
        headers: {
          'X-QBite-Signature': hmacGetSig,
          'X-QBite-Timestamp': ts,
        },
      },
      opsEnv
    );
    assert.equal(hmacGet.status, 200);

    // AI Studio preview origin allowed for NEXUS dashboard CORS on /api/v1/qbite/events while malicious origins stay blocked
    const previewOrigin = 'https://ais-dev-5vs3ykmsoq7ezvriccbr4r-316718521676.asia-southeast1.run.app';
    const previewPreflight = await callEventsApi(
      storage,
      {
        method: 'OPTIONS',
        path: '/api/v1/qbite/events',
        headers: { Origin: previewOrigin },
      },
      { ...opsEnv, ENVIRONMENT: 'production' }
    );
    assert.equal(previewPreflight.status, 204);
    assert.equal(previewPreflight.headers.get('Access-Control-Allow-Origin'), previewOrigin);

    const previewGet = await callEventsApi(
      storage,
      {
        method: 'GET',
        path: '/api/v1/qbite/events',
        headers: {
          Origin: previewOrigin,
          Authorization: `Bearer ${opsEnv.NEXUS_OPS_TOKEN}`,
        },
      },
      { ...opsEnv, ENVIRONMENT: 'production' }
    );
    assert.equal(previewGet.status, 200);
    assert.equal(previewGet.headers.get('Access-Control-Allow-Origin'), previewOrigin);

    // Verify all 8 operational event types validate cleanly via HMAC ingest
    const allEightTypes = [
      'ORDER_WRITE_FAILURE',
      'ORDER_STATUS_STALL',
      'KITCHEN_QUEUE_LAG',
      'MENU_SYNC_MISMATCH',
      'NOTIFICATION_DELIVERY_FAILURE',
      'CANTEEN_SETTINGS_CHANGED',
      'CLIENT_RUNTIME_ERROR',
      'SERVICE_LATENCY_SPIKE',
    ];
    for (let i = 0; i < allEightTypes.length; i += 1) {
      const eventType = allEightTypes[i];
      const payload = JSON.stringify(
        makeEventPayload({
          eventId: `evt-all-8-${i + 1}-${eventType.toLowerCase()}`,
          eventType,
        })
      );
      const sig = await computeQBiteHmacSignature(opsEnv.QBITE_EVENT_INGEST_SECRET!, ts, payload);
      const res = await callEventsApi(
        storage,
        {
          method: 'POST',
          path: '/api/v1/qbite/events',
          headers: {
            'Content-Type': 'application/json',
            'X-QBite-Signature': sig,
            'X-QBite-Timestamp': ts,
          },
          body: payload,
        },
        opsEnv
      );
      assert.equal(res.status, 201, `Expected 201 for eventType=${eventType}`);
    }
  });
});
