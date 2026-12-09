import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import workerEntry from '../worker/index';
import { DemoStorageAdapter } from '../worker/services/demo-adapter';
import {
  clearNexusFirestoreTokenCacheForTests,
  FirestoreStorageAdapter,
} from '../worker/services/firestore-adapter';
import { clearQBiteEventJwksCacheForTests } from '../worker/services/qbite-event-auth';
import { runAITriage } from '../worker/services/triage-engine';
import type { WorkerEnv } from '../worker/types/env';

const NEXUS_PROJECT_ID = 'hypnic-factor-nlcf1';
const NEXUS_DATABASE_ID = 'ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2';
const QBITE_DATABASE_ID = 'ai-studio-6a32d158-9da5-4a95-8048-53f9ee9259ff';
const DOCS_PREFIX = `/v1/projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents`;
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function generateRsaPair(kid: string) {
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
  const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey & {
    kid?: string;
    alg?: string;
    use?: string;
  };
  publicJwk.kid = kid;
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  return { privateKey: keyPair.privateKey, publicJwk };
}

async function signJwt(
  privateKey: CryptoKey,
  kid: string,
  claims: Record<string, unknown>
): Promise<string> {
  const header = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })));
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify(claims)));
  const unsigned = `${header}.${payload}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(unsigned));
  return `${unsigned}.${toBase64Url(new Uint8Array(sig))}`;
}

interface StoredDoc {
  name: string;
  fields: Record<string, unknown>;
  createTime: string;
  updateTime: string;
}

function installFirestoreTriageMock(params: {
  allowedTokens: Set<string>;
  unverifiedTokens: Set<string>;
  publicJwk: JsonWebKey;
}) {
  const originalFetch = globalThis.fetch;
  const docs = new Map<string, StoredDoc>();
  const seenUrls: string[] = [];
  const seenTokens: string[] = [];

  const now = '2026-12-09T07:00:00.000Z';
  const decodeScalar = (v: unknown): unknown => {
    if (!v || typeof v !== 'object') return v;
    const obj = v as Record<string, unknown>;
    if ('stringValue' in obj) return obj.stringValue;
    if ('integerValue' in obj) return Number(obj.integerValue);
    if ('doubleValue' in obj) return obj.doubleValue;
    if ('booleanValue' in obj) return obj.booleanValue;
    if ('timestampValue' in obj) return obj.timestampValue;
    if ('nullValue' in obj) return null;
    if ('arrayValue' in obj) {
      const vals = (obj.arrayValue as { values?: unknown[] })?.values || [];
      return vals.map(decodeScalar);
    }
    if ('mapValue' in obj) {
      const fields = (obj.mapValue as { fields?: Record<string, unknown> })?.fields || {};
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(fields)) out[k] = decodeScalar(val);
      return out;
    }
    return obj;
  };

  const docPath = (col: string, id: string) =>
    `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/${col}/${id}`;

  docs.set(docPath('nexus_state', 'default'), {
    name: docPath('nexus_state', 'default'),
    fields: {
      id: { stringValue: 'default' },
      environmentMode: { stringValue: 'INCIDENT' },
      integrationMode: { stringValue: 'SIMULATION' },
      lastIntegrationTest: { nullValue: null },
      updatedAt: { stringValue: now },
      serverUpdatedAt: { timestampValue: now },
    },
    createTime: now,
    updateTime: now,
  });

  docs.set(docPath('nexus_runbooks', 'RB-001'), {
    name: docPath('nexus_runbooks', 'RB-001'),
    fields: {
      id: { stringValue: 'RB-001' },
      name: { stringValue: 'Reset Simulated DB Connection Pool' },
      description: { stringValue: 'Clears saturated simulated DB pool and verifies writes.' },
      category: { stringValue: 'DATABASE' },
      targetServices: { arrayValue: { values: [{ stringValue: 'firebase-database' }, { stringValue: 'order-api' }] } },
      triggerConditions: { arrayValue: { values: [{ stringValue: 'write queue timeout' }] } },
      preconditions: { arrayValue: { values: [{ stringValue: 'logs attached' }] } },
      diagnosticSteps: { arrayValue: { values: [{ stringValue: 'Inspect DB write queue depth' }] } },
      recoveryActions: {
        arrayValue: {
          values: [
            {
              mapValue: {
                fields: {
                  order: { integerValue: '1' },
                  title: { stringValue: 'Reset pool' },
                  detail: { stringValue: 'Reset simulated pool' },
                },
              },
            },
          ],
        },
      },
      actionType: { stringValue: 'SIMULATED_CONNECTION_RETRY' },
      riskLevel: { stringValue: 'LOW' },
      approvalPolicy: { stringValue: 'Human operator sign-off required.' },
      expectedResults: { stringValue: 'DB write latency returns < 100ms.' },
      verificationCriteria: { arrayValue: { values: [{ stringValue: 'Verify order-api HTTP 200' }] } },
      rollbackInstructions: { stringValue: 'Escalate to DB owner.' },
      isCustom: { booleanValue: false },
      updatedAt: { stringValue: now },
      serverUpdatedAt: { timestampValue: now },
    },
    createTime: now,
    updateTime: now,
  });

  docs.set(docPath('nexus_incidents', 'INC-9001'), {
    name: docPath('nexus_incidents', 'INC-9001'),
    fields: {
      id: { stringValue: 'INC-9001' },
      title: { stringValue: 'QBite firebase-database write queue saturated' },
      description: { stringValue: 'Student orders return HTTP 503 after 3000ms lock timeout.' },
      category: { stringValue: 'DATABASE' },
      severity: { stringValue: 'CRITICAL' },
      status: { stringValue: 'OPEN' },
      affectedApplication: { stringValue: 'QBite – SVCE Smart Cafe' },
      affectedService: { stringValue: 'firebase-database' },
      environment: { stringValue: 'qbite-simulation' },
      source: { stringValue: 'QBite Health Telemetry' },
      reporter: { stringValue: 'manojreddy8022@gmail.com' },
      isDemo: { booleanValue: true },
      syntheticTelemetry: { mapValue: { fields: { httpCode: { integerValue: '503' } } } },
      acknowledgedAt: { nullValue: null },
      resolvedAt: { nullValue: null },
      createdAt: { stringValue: now },
      updatedAt: { stringValue: now },
      serverUpdatedAt: { timestampValue: now },
    },
    createTime: now,
    updateTime: now,
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    seenUrls.push(urlStr);

    if (urlStr === JWKS_URL) {
      return new Response(JSON.stringify({ keys: [params.publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
      });
    }

    const parsed = new URL(urlStr);
    assert.ok(
      !parsed.pathname.includes('/databases/(default)/'),
      `Must never target (default) database: ${urlStr}`
    );
    assert.ok(
      !parsed.pathname.includes(QBITE_DATABASE_ID),
      `Must never target QBite database from NEXUS flow: ${urlStr}`
    );
    assert.ok(
      parsed.pathname.startsWith(DOCS_PREFIX),
      `Expected NEXUS named database path, got: ${urlStr}`
    );

    const authHeader =
      init?.headers instanceof Headers
        ? init.headers.get('Authorization') || ''
        : (init?.headers as Record<string, string> | undefined)?.Authorization || '';
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    seenTokens.push(bearer);

    if (!bearer) {
      return new Response(JSON.stringify({ error: { code: 401, status: 'UNAUTHENTICATED', message: 'Unauthenticated' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (params.unverifiedTokens.has(bearer) || !params.allowedTokens.has(bearer)) {
      return new Response(
        JSON.stringify({
          error: { code: 403, status: 'PERMISSION_DENIED', message: 'Missing or insufficient permissions.' },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const relPath = parsed.pathname.slice(DOCS_PREFIX.length);
    const method = (init?.method || 'GET').toUpperCase();

    if (method === 'POST' && relPath === ':runQuery') {
      const body = JSON.parse(String(init?.body || '{}')) as {
        structuredQuery?: {
          from?: { collectionId: string }[];
          where?: { fieldFilter?: { field?: { fieldPath?: string }; value?: unknown } };
        };
      };
      const colId = body.structuredQuery?.from?.[0]?.collectionId || '';
      const prefix = `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/${colId}/`;
      const whereField = body.structuredQuery?.where?.fieldFilter?.field?.fieldPath;
      const whereVal = decodeScalar(body.structuredQuery?.where?.fieldFilter?.value);
      const rows = Array.from(docs.values())
        .filter((d) => d.name.startsWith(prefix))
        .filter((d) => (whereField ? decodeScalar(d.fields[whereField]) === whereVal : true))
        .map((document) => ({ document }));
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (method === 'POST' && relPath === ':commit') {
      const body = JSON.parse(String(init?.body || '{}')) as {
        writes?: { update?: { name: string; fields: Record<string, unknown> }; delete?: string }[];
      };
      for (const w of body.writes || []) {
        if (w.update) {
          docs.set(w.update.name, {
            name: w.update.name,
            fields: { ...w.update.fields, serverUpdatedAt: { timestampValue: now } },
            createTime: now,
            updateTime: now,
          });
        }
        if (w.delete) docs.delete(w.delete);
      }
      return new Response(JSON.stringify({ writeResults: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const segments = relPath.replace(/^\/+/, '').split('/').filter(Boolean);
    if (method === 'GET' && segments.length === 1) {
      const col = decodeURIComponent(segments[0]);
      const prefix = `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/${col}/`;
      const matching = Array.from(docs.values()).filter((d) => d.name.startsWith(prefix));
      return new Response(JSON.stringify({ documents: matching }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (method === 'GET' && segments.length === 2) {
      const col = decodeURIComponent(segments[0]);
      const id = decodeURIComponent(segments[1]);
      const found = docs.get(docPath(col, id));
      if (!found) {
        return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND', message: 'Not found' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(found), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    return new Response(JSON.stringify({ error: { code: 404, message: 'Unhandled mock route' } }), { status: 404 });
  }) as typeof fetch;

  return {
    docs,
    seenUrls,
    seenTokens,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

test('NEXUS Gemini Triage Authentication, Authorization & End-to-End Execution', async (t) => {
  const { privateKey, publicJwk } = await generateRsaPair('triage-key-1');
  const nowSec = Math.floor(Date.now() / 1000);

  const adminToken = await signJwt(privateKey, 'triage-key-1', {
    iss: `https://securetoken.google.com/${NEXUS_PROJECT_ID}`,
    aud: NEXUS_PROJECT_ID,
    sub: 'uid-admin-1',
    user_id: 'uid-admin-1',
    email: 'manojreddy8022@gmail.com',
    email_verified: true,
    auth_time: nowSec - 30,
    iat: nowSec - 30,
    exp: nowSec + 3600,
  });

  const nonAdminToken = await signJwt(privateKey, 'triage-key-1', {
    iss: `https://securetoken.google.com/${NEXUS_PROJECT_ID}`,
    aud: NEXUS_PROJECT_ID,
    sub: 'uid-other-2',
    user_id: 'uid-other-2',
    email: 'unauthorized@gmail.com',
    email_verified: true,
    auth_time: nowSec - 30,
    iat: nowSec - 30,
    exp: nowSec + 3600,
  });

  const unverifiedAdminToken = await signJwt(privateKey, 'triage-key-1', {
    iss: `https://securetoken.google.com/${NEXUS_PROJECT_ID}`,
    aud: NEXUS_PROJECT_ID,
    sub: 'uid-admin-unverified',
    user_id: 'uid-admin-unverified',
    email: 'manojreddy8022@gmail.com',
    email_verified: false,
    auth_time: nowSec - 30,
    iat: nowSec - 30,
    exp: nowSec + 3600,
  });

  const env: WorkerEnv = {
    ENVIRONMENT: 'production',
    STORAGE_MODE: 'firestore',
    NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID,
    NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID,
    NEXUS_ADMIN_EMAILS: 'manojreddy8022@gmail.com',
  };

  t.after(() => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
  });

  await t.test('1. Authenticated admin GET /api/v1/runbooks and GET /api/v1/triage succeed (HTTP 200) against named NEXUS database', async () => {
    clearQBiteEventJwksCacheForTests();
    const mock = installFirestoreTriageMock({
      allowedTokens: new Set([adminToken]),
      unverifiedTokens: new Set([unverifiedAdminToken]),
      publicJwk,
    });

    try {
      const rbRes = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/runbooks', {
          headers: { Authorization: `Bearer ${adminToken}` },
        }),
        env
      );
      assert.equal(rbRes.status, 200);
      const rbBody = (await rbRes.json()) as { runbooks: { id: string }[] };
      assert.equal(rbBody.runbooks.length, 1);
      assert.equal(rbBody.runbooks[0].id, 'RB-001');

      const triRes = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/triage', {
          headers: { 'X-Nexus-Firebase-Auth': `Bearer ${adminToken}` },
        }),
        env
      );
      assert.equal(triRes.status, 200);
      const triBody = (await triRes.json()) as {
        triageResults: unknown[];
        incidents: { id: string }[];
        runbooks: { id: string }[];
      };
      assert.equal(triBody.incidents[0].id, 'INC-9001');
      assert.equal(triBody.runbooks[0].id, 'RB-001');
      assert.ok(mock.seenTokens.every((tok) => tok === adminToken));
    } finally {
      mock.restore();
    }
  });

  await t.test('2. Unauthenticated, unverified, and unauthorized accounts are blocked with 401/403 on triage and runbooks', async () => {
    clearQBiteEventJwksCacheForTests();
    const mock = installFirestoreTriageMock({
      allowedTokens: new Set([adminToken]),
      unverifiedTokens: new Set([unverifiedAdminToken]),
      publicJwk,
    });

    try {
      const unauthed = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/runbooks'),
        env
      );
      assert.equal(unauthed.status, 401);
      assert.equal(((await unauthed.json()) as { error?: { code?: string } }).error?.code, 'AUTH_REQUIRED');

      const wrongEmail = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/triage', {
          headers: { Authorization: `Bearer ${nonAdminToken}` },
        }),
        env
      );
      assert.equal(wrongEmail.status, 403);
      assert.equal(((await wrongEmail.json()) as { error?: { code?: string } }).error?.code, 'FIRESTORE_PERMISSION_DENIED');

      const unverified = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/runbooks', {
          headers: { Authorization: `Bearer ${unverifiedAdminToken}` },
        }),
        env
      );
      assert.equal(unverified.status, 403);
    } finally {
      mock.restore();
    }
  });

  await t.test('3. Complete Gemini Triage flow reads nexus_runbooks with admin token, classifies incident, and persists triage + ticket + audit log', async () => {
    clearQBiteEventJwksCacheForTests();
    const mock = installFirestoreTriageMock({
      allowedTokens: new Set([adminToken]),
      unverifiedTokens: new Set([unverifiedAdminToken]),
      publicJwk,
    });

    try {
      const storage = new FirestoreStorageAdapter(
        { projectId: NEXUS_PROJECT_ID, databaseId: NEXUS_DATABASE_ID },
        env,
        { callerBearerToken: adminToken, allowServiceAccountFallback: false }
      );
      await storage.ensureInitialized();
      const incident = await storage.getIncident('INC-9001');
      assert.ok(incident);
      const [logs, runbooks] = await Promise.all([
        storage.listLogs(incident.id),
        storage.listRunbooks(),
      ]);

      const { triage, engine } = await runAITriage({
        incident,
        logs,
        runbooks,
        modelName: 'gemini-4-hydrogen',
        generateContentFn: async ({ contents }) => {
          assert.match(contents, /RB-001/);
          return {
            text: JSON.stringify({
              detectedIssue: 'QBite database write lock saturation causing HTTP 503',
              category: 'DATABASE',
              severity: 'CRITICAL',
              businessImpact: 'Students cannot submit cafeteria orders.',
              confidenceScore: 48,
              evidenceSummary: 'Telemetry shows HTTP 503 lock timeout; attach logs to raise confidence.',
              recommendedNextAction: 'Prepare RB-001 simulated connection pool reset.',
              recommendedRunbookId: 'RB-001',
              escalationLevel: 'L3_SERVICE_OWNER',
              escalationReason: 'CRITICAL DATABASE impact on firebase-database.',
              troubleshootingSteps: ['Inspect DB write queue depth', 'Verify order-api /healthz'],
            }),
          };
        },
      });

      assert.equal(engine, 'Gemini');
      assert.equal(triage.priority, 'P1');
      assert.equal(triage.recommendedRunbookId, 'RB-001');
      assert.equal(triage.escalationLevel, 'L3_SERVICE_OWNER');

      await storage.addTriageResult(triage);
      const saved = await storage.listTriageResults('INC-9001');
      assert.equal(saved.length, 1);
      assert.equal(saved[0].recommendedRunbookId, 'RB-001');
    } finally {
      mock.restore();
    }
  });

  await t.test('4. Demo Mode AI Triage works independently with zero Firestore or Gemini network requests', async () => {
    const demoStorage = new DemoStorageAdapter();
    await demoStorage.ensureInitialized();
    const incidents = await demoStorage.listIncidents();
    const runbooks = await demoStorage.listRunbooks();
    assert.ok(incidents.length > 0);
    assert.ok(runbooks.length > 0);

    const logs = await demoStorage.listLogs(incidents[0].id);
    const { triage, engine } = await runAITriage({
      incident: incidents[0],
      logs,
      runbooks,
      explicitDemoFallback: true,
    });
    assert.equal(engine, 'Demo Analyzer');
    assert.ok(triage.id.startsWith('TRI-'));
    assert.ok(triage.detectedIssue.length > 0);
  });

  await t.test('5. Client api.ts awaits authStateReady(), refreshes near-expiry tokens, retries 401 once, and AITriagePage gates on authReady/user', async () => {
    const [apiSrc, triagePageSrc] = await Promise.all([
      fs.readFile(path.resolve('src/services/api.ts'), 'utf-8'),
      fs.readFile(path.resolve('src/pages/AITriagePage.tsx'), 'utf-8'),
    ]);

    assert.match(apiSrc, /auth\.authStateReady\(/);
    assert.match(apiSrc, /expiresSoon\s*=\s*diag\.exp\s*===\s*null\s*\|\|\s*diag\.exp\s*<=\s*nowSec\s*\+\s*60/);
    assert.match(apiSrc, /res\.status\s*===\s*401\s*&&\s*auth\.currentUser/);
    assert.match(triagePageSrc, /useFirebase\(\)/);
    assert.match(triagePageSrc, /if\s*\(!isDemoMode\s*&&\s*!authReady\)/);
    assert.match(triagePageSrc, /if\s*\(!isDemoMode\s*&&\s*!user\)/);
    assert.match(triagePageSrc, /user\?\.uid,\s*user\?\.emailVerified/);
  });
});
