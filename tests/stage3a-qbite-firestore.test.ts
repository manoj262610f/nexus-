import assert from 'node:assert/strict';
import test from 'node:test';
import { handleApiRequest } from '../worker/router';
import { DemoStorageAdapter } from '../worker/services/demo-adapter';
import { hasRealQBiteConfiguration, QBiteLiveAdapter } from '../worker/services/integration-adapter';
import {
  clearQBiteTokenCacheForTests,
  getFirestoreAccessToken,
  QBiteFirestoreClient,
  QBiteFirestoreError,
  resolveQBiteFirebaseConfig,
} from '../worker/services/qbite-firestore';
import type { WorkerEnv } from '../worker/types/env';

const TEST_PROJECT_ID = 'hypnic-factor-nlcf1';
const TEST_DATABASE_ID = 'ai-studio-6a32d158-9da5-4a95-8048-53f9ee9259ff';
const TEST_CLIENT_EMAIL = 'nexus-qbite-readonly@hypnic-factor-nlcf1.iam.gserviceaccount.com';

async function generateTestPkcs8Pem(): Promise<string> {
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
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const bytes = new Uint8Array(pkcs8);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary);
  const lines = b64.match(/.{1,64}/g)?.join('\n') || b64;
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----`;
}

async function callApi(
  storage: DemoStorageAdapter,
  path: string,
  env: WorkerEnv = {},
  method = 'GET',
  body?: Record<string, unknown>
) {
  const req = new Request(`https://nexus-test.local${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await handleApiRequest(req, storage, env, 'Node Test Runner');
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

test('Stage 3A: QBite Firestore REST Connector & Live Adapter', async (t) => {
  await t.test('1. resolveQBiteFirebaseConfig requires all 4 non-placeholder secrets', () => {
    assert.equal(
      resolveQBiteFirebaseConfig({
        QBITE_FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
        QBITE_FIREBASE_DATABASE_ID: TEST_DATABASE_ID,
      }),
      null
    );
    assert.equal(
      hasRealQBiteConfiguration({
        QBITE_FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
        QBITE_FIREBASE_DATABASE_ID: TEST_DATABASE_ID,
        QBITE_FIREBASE_CLIENT_EMAIL: 'YOUR_READONLY_SERVICE_ACCOUNT_EMAIL',
        QBITE_FIREBASE_PRIVATE_KEY: 'NOT_CONFIGURED',
      }),
      false
    );
  });

  await t.test('2. Named database routing, OAuth2 token caching, and PII-free projection queries', async () => {
    clearQBiteTokenCacheForTests();
    const privateKey = await generateTestPkcs8Pem();
    const config = {
      projectId: TEST_PROJECT_ID,
      databaseId: TEST_DATABASE_ID,
      clientEmail: TEST_CLIENT_EMAIL,
      privateKey,
    };

    const originalFetch = globalThis.fetch;
    let oauthCalls = 0;
    const requestedUrls: string[] = [];
    const runQueryPayloads: Record<string, unknown>[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url === 'https://oauth2.googleapis.com/token') {
        oauthCalls += 1;
        return new Response(
          JSON.stringify({ access_token: `test-token-${oauthCalls}`, expires_in: 3600 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      assert.ok(
        url.includes(`/projects/${TEST_PROJECT_ID}/databases/${TEST_DATABASE_ID}/documents`),
        `Expected named database path, got ${url}`
      );
      assert.ok(!url.includes('/databases/(default)/'), 'Must never access (default) Firestore database');
      assert.ok(!url.includes('/users'), 'Must never read users collection');

      if (url.includes('/settings/main')) {
        return new Response(
          JSON.stringify({
            name: `projects/${TEST_PROJECT_ID}/databases/${TEST_DATABASE_ID}/documents/settings/main`,
            fields: {
              status: { stringValue: 'OPEN' },
              operatingHours: { stringValue: '08:00 - 17:00' },
              schedulingEnabled: { booleanValue: true },
              maxOrdersPerSlot: { integerValue: '20' },
              kitchenLeadTimeMinutes: { integerValue: '15' },
            },
          }),
          { status: 200 }
        );
      }

      if (url.includes('/foods?')) {
        return new Response(
          JSON.stringify({
            documents: [
              {
                name: `projects/${TEST_PROJECT_ID}/databases/${TEST_DATABASE_ID}/documents/foods/item-1`,
                fields: {
                  id: { stringValue: 'item-1' },
                  name: { stringValue: 'Masala Dosa' },
                  category: { stringValue: 'Breakfast' },
                  price: { integerValue: '50' },
                  isAvailable: { booleanValue: true },
                },
              },
              {
                name: `projects/${TEST_PROJECT_ID}/databases/${TEST_DATABASE_ID}/documents/foods/item-2`,
                fields: {
                  id: { stringValue: 'item-2' },
                  name: { stringValue: 'Veg Puff' },
                  category: { stringValue: 'Snacks' },
                  price: { integerValue: '25' },
                  isAvailable: { booleanValue: false },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (url.includes('/queue/')) {
        return new Response(
          JSON.stringify({
            name: `projects/${TEST_PROJECT_ID}/databases/${TEST_DATABASE_ID}/documents/queue/2026-12-03`,
            fields: {
              dateKey: { stringValue: '2026-12-03' },
              lastToken: { integerValue: '42' },
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith(':runQuery')) {
        const parsed = JSON.parse(String(init?.body || '{}')) as {
          structuredQuery?: {
            from?: { collectionId?: string }[];
            select?: { fields?: { fieldPath: string }[] };
          };
        };
        runQueryPayloads.push(parsed);
        const collectionId = parsed.structuredQuery?.from?.[0]?.collectionId;
        const selected = (parsed.structuredQuery?.select?.fields || []).map((f) => f.fieldPath);

        // Enforce strictly zero PII fields in projections
        for (const forbidden of ['userId', 'studentUid', 'userName', 'userEmail', 'notes', 'items', 'orderId', 'title', 'message']) {
          assert.ok(!selected.includes(forbidden), `Forbidden PII field ${forbidden} requested on ${collectionId}`);
        }

        if (collectionId === 'orders') {
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: 'projects/x/databases/y/documents/orders/o1',
                  fields: {
                    status: { stringValue: 'PREPARING' },
                    orderType: { stringValue: 'instant' },
                    dateKey: { stringValue: '2026-12-03' },
                    paymentStatus: { stringValue: 'PAID' },
                    estimatedWaitMin: { integerValue: '10' },
                  },
                },
              },
              {
                document: {
                  name: 'projects/x/databases/y/documents/orders/o2',
                  fields: {
                    status: { stringValue: 'READY' },
                    orderType: { stringValue: 'scheduled' },
                    dateKey: { stringValue: '2026-12-03' },
                    paymentStatus: { stringValue: 'PENDING' },
                    estimatedWaitMin: { integerValue: '14' },
                  },
                },
              },
            ]),
            { status: 200 }
          );
        }

        if (collectionId === 'notifications') {
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: 'projects/x/databases/y/documents/notifications/n1',
                  fields: {
                    type: { stringValue: 'READY_ALERT' },
                    read: { booleanValue: false },
                    createdAt: { stringValue: '2026-12-03T10:00:00Z' },
                  },
                },
              },
            ]),
            { status: 200 }
          );
        }
      }

      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    try {
      const token1 = await getFirestoreAccessToken(config);
      const token2 = await getFirestoreAccessToken(config);
      assert.equal(token1, 'test-token-1');
      assert.equal(token2, 'test-token-1');
      assert.equal(oauthCalls, 1, 'Access token should be cached across calls');

      const client = new QBiteFirestoreClient(config);
      const [settings, menu, queue, orders, notifs] = await Promise.all([
        client.readCanteenSettings(),
        client.readMenuOperationalSnapshot(),
        client.readQueueOperationalState('2026-12-03'),
        client.readOrderStatusAggregates('2026-12-03'),
        client.readNotificationAggregates(),
      ]);

      assert.equal(settings.status, 'OPEN');
      assert.equal(menu.totalItems, 2);
      assert.equal(menu.availableCount, 1);
      assert.equal(menu.unavailableCount, 1);
      assert.equal(queue.lastToken, 42);
      assert.equal(orders.todayTotal, 2);
      assert.equal(orders.activeKitchenQueueCount, 1);
      assert.equal(orders.byStatus.READY, 1);
      assert.equal(notifs.unreadCount, 1);
      assert.equal(notifs.readyAlertCount, 1);
      assert.equal(runQueryPayloads.length, 2);
      assert.ok(requestedUrls.some((u) => u.includes('/settings/main')));
    } finally {
      globalThis.fetch = originalFetch;
      clearQBiteTokenCacheForTests();
    }
  });

  await t.test('3. Handles auth rejection (403 PERMISSION_DENIED) cleanly and never fakes live connection', async () => {
    clearQBiteTokenCacheForTests();
    const privateKey = await generateTestPkcs8Pem();
    const env: WorkerEnv = {
      QBITE_FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
      QBITE_FIREBASE_DATABASE_ID: TEST_DATABASE_ID,
      QBITE_FIREBASE_CLIENT_EMAIL: TEST_CLIENT_EMAIL,
      QBITE_FIREBASE_PRIVATE_KEY: privateKey,
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'valid-token', expires_in: 3600 }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { code: 403, message: 'Missing permissions' } }), { status: 403 });
    }) as typeof fetch;

    try {
      const storage = new DemoStorageAdapter();
      const adapter = new QBiteLiveAdapter(env);
      const check = await adapter.checkServiceHealth();
      assert.equal(check.ok, false);
      assert.equal(adapter.isConnected, false);
      assert.match(check.detail, /PERMISSION_DENIED/);
      assert.ok(!check.detail.includes('BEGIN PRIVATE KEY'));

      // Switching to REAL_QBITE must stay blocked when Firestore rejects permissions
      const switchRes = await callApi(storage, '/api/v1/integration/mode', env, 'POST', {
        mode: 'REAL_QBITE',
        actor: 'Test Operator',
      });
      assert.equal(switchRes.status, 200);
      assert.equal(switchRes.json.switched, false);
      assert.equal(switchRes.json.activeMode, 'SIMULATION');
      const integration = switchRes.json.integration as { realQBiteStatus: string };
      assert.equal(integration.realQBiteStatus, 'ERROR');

      // Direct client error type assertion
      const client = new QBiteFirestoreClient({
        projectId: TEST_PROJECT_ID,
        databaseId: TEST_DATABASE_ID,
        clientEmail: TEST_CLIENT_EMAIL,
        privateKey,
      });
      await assert.rejects(
        () => client.readCanteenSettings(),
        (err: unknown) => err instanceof QBiteFirestoreError && err.code === 'PERMISSION_DENIED'
      );
    } finally {
      globalThis.fetch = originalFetch;
      clearQBiteTokenCacheForTests();
    }
  });

  await t.test('4. API self-test and REAL_QBITE mode succeed only when authenticated Firestore succeeds', async () => {
    clearQBiteTokenCacheForTests();
    const privateKey = await generateTestPkcs8Pem();
    const env: WorkerEnv = {
      QBITE_FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
      QBITE_FIREBASE_DATABASE_ID: TEST_DATABASE_ID,
      QBITE_FIREBASE_CLIENT_EMAIL: TEST_CLIENT_EMAIL,
      QBITE_FIREBASE_PRIVATE_KEY: privateKey,
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'ok-token', expires_in: 3600 }), { status: 200 });
      }
      if (url.includes('/settings/main')) {
        return new Response(
          JSON.stringify({
            name: 'projects/x/databases/y/documents/settings/main',
            fields: { status: { stringValue: 'OPEN' } },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/foods?')) {
        return new Response(JSON.stringify({ documents: [] }), { status: 200 });
      }
      if (url.includes('/queue/')) {
        return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      }
      if (url.endsWith(':runQuery')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    try {
      const storage = new DemoStorageAdapter();
      const testRes = await callApi(storage, '/api/v1/integration/test', env, 'POST', { actor: 'Test Operator' });
      assert.equal(testRes.status, 200);
      const checks = testRes.json.checks as { ok: boolean }[];
      const liveProbes = testRes.json.liveProbes as { ok: boolean }[];
      assert.equal(checks.length, 2);
      assert.equal(checks[1].ok, true);
      assert.equal(liveProbes.length, 7);
      assert.ok(liveProbes.every((p) => p.ok));

      const switchRes = await callApi(storage, '/api/v1/integration/mode', env, 'POST', {
        mode: 'REAL_QBITE',
        actor: 'Test Operator',
      });
      assert.equal(switchRes.status, 200);
      assert.equal(switchRes.json.switched, true);
      assert.equal(switchRes.json.activeMode, 'REAL_QBITE');
      const integration = switchRes.json.integration as { realQBiteStatus: string };
      assert.equal(integration.realQBiteStatus, 'CONNECTED_READ_ONLY');

      const entRes = await callApi(storage, '/api/v1/enterprise', env);
      assert.equal(entRes.status, 200);
      const enterprise = entRes.json.enterprise as { realQBiteConnected: boolean; integrationMode: string };
      assert.equal(enterprise.realQBiteConnected, true);
      assert.equal(enterprise.integrationMode, 'REAL_QBITE');
    } finally {
      globalThis.fetch = originalFetch;
      clearQBiteTokenCacheForTests();
    }
  });
});
