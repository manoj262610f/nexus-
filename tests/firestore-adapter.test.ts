import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import workerEntry from '../worker/index';
import {
  clearNexusFirestoreTokenCacheForTests,
  FirestoreAdapterAuthError,
  FirestoreStorageAdapter,
} from '../worker/services/firestore-adapter';
import {
  clearQBiteEventJwksCacheForTests,
  computeQBiteHmacSignature,
  diagnoseFirebaseIdTokenClaims,
} from '../worker/services/qbite-event-auth';
import type { WorkerEnv } from '../worker/types/env';

const NEXUS_PROJECT_ID = 'hypnic-factor-nlcf1';
const NEXUS_DATABASE_ID = 'ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2';
const DOCS_PREFIX = `/v1/projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents`;
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function generateRsaPairWithPkcs8Pem(kid: string) {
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

  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
  const base64 = Buffer.from(pkcs8).toString('base64');
  const wrapped = base64.match(/.{1,64}/g)?.join('\n') || base64;
  const privateKeyPem = `-----BEGIN PRIVATE KEY-----\n${wrapped}\n-----END PRIVATE KEY-----`;

  return {
    privateKey: keyPair.privateKey,
    publicJwk,
    privateKeyPem,
  };
}

async function signFirebaseJwt(
  privateKey: CryptoKey,
  kid: string,
  claims: Record<string, unknown>
): Promise<string> {
  const header = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })));
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify(claims)));
  const unsigned = `${header}.${payload}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(unsigned)
  );
  return `${unsigned}.${toBase64Url(new Uint8Array(sig))}`;
}

interface StoredDoc {
  name: string;
  fields: Record<string, unknown>;
  createTime: string;
  updateTime: string;
}

class InMemoryFirestoreRestMock {
  public readonly docs = new Map<string, StoredDoc>();
  public readonly seenAuthTokens: string[] = [];
  public readonly seenUrls: string[] = [];
  public oauthTokenRequests = 0;
  public injectNextCommitConflictOnce = false;
  private txCounter = 0;
  private updateVersion = 1;

  constructor(
    private readonly adminToken: string,
    private readonly serviceAccessToken: string,
    private readonly publicJwk: JsonWebKey
  ) {}

  private isAuthorizedToken(token: string, method: string): { ok: boolean; status: number } {
    if (!token) return { ok: false, status: 401 };
    if (token === this.adminToken || token === this.serviceAccessToken) {
      return { ok: true, status: 200 };
    }
    if (token.startsWith('eyJ') && method) {
      // Valid Firebase token belonging to a non-admin caller -> rejected by Firestore security rules
      return { ok: false, status: 403 };
    }
    return { ok: false, status: 401 };
  }

  private extractDocFromValue(v: unknown): unknown {
    if (!v || typeof v !== 'object') return v;
    const obj = v as Record<string, unknown>;
    if ('stringValue' in obj) return obj.stringValue;
    if ('integerValue' in obj) return Number(obj.integerValue);
    if ('doubleValue' in obj) return obj.doubleValue;
    if ('booleanValue' in obj) return obj.booleanValue;
    if ('timestampValue' in obj) return obj.timestampValue;
    if ('nullValue' in obj) return null;
    if ('arrayValue' in obj) {
      const arr = (obj.arrayValue as { values?: unknown[] })?.values || [];
      return arr.map((x) => this.extractDocFromValue(x));
    }
    if ('mapValue' in obj) {
      const m = (obj.mapValue as { fields?: Record<string, unknown> })?.fields || {};
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(m)) {
        out[k] = this.extractDocFromValue(val);
      }
      return out;
    }
    return obj;
  }

  private extractPlain(fields: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = this.extractDocFromValue(v);
    }
    return out;
  }

  private nextTimestamp(): string {
    const sec = String(this.updateVersion++).padStart(6, '0');
    return `2026-12-04T00:00:00.${sec}Z`;
  }

  public install(): () => void {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      this.seenUrls.push(urlStr);

      if (urlStr === JWKS_URL) {
        return new Response(JSON.stringify({ keys: [this.publicJwk] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
        });
      }

      if (urlStr === OAUTH_TOKEN_URL) {
        this.oauthTokenRequests += 1;
        return new Response(
          JSON.stringify({
            access_token: this.serviceAccessToken,
            expires_in: 3600,
            token_type: 'Bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const parsed = new URL(urlStr);
      if (!parsed.pathname.startsWith(DOCS_PREFIX)) {
        throw new Error(`Unexpected fetch URL outside NEXUS named Firestore DB: ${urlStr}`);
      }

      const authHeader =
        init?.headers instanceof Headers
          ? init.headers.get('Authorization') || ''
          : (init?.headers as Record<string, string> | undefined)?.Authorization || '';
      const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
      this.seenAuthTokens.push(bearer);

      const authCheck = this.isAuthorizedToken(bearer, init?.method || 'GET');
      if (!authCheck.ok) {
        return new Response(
          JSON.stringify({
            error: {
              code: authCheck.status,
              status: authCheck.status === 403 ? 'PERMISSION_DENIED' : 'UNAUTHENTICATED',
              message:
                authCheck.status === 403
                  ? 'Missing or insufficient permissions.'
                  : 'Request had invalid authentication credentials.',
            },
          }),
          { status: authCheck.status, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const rel = parsed.pathname.slice(DOCS_PREFIX.length);

      if (rel === ':beginTransaction') {
        this.txCounter += 1;
        return new Response(JSON.stringify({ transaction: `tx-${this.txCounter}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (rel === ':commit') {
        if (this.injectNextCommitConflictOnce) {
          this.injectNextCommitConflictOnce = false;
          return new Response(
            JSON.stringify({ error: { code: 409, status: 'ABORTED', message: 'Injected contention conflict' } }),
            { status: 409, headers: { 'Content-Type': 'application/json' } }
          );
        }

        const body = JSON.parse(String(init?.body || '{}')) as {
          writes?: {
            update?: { name: string; fields: Record<string, unknown> };
            delete?: string;
            currentDocument?: { exists?: boolean; updateTime?: string };
            updateTransforms?: { fieldPath: string; setToServerValue?: string }[];
          }[];
        };

        const writes = Array.isArray(body.writes) ? body.writes : [];

        // Validate preconditions across writes atomically before mutating
        for (const w of writes) {
          const targetName = w.update?.name || w.delete || '';
          const existing = this.docs.get(targetName);
          if (w.currentDocument?.exists === false && existing) {
            return new Response(
              JSON.stringify({
                error: { code: 409, status: 'ALREADY_EXISTS', message: `Document already exists: ${targetName}` },
              }),
              { status: 409, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (w.currentDocument?.exists === true && !existing) {
            return new Response(
              JSON.stringify({
                error: { code: 404, status: 'NOT_FOUND', message: `Document not found: ${targetName}` },
              }),
              { status: 404, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (w.currentDocument?.updateTime && existing?.updateTime !== w.currentDocument.updateTime) {
            return new Response(
              JSON.stringify({
                error: { code: 409, status: 'FAILED_PRECONDITION', message: 'updateTime mismatch' },
              }),
              { status: 409, headers: { 'Content-Type': 'application/json' } }
            );
          }
        }

        for (const w of writes) {
          if (w.delete) {
            this.docs.delete(w.delete);
            continue;
          }
          if (w.update) {
            const nowTs = this.nextTimestamp();
            const existing = this.docs.get(w.update.name);
            const nextFields: Record<string, unknown> = { ...w.update.fields };
            for (const tf of w.updateTransforms || []) {
              if (tf.setToServerValue === 'REQUEST_TIME') {
                nextFields[tf.fieldPath] = { timestampValue: nowTs };
              }
            }
            this.docs.set(w.update.name, {
              name: w.update.name,
              fields: nextFields,
              createTime: existing?.createTime || nowTs,
              updateTime: nowTs,
            });
          }
        }

        return new Response(JSON.stringify({ writeResults: writes.map(() => ({ updateTime: this.nextTimestamp() })) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (rel === ':runQuery') {
        const body = JSON.parse(String(init?.body || '{}')) as {
          structuredQuery?: {
            from?: { collectionId: string }[];
            where?: {
              fieldFilter?: {
                field?: { fieldPath: string };
                op?: string;
                value?: unknown;
              };
            };
            orderBy?: { field?: { fieldPath: string }; direction?: string }[];
            limit?: number;
          };
        };
        const sq = body.structuredQuery || {};
        const colId = sq.from?.[0]?.collectionId || '';
        const prefix = `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/${colId}/`;
        let matches = Array.from(this.docs.values()).filter((d) => d.name.startsWith(prefix));

        const ff = sq.where?.fieldFilter;
        if (ff?.field?.fieldPath) {
          const expected = this.extractDocFromValue(ff.value);
          matches = matches.filter((d) => {
            const plain = this.extractPlain(d.fields);
            return plain[ff.field!.fieldPath] === expected;
          });
        }

        const ob = sq.orderBy?.[0];
        if (ob?.field?.fieldPath) {
          const field = ob.field.fieldPath;
          const desc = ob.direction !== 'ASCENDING';
          matches.sort((a, b) => {
            const va = String(this.extractPlain(a.fields)[field] ?? '');
            const vb = String(this.extractPlain(b.fields)[field] ?? '');
            return desc ? vb.localeCompare(va) : va.localeCompare(vb);
          });
        }

        if (typeof sq.limit === 'number') {
          matches = matches.slice(0, sq.limit);
        }

        return new Response(JSON.stringify(matches.map((doc) => ({ document: doc }))), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const parts = rel.split('/').filter(Boolean);
      if (parts.length === 1) {
        const col = decodeURIComponent(parts[0]);
        const prefix = `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/${col}/`;
        const documents = Array.from(this.docs.values()).filter((d) => d.name.startsWith(prefix));
        return new Response(JSON.stringify({ documents }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (parts.length === 2) {
        const col = decodeURIComponent(parts[0]);
        const docId = decodeURIComponent(parts[1]);
        const key = `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/${col}/${docId}`;
        const doc = this.docs.get(key);
        if (!doc) {
          return new Response(
            JSON.stringify({ error: { code: 404, status: 'NOT_FOUND', message: 'Not found' } }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify(doc), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      throw new Error(`Unhandled Firestore mock path: ${rel}`);
    }) as typeof fetch;

    return () => {
      globalThis.fetch = originalFetch;
    };
  }
}

function makeFirebaseClaims(overrides: Record<string, unknown> = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    iss: `https://securetoken.google.com/${NEXUS_PROJECT_ID}`,
    aud: NEXUS_PROJECT_ID,
    auth_time: nowSec - 60,
    iat: nowSec - 60,
    exp: nowSec + 3600,
    sub: 'admin-uid-1',
    email: 'manojreddy8022@gmail.com',
    email_verified: true,
    ...overrides,
  };
}

test('Cloud Firestore-Only Persistence & Security Suite', async (t) => {
  await t.test('1. Starter Tier ID-Token Pass-Through initializes structural collections and preserves Console docs', async () => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
    const { privateKey, publicJwk } = await generateRsaPairWithPkcs8Pem('kid-fs-admin');
    const adminJwt = await signFirebaseJwt(privateKey, 'kid-fs-admin', makeFirebaseClaims());
    const mock = new InMemoryFirestoreRestMock(adminJwt, 'unused-sa-token', publicJwk);

    // Pre-seed a minimal Console-created document in nexus_incidents (missing id, timestamps, and optional fields)
    const consoleDocKey = `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/nexus_incidents/NjclVuHojvRM6MOHDEQp`;
    mock.docs.set(consoleDocKey, {
      name: consoleDocKey,
      fields: {
        title: { stringValue: 'Console kitchen display check' },
        severity: { stringValue: 'high' },
      },
      createTime: '2026-12-03T10:00:00.000Z',
      updateTime: '2026-12-03T10:05:00.000Z',
    });

    const restore = mock.install();

    try {
      const storage = new FirestoreStorageAdapter(
        { projectId: NEXUS_PROJECT_ID, databaseId: NEXUS_DATABASE_ID },
        { NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID, NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID },
        { callerBearerToken: adminJwt }
      );

      await storage.ensureInitialized();

      // Structural collections initialized (nexus_state/default & nexus_runbooks) without seeding fake incidents
      const stateDoc = mock.docs.get(
        `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/nexus_state/default`
      );
      assert.ok(stateDoc);
      assert.ok(stateDoc.fields.serverUpdatedAt);
      const runbooks = await storage.listRunbooks();
      assert.ok(runbooks.length >= 9);

      // Existing Console doc preserved untouched & tolerantly mapped without 'undefined' strings
      const incidents = await storage.listIncidents();
      assert.equal(incidents.length, 1);
      assert.equal(incidents[0].id, 'NjclVuHojvRM6MOHDEQp');
      assert.equal(incidents[0].title, 'Console kitchen display check');
      assert.equal(incidents[0].severity, 'HIGH');
      assert.equal(incidents[0].status, 'OPEN');
      assert.equal(incidents[0].isDemo, false);
      assert.equal(incidents[0].createdAt, '2026-12-03T10:00:00.000Z');
      assert.ok(!JSON.stringify(incidents[0]).includes('undefined'));

      const nextId = await storage.nextIncidentId();
      assert.match(nextId, /^INC-\d+$/);

      const now = new Date().toISOString();
      await storage.createIncident({
        id: nextId,
        title: 'Firestore persistence smoke test',
        description: 'End-to-end validation of Cloud Firestore REST adapter',
        category: 'DATABASE',
        severity: 'HIGH',
        status: 'OPEN',
        affectedApplication: 'QBite – SVCE Smart Cafe',
        affectedService: 'menu-service',
        environment: 'staging',
        source: 'Test Suite',
        reporter: 'manojreddy8022@gmail.com',
        isDemo: false,
        acknowledgedAt: null,
        resolvedAt: null,
        createdAt: now,
        updatedAt: now,
      });

      const bundle = await storage.getIncidentBundle(nextId);
      assert.ok(bundle);
      assert.equal(bundle.incident.id, nextId);

      // resetDemoData resets demo scenarios while preserving non-demo / Console incidents
      await storage.resetDemoData('manojreddy8022@gmail.com');
      const afterReset = await storage.listIncidents();
      assert.ok(afterReset.some((i) => i.id === 'NjclVuHojvRM6MOHDEQp'));
      assert.ok(afterReset.some((i) => i.id === nextId));
      assert.ok(afterReset.some((i) => i.id === 'INC-QB001'));

      assert.equal(await storage.setEnvironmentMode('NORMAL'), 'NORMAL');
      assert.equal(await storage.getEnvironmentMode(), 'NORMAL');
      assert.equal(await storage.setIntegrationMode('SIMULATION'), 'SIMULATION');

      // Zero requests touched (default) or QBite production database
      assert.ok(
        mock.seenUrls
          .filter((u) => u.includes('firestore.googleapis.com'))
          .every((u) => u.includes(`/databases/${NEXUS_DATABASE_ID}/`))
      );
    } finally {
      restore();
      clearQBiteEventJwksCacheForTests();
      clearNexusFirestoreTokenCacheForTests();
    }
  });

  await t.test('2. Enforces 401/403 zero-bypass security when unauthenticated or non-admin token passed to Worker', async () => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
    const { privateKey, publicJwk, privateKeyPem } = await generateRsaPairWithPkcs8Pem('kid-fs-sec');
    const adminJwt = await signFirebaseJwt(privateKey, 'kid-fs-sec', makeFirebaseClaims());
    const studentJwt = await signFirebaseJwt(
      privateKey,
      'kid-fs-sec',
      makeFirebaseClaims({ sub: 'student-uid-99', email: 'student99@svce.ac.in' })
    );
    const mock = new InMemoryFirestoreRestMock(adminJwt, 'sa-token-xyz', publicJwk);
    const restore = mock.install();

    const envWithSa: WorkerEnv = {
      ENVIRONMENT: 'production',
      STORAGE_MODE: 'firestore',
      NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID,
      NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID,
      NEXUS_FIREBASE_CLIENT_EMAIL: 'nexus-worker@hypnic-factor-nlcf1.iam.gserviceaccount.com',
      NEXUS_FIREBASE_PRIVATE_KEY: privateKeyPem,
    };

    try {
      // Unauthenticated interactive API request fails closed with 401 even when service account is configured
      const unauthRes = await workerEntry.fetch(
        new Request('https://nexus.example.workers.dev/api/v1/incidents'),
        envWithSa
      );
      assert.equal(unauthRes.status, 401);
      const unauthJson = (await unauthRes.json()) as { error?: { code?: string } };
      assert.equal(unauthJson.error?.code, 'AUTH_REQUIRED');

      // Non-admin student Firebase JWT is NOT escalated to service account on interactive route -> Firestore returns 403
      const studentRes = await workerEntry.fetch(
        new Request('https://nexus.example.workers.dev/api/v1/incidents', {
          headers: { Authorization: `Bearer ${studentJwt}` },
        }),
        envWithSa
      );
      assert.equal(studentRes.status, 403);
      const studentJson = (await studentRes.json()) as { error?: { code?: string } };
      assert.equal(studentJson.error?.code, 'FIRESTORE_PERMISSION_DENIED');
      assert.equal(mock.oauthTokenRequests, 0, 'Service account must never be invoked for interactive caller routes');

      // Health check stays non-crashing even unauthenticated (returns degraded NOT_CONFIGURED/connectivity detail if unauthed without SA)
      const healthNoSa = await workerEntry.fetch(
        new Request('https://nexus.example.workers.dev/api/v1/health'),
        {
          ENVIRONMENT: 'production',
          STORAGE_MODE: 'firestore',
          NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID,
          NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID,
        }
      );
      assert.equal(healthNoSa.status, 200);
      const healthJson = (await healthNoSa.json()) as {
        overallStatus: string;
        database: { status: string; engine: string };
      };
      assert.equal(healthJson.database.engine, 'Google Cloud Firestore (Named Database)');
      assert.equal(healthJson.database.status, 'NOT_CONFIGURED');
    } finally {
      restore();
      clearQBiteEventJwksCacheForTests();
      clearNexusFirestoreTokenCacheForTests();
    }
  });

  await t.test('3. recordQBiteEvent enforces atomic deduplication via exists:false precondition', async () => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
    const { privateKey, publicJwk } = await generateRsaPairWithPkcs8Pem('kid-fs-dedup');
    const adminJwt = await signFirebaseJwt(privateKey, 'kid-fs-dedup', makeFirebaseClaims());
    const mock = new InMemoryFirestoreRestMock(adminJwt, 'sa-token', publicJwk);
    const restore = mock.install();

    try {
      const storage = new FirestoreStorageAdapter(
        { projectId: NEXUS_PROJECT_ID, databaseId: NEXUS_DATABASE_ID },
        { NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID, NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID },
        { callerBearerToken: adminJwt }
      );

      const first = await storage.recordQBiteEvent({
        ingestId: 'QBEVT-11111111',
        eventId: 'evt-unique-001',
        sourceId: 'qbite:worker-relay',
        authMethod: 'HMAC_SHA256',
        eventType: 'ORDER_WRITE_FAILURE',
        service: 'order-api',
        severity: 'HIGH',
        occurredAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
        summary: 'Checkout latency threshold exceeded',
        metrics: { latencyMs: 4120 },
        simulated: false,
      });
      assert.equal(first.accepted, true);
      assert.equal(first.duplicate, false);

      const second = await storage.recordQBiteEvent({
        ingestId: 'QBEVT-22222222',
        eventId: 'evt-unique-001',
        sourceId: 'qbite:worker-relay',
        authMethod: 'HMAC_SHA256',
        eventType: 'ORDER_WRITE_FAILURE',
        service: 'order-api',
        severity: 'HIGH',
        occurredAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
        summary: 'Checkout latency threshold exceeded',
        metrics: { latencyMs: 4120 },
        simulated: false,
      });
      assert.equal(second.accepted, false);
      assert.equal(second.duplicate, true);
      assert.equal(second.event.ingestId, 'QBEVT-11111111');
      assert.equal(second.event.simulated, false);
    } finally {
      restore();
      clearQBiteEventJwksCacheForTests();
      clearNexusFirestoreTokenCacheForTests();
    }
  });

  await t.test('4. checkAndConsumeRateLimit retries 409 transaction contention and enforces window limits', async () => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
    const { privateKey, publicJwk } = await generateRsaPairWithPkcs8Pem('kid-fs-rl');
    const adminJwt = await signFirebaseJwt(privateKey, 'kid-fs-rl', makeFirebaseClaims());
    const mock = new InMemoryFirestoreRestMock(adminJwt, 'sa-token', publicJwk);
    const restore = mock.install();

    try {
      const storage = new FirestoreStorageAdapter(
        { projectId: NEXUS_PROJECT_ID, databaseId: NEXUS_DATABASE_ID },
        { NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID, NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID },
        { callerBearerToken: adminJwt }
      );

      mock.injectNextCommitConflictOnce = true;
      const nowMs = Date.now();

      const r1 = await storage.checkAndConsumeRateLimit({
        key: 'qbite:ingest:ip_1',
        limit: 2,
        windowSeconds: 60,
        nowMs,
      });
      assert.equal(r1.allowed, true);
      assert.equal(r1.remaining, 1);

      const r2 = await storage.checkAndConsumeRateLimit({
        key: 'qbite:ingest:ip_1',
        limit: 2,
        windowSeconds: 60,
        nowMs: nowMs + 1000,
      });
      assert.equal(r2.allowed, true);
      assert.equal(r2.remaining, 0);

      const r3 = await storage.checkAndConsumeRateLimit({
        key: 'qbite:ingest:ip_1',
        limit: 2,
        windowSeconds: 60,
        nowMs: nowMs + 2000,
      });
      assert.equal(r3.allowed, false);
      assert.equal(r3.remaining, 0);
      assert.ok(r3.retryAfterSeconds >= 1);
    } finally {
      restore();
      clearQBiteEventJwksCacheForTests();
      clearNexusFirestoreTokenCacheForTests();
    }
  });

  await t.test('5. Web Crypto PKCS#8 service-account JWT minting/caching powers Worker HMAC telemetry & worker/index has zero D1/Demo fallback', async () => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
    const { publicJwk, privateKeyPem } = await generateRsaPairWithPkcs8Pem('kid-fs-sa');
    const hmacSecret = 'qbite-worker-relay-secret-abcdef123456';
    const mock = new InMemoryFirestoreRestMock('unused-admin-jwt', 'sa-cached-bearer-token', publicJwk);
    const restore = mock.install();

    const env: WorkerEnv = {
      ENVIRONMENT: 'production',
      STORAGE_MODE: 'firestore',
      NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID,
      NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID,
      NEXUS_FIREBASE_CLIENT_EMAIL: 'nexus-worker@hypnic-factor-nlcf1.iam.gserviceaccount.com',
      NEXUS_FIREBASE_PRIVATE_KEY: privateKeyPem,
      QBITE_EVENT_INGEST_SECRET: hmacSecret,
    };

    try {
      for (const evtId of ['evt-hmac-fs-01', 'evt-hmac-fs-02']) {
        const ts = String(Math.floor(Date.now() / 1000));
        const body = JSON.stringify({
          eventId: evtId,
          eventType: 'ORDER_WRITE_FAILURE',
          service: 'order-api',
          severity: 'HIGH',
          occurredAt: new Date().toISOString(),
          summary: 'Firestore transaction aborted on order queue',
          metrics: { errorRatePct: 12.5 },
        });
        const sig = await computeQBiteHmacSignature(hmacSecret, ts, body);

        const res = await workerEntry.fetch(
          new Request('https://nexus.example.workers.dev/api/v1/qbite/events', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-QBite-Signature': sig,
              'X-QBite-Timestamp': ts,
              'CF-Connecting-IP': '198.51.100.77',
            },
            body,
          }),
          env
        );
        assert.equal(res.status, 201);
        const json = (await res.json()) as { ok: boolean; authMethod: string };
        assert.equal(json.ok, true);
        assert.equal(json.authMethod, 'HMAC_SHA256');
      }

      assert.equal(mock.oauthTokenRequests, 1, 'OAuth2 access token must be cached across requests');

      // Verify static invariant: production Worker entry never imports or instantiates DemoStorageAdapter or D1
      const workerSource = await fs.readFile(path.resolve(process.cwd(), 'worker/index.ts'), 'utf8');
      assert.ok(!workerSource.includes('new DemoStorageAdapter'));
      assert.ok(!workerSource.includes('d1-adapter'));
      assert.ok(!workerSource.includes('D1StorageAdapter'));
      assert.ok(!workerSource.includes('env.DB'));

      // Verify FirestoreAdapterAuthError status code preservation
      const authErr = new FirestoreAdapterAuthError(503, 'FIRESTORE_SERVICE_AUTH_REQUIRED', 'missing');
      assert.equal(authErr.status, 503);
    } finally {
      restore();
      clearQBiteEventJwksCacheForTests();
      clearNexusFirestoreTokenCacheForTests();
    }
  });

  await t.test('6. Mixed-case Console doc investigation/analysis and DELETE endpoints work end-to-end', async () => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
    const { privateKey, publicJwk } = await generateRsaPairWithPkcs8Pem('kid-fs-crud');
    const adminJwt = await signFirebaseJwt(privateKey, 'kid-fs-crud', makeFirebaseClaims());
    const mock = new InMemoryFirestoreRestMock(adminJwt, 'unused-sa-token', publicJwk);

    const consoleDocKey = `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/nexus_incidents/NjclVuHojvRM6MOHDEQp`;
    mock.docs.set(consoleDocKey, {
      name: consoleDocKey,
      fields: {
        title: { stringValue: 'Console order latency alert' },
        affectedService: { stringValue: 'order-api' },
      },
      createTime: '2026-12-03T12:00:00.000Z',
      updateTime: '2026-12-03T12:00:00.000Z',
    });

    const restore = mock.install();
    const env: WorkerEnv = {
      ENVIRONMENT: 'production',
      STORAGE_MODE: 'firestore',
      NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID,
      NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID,
    };

    try {
      // Mixed-case Console incident works on investigate & analysis without uppercasing ID
      const invRes = await workerEntry.fetch(
        new Request('https://nexus.example.workers.dev/api/v1/incidents/NjclVuHojvRM6MOHDEQp/investigate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
          body: JSON.stringify({ actor: 'manojreddy8022@gmail.com', useDemoFallback: true }),
        }),
        env
      );
      assert.equal(invRes.status, 200);
      const invJson = (await invRes.json()) as { success: boolean; data: { investigation: { incidentId: string } } };
      assert.equal(invJson.success, true);
      assert.equal(invJson.data.investigation.incidentId, 'NjclVuHojvRM6MOHDEQp');

      const analysisRes = await workerEntry.fetch(
        new Request('https://nexus.example.workers.dev/api/v1/incidents/NjclVuHojvRM6MOHDEQp/analysis', {
          headers: { Authorization: `Bearer ${adminJwt}` },
        }),
        env
      );
      assert.equal(analysisRes.status, 200);
      const analysisJson = (await analysisRes.json()) as { success: boolean; data: { incident: { id: string } } };
      assert.equal(analysisJson.data.incident.id, 'NjclVuHojvRM6MOHDEQp');

      // DELETE /api/v1/incidents/:id deletes incident + child investigation docs
      const delIncRes = await workerEntry.fetch(
        new Request('https://nexus.example.workers.dev/api/v1/incidents/NjclVuHojvRM6MOHDEQp', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
          body: JSON.stringify({ actor: 'manojreddy8022@gmail.com' }),
        }),
        env
      );
      assert.equal(delIncRes.status, 200);
      const delIncJson = (await delIncRes.json()) as { ok: boolean; deletedId: string };
      assert.equal(delIncJson.ok, true);
      assert.equal(delIncJson.deletedId, 'NjclVuHojvRM6MOHDEQp');
      assert.equal(mock.docs.has(consoleDocKey), false);

      // Create & DELETE /api/v1/runbooks/:id preserves custom runbook cleanup
      const createRbRes = await workerEntry.fetch(
        new Request('https://nexus.example.workers.dev/api/v1/runbooks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
          body: JSON.stringify({
            name: 'Temporary Smoke Runbook',
            description: 'Verification test runbook',
            category: 'APPLICATION',
            actionType: 'SIMULATED_HEALTH_CHECK',
            riskLevel: 'LOW',
            targetServices: ['order-api'],
            actor: 'manojreddy8022@gmail.com',
          }),
        }),
        env
      );
      assert.equal(createRbRes.status, 201);
      const createdRb = (await createRbRes.json()) as { runbook: { id: string } };

      const delRbRes = await workerEntry.fetch(
        new Request(`https://nexus.example.workers.dev/api/v1/runbooks/${createdRb.runbook.id}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
          body: JSON.stringify({ actor: 'manojreddy8022@gmail.com' }),
        }),
        env
      );
      assert.equal(delRbRes.status, 200);
      const delRbJson = (await delRbRes.json()) as { ok: boolean; deletedId: string };
      assert.equal(delRbJson.ok, true);
      assert.equal(delRbJson.deletedId, createdRb.runbook.id);
    } finally {
      restore();
      clearQBiteEventJwksCacheForTests();
      clearNexusFirestoreTokenCacheForTests();
    }
  });

  await t.test('7. Predefined runbooks, recovery plans, triage escalation metadata, and INC-QB006 executions satisfy Firestore schema invariants', async () => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
    const { privateKey, publicJwk } = await generateRsaPairWithPkcs8Pem('kid-fs-schema');
    const adminJwt = await signFirebaseJwt(privateKey, 'kid-fs-schema', makeFirebaseClaims());
    const mock = new InMemoryFirestoreRestMock(adminJwt, 'unused-sa-token', publicJwk);
    const restore = mock.install();

    try {
      const storage = new FirestoreStorageAdapter(
        { projectId: NEXUS_PROJECT_ID, databaseId: NEXUS_DATABASE_ID },
        { NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID, NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID },
        { callerBearerToken: adminJwt }
      );

      await storage.ensureInitialized();
      const runbooks = await storage.listRunbooks();
      assert.ok(runbooks.length >= 9);
      for (const rb of runbooks) {
        assert.ok(rb.approvalPolicy.length <= 300, `Runbook ${rb.id} approvalPolicy exceeds 300 chars`);
      }

      // resetScenario('INC-QB006') normalizes exeQB6 (runbookId, cancelled, rolledBack, stepResults) & planQB6
      const resetRes = await storage.resetScenario('INC-QB006', 'manojreddy8022@gmail.com');
      assert.equal(resetRes.ok, true);
      const qb6Bundle = await storage.getIncidentBundle('INC-QB006');
      assert.ok(qb6Bundle);
      assert.equal(qb6Bundle.executions.length, 1);
      const exeDoc = mock.docs.get(
        `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/nexus_executions/EXE-DEMO-QB006`
      );
      assert.ok(exeDoc);
      assert.ok('runbookId' in exeDoc.fields);
      assert.ok('cancelled' in exeDoc.fields);
      assert.ok('rolledBack' in exeDoc.fields);
      assert.ok('stepResults' in exeDoc.fields);

      // Triage escalation fields persist and map cleanly back from Firestore
      await storage.addTriageResult({
        id: 'TRI-SCHEMA-01',
        incidentId: 'INC-QB006',
        detectedIssue: 'Transient probe timeout',
        category: 'NETWORK',
        severity: 'LOW',
        priority: 'P4',
        affectedService: 'order-api',
        businessImpact: 'None',
        confidenceScore: 91,
        evidenceSummary: 'HTTP 200 OK recovered immediately',
        recommendedNextAction: 'Monitor only',
        recommendedRunbookId: 'RB-005',
        escalationLevel: 'L1_MONITOR',
        escalationReason: 'Low-severity transient anomaly',
        troubleshootingSteps: ['Verify /healthz readiness'],
        provider: 'DEMO_DETERMINISTIC',
        autoProcessed: true,
        createdAt: new Date().toISOString(),
      });
      const triages = await storage.listTriageResults('INC-QB006');
      const savedTriage = triages.find((x) => x.id === 'TRI-SCHEMA-01');
      assert.ok(savedTriage);
      assert.equal(savedTriage.escalationLevel, 'L1_MONITOR');
      assert.equal(savedTriage.escalationReason, 'Low-severity transient anomaly');
      assert.deepEqual(savedTriage.troubleshootingSteps, ['Verify /healthz readiness']);

      // Recovery plan with long actionName & runbookId/runbookName clamps cleanly
      await storage.addRecoveryPlan({
        id: 'PLAN-SCHEMA-01',
        incidentId: 'INC-QB006',
        investigationId: null,
        actionType: 'SIMULATED_MONITOR_ONLY',
        actionName: `RB-005: ${'A'.repeat(260)}`,
        actionDescription: 'Monitor canary probe',
        expectedResult: 'Service stays healthy',
        rationale: 'Transient probe only',
        riskLevel: 'LOW',
        requiredPermissions: 'SRE_OPERATOR',
        preChecks: ['Verify HTTP 200'],
        postChecks: ['Confirm error rate < 1%'],
        steps: [{ order: 1, title: 'Observe', detail: 'Wait 60s' }],
        rollbackRecommendation: 'None',
        approvalRequired: true,
        runbookId: 'RB-005',
        runbookName: 'Transient Monitor Only',
        planHash: 'hash-schema-01',
        status: 'PENDING_APPROVAL',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      const savedPlan = await storage.getRecoveryPlan('PLAN-SCHEMA-01');
      assert.ok(savedPlan);
      assert.equal(savedPlan.actionName.length, 240);
      assert.equal(savedPlan.runbookId, 'RB-005');
      assert.equal(savedPlan.runbookName, 'Transient Monitor Only');
    } finally {
      restore();
      clearQBiteEventJwksCacheForTests();
      clearNexusFirestoreTokenCacheForTests();
    }
  });

  await t.test('8. Application-side schema enforcement protects service-account bypass paths and enforces QBite isolation', async () => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
    const { privateKey, publicJwk, privateKeyPem } = await generateRsaPairWithPkcs8Pem('kid-fs-boundary');
    const adminJwt = await signFirebaseJwt(privateKey, 'kid-fs-boundary', makeFirebaseClaims());
    const mock = new InMemoryFirestoreRestMock(adminJwt, 'sa-oauth-token', publicJwk);
    const restore = mock.install();

    try {
      const { FirestoreSchemaValidationError, validateNexusDocumentForWrite } = await import(
        '../worker/services/firestore-adapter'
      );
      const { QBiteFirestoreClient } = await import('../worker/services/qbite-firestore');

      const serviceStorage = new FirestoreStorageAdapter(
        {
          projectId: NEXUS_PROJECT_ID,
          databaseId: NEXUS_DATABASE_ID,
          clientEmail: 'nexus-worker@hypnic-factor-nlcf1.iam.gserviceaccount.com',
          privateKey: privateKeyPem,
        },
        { NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID, NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID },
        { allowServiceAccountFallback: true, preferServiceAccountOnly: true }
      );

      // 1. Execution records MUST fail closed when simulated !== true (no silent coercion)
      await assert.rejects(
        () =>
          serviceStorage.addExecution({
            id: 'EXE-BAD-01',
            incidentId: 'INC-QB001',
            recoveryPlanId: 'PLAN-1',
            approvalId: 'APR-1',
            actionType: 'SIMULATED_CONNECTION_RETRY',
            runbookId: 'RB-001',
            simulated: false as unknown as true,
            status: 'SUCCESS',
            cancelled: false,
            rolledBack: false,
            startedAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
            stepResults: [],
            executionLogs: [],
            verification: {
              beforeState: 'DOWN',
              recoveryAction: 'TEST',
              afterState: 'UP',
              beforeHttpCode: 503,
              afterHttpCode: 200,
              beforeResponseTimeMs: 1000,
              afterResponseTimeMs: 40,
              beforeErrorRate: 50,
              afterErrorRate: 0,
              passed: true,
              summary: 'OK',
              verifiedAt: new Date().toISOString(),
            },
          }),
        (err: unknown) => err instanceof FirestoreSchemaValidationError
      );

      // 2. QBite ingested events MUST have simulated === false
      await assert.rejects(
        () =>
          serviceStorage.recordQBiteEvent({
            ingestId: 'QBEVT-BAD',
            eventId: 'evt-bad-01',
            sourceId: 'hmac:qbite-relay',
            authMethod: 'HMAC_SHA256',
            eventType: 'ORDER_WRITE_FAILURE',
            service: 'order-api',
            severity: 'HIGH',
            occurredAt: new Date().toISOString(),
            receivedAt: new Date().toISOString(),
            summary: 'Test failure summary',
            metrics: {},
            simulated: true as unknown as false,
          }),
        (err: unknown) => err instanceof FirestoreSchemaValidationError
      );

      // 3. Privileged audit & system event writers reject oversized/malformed documents BEFORE Firestore :commit
      await assert.rejects(
        () =>
          serviceStorage.addAuditLog({
            id: 'AUD-BAD-01',
            incidentId: null,
            eventType: 'QBITE_EVENT_INGESTED',
            actor: 'A'.repeat(121),
            description: 'Valid description',
            metadata: {},
            createdAt: new Date().toISOString(),
          }),
        (err: unknown) => err instanceof FirestoreSchemaValidationError
      );

      await assert.rejects(
        () =>
          serviceStorage.addSystemEvent({
            id: 'SYS-BAD-01',
            component: 'QBite Event Ingest',
            severity: 'ERROR',
            message: 'M'.repeat(2001),
            details: {},
            createdAt: new Date().toISOString(),
          }),
        (err: unknown) => err instanceof FirestoreSchemaValidationError
      );

      // 4. Unauthorized collection writes are blocked at the adapter boundary
      assert.throws(
        () => validateNexusDocumentForWrite('foods', 'doc-1', { id: 'doc-1' }),
        (err: unknown) => err instanceof FirestoreSchemaValidationError
      );

      // Zero REST calls should have been dispatched for any rejected schema violation above
      assert.equal(mock.seenUrls.length, 0);

      // 5. QBiteFirestoreClient exposes strictly read-only methods (zero write/commit/delete methods)
      const qbiteClientProtoMethods = Object.getOwnPropertyNames(QBiteFirestoreClient.prototype).filter(
        (m) => m !== 'constructor'
      );
      for (const methodName of qbiteClientProtoMethods) {
        assert.doesNotMatch(methodName, /^(create|update|upsert|delete|write|commit|add|save|set)/i);
      }
      const qbiteSrc = await fs.readFile(path.resolve(process.cwd(), 'worker/services/qbite-firestore.ts'), 'utf8');
      assert.doesNotMatch(qbiteSrc, /:commit\b/);
      assert.doesNotMatch(qbiteSrc, /method:\s*['"](?:PUT|PATCH|DELETE)['"]/);
    } finally {
      restore();
      clearQBiteEventJwksCacheForTests();
      clearNexusFirestoreTokenCacheForTests();
    }
  });

  await t.test('9. LIVE Firestore enforces real Gemini triage (no silent fallback), Worker CORS allowlist, and explicit 503 on missing ingest service account', async () => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
    const { privateKey, publicJwk } = await generateRsaPairWithPkcs8Pem('kid-fs-live-wire');
    const adminJwt = await signFirebaseJwt(privateKey, 'kid-fs-live-wire', makeFirebaseClaims());
    const mock = new InMemoryFirestoreRestMock(adminJwt, 'unused-sa-token', publicJwk);

    const openIncidentKey = `projects/${NEXUS_PROJECT_ID}/databases/${NEXUS_DATABASE_ID}/documents/nexus_incidents/INC-LIVE-TRI-01`;
    mock.docs.set(openIncidentKey, {
      name: openIncidentKey,
      fields: {
        id: { stringValue: 'INC-LIVE-TRI-01' },
        title: { stringValue: 'Live Firestore incident awaiting Gemini' },
        description: { stringValue: 'Verify LIVE mode fails loudly without GEMINI_API_KEY.' },
        category: { stringValue: 'APPLICATION' },
        severity: { stringValue: 'HIGH' },
        status: { stringValue: 'OPEN' },
        affectedApplication: { stringValue: 'QBite – SVCE Smart Cafe' },
        affectedService: { stringValue: 'order-api' },
        environment: { stringValue: 'production' },
        source: { stringValue: 'Manual Report' },
        reporter: { stringValue: 'manojreddy8022@gmail.com' },
        isDemo: { booleanValue: false },
        createdAt: { stringValue: '2026-12-06T00:00:00.000Z' },
        updatedAt: { stringValue: '2026-12-06T00:00:00.000Z' },
      },
      createTime: '2026-12-06T00:00:00.000Z',
      updateTime: '2026-12-06T00:00:00.000Z',
    });

    const restore = mock.install();
    const env: WorkerEnv = {
      ENVIRONMENT: 'production',
      STORAGE_MODE: 'firestore',
      NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID,
      NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID,
      NEXUS_ADMIN_EMAILS: 'manojreddy8022@gmail.com',
    };

    try {
      // 1. LIVE auto-triage must NOT silently write DEMO_DETERMINISTIC when GEMINI_API_KEY is missing
      const autoTriRes = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/triage/auto-process', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
          body: JSON.stringify({ actor: 'manojreddy8022@gmail.com' }),
        }),
        env
      );
      assert.equal(autoTriRes.status, 503);
      const autoTriJson = (await autoTriRes.json()) as { error?: { code?: string } };
      assert.equal(autoTriJson.error?.code, 'GEMINI_NOT_CONFIGURED');

      // 2. Allowlisted AI Studio preview origin receives proper CORS preflight & response headers
      const previewOrigin = 'https://ais-dev-5vs3ykmsoq7ezvriccbr4r-316718521676.asia-southeast1.run.app';
      const corsPreflight = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/health', {
          method: 'OPTIONS',
          headers: { Origin: previewOrigin },
        }),
        env
      );
      assert.equal(corsPreflight.status, 204);
      assert.equal(corsPreflight.headers.get('Access-Control-Allow-Origin'), previewOrigin);

      const healthRes = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/health', {
          headers: { Origin: previewOrigin },
        }),
        env
      );
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('Access-Control-Allow-Origin'), previewOrigin);

      const evilPreflight = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/health', {
          method: 'OPTIONS',
          headers: { Origin: 'https://evil.example.com' },
        }),
        env
      );
      assert.equal(evilPreflight.status, 403);

      // 3. POST /api/v1/qbite/events without NEXUS service-account creds fails with explicit 503 FIRESTORE_SERVICE_AUTH_REQUIRED
      const ingestNoSaRes = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/qbite/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ eventId: 'evt-1' }),
        }),
        env
      );
      assert.equal(ingestNoSaRes.status, 503);
      const ingestNoSaJson = (await ingestNoSaRes.json()) as { error?: { code?: string } };
      assert.equal(ingestNoSaJson.error?.code, 'FIRESTORE_SERVICE_AUTH_REQUIRED');
    } finally {
      restore();
      clearQBiteEventJwksCacheForTests();
      clearNexusFirestoreTokenCacheForTests();
    }
  });

  await t.test('10. Token claim diagnostic verifies iss/aud/email/email_verified and 403 logs output only sanitized request details', async () => {
    clearQBiteEventJwksCacheForTests();
    clearNexusFirestoreTokenCacheForTests();
    const { privateKey, publicJwk } = await generateRsaPairWithPkcs8Pem('kid-fs-diag');
    const nowSec = Math.floor(Date.now() / 1000);

    const adminJwt = await signFirebaseJwt(privateKey, 'kid-fs-diag', makeFirebaseClaims({ exp: nowSec + 3600 }));
    const wrongProjectJwt = await signFirebaseJwt(
      privateKey,
      'kid-fs-diag',
      makeFirebaseClaims({
        iss: 'https://securetoken.google.com/other-project',
        aud: 'other-project',
      })
    );
    const nonAdminJwt = await signFirebaseJwt(
      privateKey,
      'kid-fs-diag',
      makeFirebaseClaims({ sub: 'student-diag-1', email: 'student@svce.ac.in' })
    );
    const unverifiedJwt = await signFirebaseJwt(
      privateKey,
      'kid-fs-diag',
      makeFirebaseClaims({ email_verified: false })
    );
    const expiredJwt = await signFirebaseJwt(
      privateKey,
      'kid-fs-diag',
      makeFirebaseClaims({ exp: nowSec - 120 })
    );

    const okDiag = diagnoseFirebaseIdTokenClaims(adminJwt, {
      expectedProjectId: NEXUS_PROJECT_ID,
      expectedAdminEmail: 'manojreddy8022@gmail.com',
      nowSec,
    });
    assert.equal(okDiag.allMatch, true);
    assert.equal(okDiag.issMatchesProject, true);
    assert.equal(okDiag.audMatchesProject, true);
    assert.equal(okDiag.emailMatchesAdmin, true);
    assert.equal(okDiag.emailVerified, true);
    assert.equal(okDiag.notExpired, true);
    assert.deepEqual(okDiag.mismatches, []);

    const badProjectDiag = diagnoseFirebaseIdTokenClaims(wrongProjectJwt, {
      expectedProjectId: NEXUS_PROJECT_ID,
      expectedAdminEmail: 'manojreddy8022@gmail.com',
      nowSec,
    });
    assert.equal(badProjectDiag.allMatch, false);
    assert.equal(badProjectDiag.issMatchesProject, false);
    assert.equal(badProjectDiag.audMatchesProject, false);

    const nonAdminDiag = diagnoseFirebaseIdTokenClaims(nonAdminJwt, {
      expectedProjectId: NEXUS_PROJECT_ID,
      expectedAdminEmail: 'manojreddy8022@gmail.com',
      nowSec,
    });
    assert.equal(nonAdminDiag.allMatch, false);
    assert.equal(nonAdminDiag.emailMatchesAdmin, false);

    const unverifiedDiag = diagnoseFirebaseIdTokenClaims(unverifiedJwt, {
      expectedProjectId: NEXUS_PROJECT_ID,
      expectedAdminEmail: 'manojreddy8022@gmail.com',
      nowSec,
    });
    assert.equal(unverifiedDiag.allMatch, false);
    assert.equal(unverifiedDiag.emailVerified, false);

    const expiredDiag = diagnoseFirebaseIdTokenClaims(expiredJwt, {
      expectedProjectId: NEXUS_PROJECT_ID,
      expectedAdminEmail: 'manojreddy8022@gmail.com',
      nowSec,
    });
    assert.equal(expiredDiag.allMatch, false);
    assert.equal(expiredDiag.notExpired, false);

    const mock = new InMemoryFirestoreRestMock(adminJwt, 'unused-sa-token', publicJwk);
    const restore = mock.install();
    const originalConsoleError = console.error;
    const capturedLogs: string[] = [];
    console.error = (...args: unknown[]) => {
      capturedLogs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    };

    const env: WorkerEnv = {
      ENVIRONMENT: 'production',
      STORAGE_MODE: 'firestore',
      NEXUS_FIREBASE_PROJECT_ID: NEXUS_PROJECT_ID,
      NEXUS_FIREBASE_DATABASE_ID: NEXUS_DATABASE_ID,
      NEXUS_ADMIN_EMAILS: 'manojreddy8022@gmail.com',
    };

    try {
      // Non-admin caller receives 403 and emits sanitized log with ONLY method, path, project, database
      const deniedRes = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/incidents', {
          headers: { Authorization: `Bearer ${nonAdminJwt}` },
        }),
        env
      );
      assert.equal(deniedRes.status, 403);
      assert.ok(capturedLogs.length >= 1);

      const logLine = capturedLogs.find((l) => l.includes('[NEXUS Firestore 403]'));
      assert.ok(logLine, 'Expected [NEXUS Firestore 403] sanitized console error log');
      assert.ok(!logLine.includes(nonAdminJwt), 'Sanitized 403 log must never contain raw ID token');
      assert.ok(!logLine.includes('Authorization'), 'Sanitized 403 log must never contain Authorization header');
      assert.ok(!logLine.includes('pageSize='), 'Sanitized 403 log must strip query string');

      const jsonMatch = logLine.match(/\{.*\}/);
      assert.ok(jsonMatch, 'Expected JSON details in [NEXUS Firestore 403] log');
      const parsedLog = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
      assert.deepEqual(Object.keys(parsedLog).sort(), ['database', 'method', 'path', 'project']);
      assert.equal(parsedLog.method, 'GET');
      assert.equal(parsedLog.project, NEXUS_PROJECT_ID);
      assert.equal(parsedLog.database, NEXUS_DATABASE_ID);
      assert.ok(
        parsedLog.path === '/documents/nexus_state/default' || parsedLog.path === '/documents/nexus_runbooks'
      );

      // Authorized bootstrap admin initializes nexus_state/default, nexus_runbooks, writes incident & audit log
      const createRes = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/incidents', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
          body: JSON.stringify({
            title: 'Admin runtime check incident',
            description: 'Verify permitted write and audit event creation on named database',
            category: 'APPLICATION',
            severity: 'MEDIUM',
            affectedApplication: 'QBite – SVCE Smart Cafe',
            affectedService: 'order-api',
            environment: 'production',
            source: 'Diagnostic Check',
            reporter: 'manojreddy8022@gmail.com',
          }),
        }),
        env
      );
      assert.equal(createRes.status, 201);
      const createJson = (await createRes.json()) as { incident: { id: string } };
      assert.ok(createJson.incident.id);

      const listRes = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/incidents', {
          headers: { Authorization: `Bearer ${adminJwt}` },
        }),
        env
      );
      assert.equal(listRes.status, 200);
      const listJson = (await listRes.json()) as { incidents: { id: string }[] };
      assert.ok(listJson.incidents.some((inc) => inc.id === createJson.incident.id));

      const auditRes = await workerEntry.fetch(
        new Request('https://nexus.manojreddy8022.workers.dev/api/v1/audit', {
          headers: { Authorization: `Bearer ${adminJwt}` },
        }),
        env
      );
      assert.equal(auditRes.status, 200);
      const auditJson = (await auditRes.json()) as { auditLogs: { incidentId: string | null }[] };
      assert.ok(auditJson.auditLogs.some((a) => a.incidentId === createJson.incident.id));

      // Verify zero service-account escalation occurred during interactive requests
      assert.equal(mock.oauthTokenRequests, 0);
      // Verify every Firestore REST URL targeted ONLY the exact intended named database
      assert.ok(
        mock.seenUrls
          .filter((u) => u.includes('firestore.googleapis.com'))
          .every((u) => u.includes(`/databases/${NEXUS_DATABASE_ID}/`) && !u.includes('/(default)/'))
      );
    } finally {
      console.error = originalConsoleError;
      restore();
      clearQBiteEventJwksCacheForTests();
      clearNexusFirestoreTokenCacheForTests();
    }
  });
});


