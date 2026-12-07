import assert from 'node:assert/strict';
import test from 'node:test';
import { demoProvider } from '../src/demo/demoProvider';
import { setGlobalOperatingMode } from '../src/context/OperatingModeContext';
import workerEntry from '../worker/index';
import { handleApiRequest } from '../worker/router';
import { DemoStorageAdapter } from '../worker/services/demo-adapter';
import {
  checkGeminiProviderHealth,
  clearGeminiHealthCacheForTests,
  sanitizeGeminiHealthMessage,
} from '../worker/services/gemini';
import type { StorageAdapter } from '../worker/services/storage';
import type { WorkerEnv } from '../worker/types/env';

test('NEXUS AI Provider Connectivity, Decoupling, Security & Demo State Suite', async (t) => {
  t.beforeEach(() => {
    clearGeminiHealthCacheForTests();
  });

  await t.test('1. Missing or placeholder GEMINI_API_KEY reports NOT CONNECTED with apiKeyConfigured=false', async () => {
    for (const badKey of [undefined, '', '   ', 'MY_GEMINI_API_KEY', 'YOUR_GEMINI_API_KEY', 'NOT_CONFIGURED']) {
      const diag = await checkGeminiProviderHealth({
        apiKey: badKey,
        modelName: 'gemini-4-hydrogen',
        operatingMode: 'LIVE',
      });
      assert.equal(diag.connectionState, 'NOT CONNECTED');
      assert.equal(diag.status, 'NOT_CONFIGURED');
      assert.equal(diag.apiKeyConfigured, false);
      assert.equal(diag.endpointVerified, false);
      assert.equal(diag.lastSuccessfulHealthCheck, null);
      assert.ok(diag.lastConnectionError && diag.lastConnectionError.includes('GEMINI_API_KEY'));
    }
  });

  await t.test('2. Live health check refuses to report CONNECTED when Gemini API rejects key, model, or network', async () => {
    const invalidKeyDiag = await checkGeminiProviderHealth({
      apiKey: 'AIzaSyFakeKeyForUnitTestOnly123456',
      modelName: 'gemini-4-hydrogen',
      operatingMode: 'LIVE',
      probeFn: async () => {
        throw new Error(
          JSON.stringify({
            error: {
              code: 400,
              message: 'API key not valid. Please pass a valid API key. ?key=AIzaSyFakeKeyForUnitTestOnly123456',
              status: 'INVALID_ARGUMENT',
            },
          })
        );
      },
    });
    assert.equal(invalidKeyDiag.connectionState, 'ERROR');
    assert.equal(invalidKeyDiag.status, 'ERROR');
    assert.equal(invalidKeyDiag.apiKeyConfigured, true);
    assert.equal(invalidKeyDiag.endpointVerified, false);
    assert.ok(!JSON.stringify(invalidKeyDiag).includes('AIzaSyFakeKeyForUnitTestOnly123456'));

    const missingModelDiag = await checkGeminiProviderHealth({
      apiKey: 'AIzaSyValidShapeKey999999999999',
      modelName: 'nonexistent-model',
      operatingMode: 'LIVE',
      probeFn: async () => {
        throw new Error(
          JSON.stringify({
            error: {
              code: 404,
              message: 'Model is not found: models/nonexistent-model',
              status: 'NOT_FOUND',
            },
          })
        );
      },
    });
    assert.equal(missingModelDiag.connectionState, 'ERROR');
    assert.ok(missingModelDiag.lastConnectionError?.includes('nonexistent-model'));

    const networkErrDiag = await checkGeminiProviderHealth({
      apiKey: 'AIzaSyValidShapeKey999999999999',
      modelName: 'gemini-4-hydrogen',
      operatingMode: 'LIVE',
      probeFn: async () => {
        throw new Error('fetch failed: ECONNREFUSED generativelanguage.googleapis.com');
      },
    });
    assert.equal(networkErrDiag.connectionState, 'ERROR');
    assert.ok(networkErrDiag.lastConnectionError?.includes('Network error'));
  });

  await t.test('3. Live health check reports CONNECTED only after verified Gemini API call & never leaks secrets', async () => {
    const fakeSecret = 'AIzaSySecretValueMustNeverLeakInHealthJson123';
    const originalFetch = globalThis.fetch;
    let calledUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calledUrls.push(url);
      if (url.includes('generativelanguage.googleapis.com')) {
        const keyHeader =
          init?.headers instanceof Headers
            ? init.headers.get('x-goog-api-key')
            : (init?.headers as Record<string, string> | undefined)?.['x-goog-api-key'];
        assert.ok(url.includes('gemini-4-hydrogen'), `Expected configured model in Gemini URL, got ${url}`);
        assert.ok(
          keyHeader === fakeSecret || url.includes(fakeSecret),
          'Expected GoogleGenAI request to carry configured API key'
        );
        return new Response(
          JSON.stringify({
            name: 'models/gemini-4-hydrogen',
            displayName: 'Gemini 4 Hydrogen',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected external fetch URL: ${url}`);
    }) as typeof fetch;

    try {
      const env: WorkerEnv = {
        ENVIRONMENT: 'production',
        STORAGE_MODE: 'firestore',
        GEMINI_API_KEY: fakeSecret,
        GEMINI_MODEL: 'gemini-4-hydrogen',
      };
      const res = await workerEntry.fetch(new Request('https://nexus.example.workers.dev/api/v1/ai/health', { method: 'POST' }), env);
      assert.equal(res.status, 200);
      const rawText = await res.text();
      assert.ok(!rawText.includes(fakeSecret), 'Response must NEVER contain raw GEMINI_API_KEY');
      const json = JSON.parse(rawText) as {
        gemini: { status: string; model: string; detail: string };
        aiDiagnostics: {
          provider: string;
          connectionState: string;
          modelConfigured: string;
          apiKeyConfigured: boolean;
          lastSuccessfulHealthCheck: string | null;
          lastConnectionError: string | null;
          operatingMode: string;
          endpointVerified: boolean;
        };
      };
      assert.equal(json.gemini.status, 'CONFIGURED');
      assert.equal(json.aiDiagnostics.provider, 'Google Gemini API');
      assert.equal(json.aiDiagnostics.connectionState, 'CONNECTED');
      assert.equal(json.aiDiagnostics.modelConfigured, 'gemini-4-hydrogen');
      assert.equal(json.aiDiagnostics.apiKeyConfigured, true);
      assert.ok(json.aiDiagnostics.lastSuccessfulHealthCheck);
      assert.equal(json.aiDiagnostics.lastConnectionError, null);
      assert.equal(json.aiDiagnostics.operatingMode, 'LIVE');
      assert.equal(json.aiDiagnostics.endpointVerified, true);
      assert.equal(calledUrls.length, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test('4. AI health is completely decoupled from Firestore connectivity and auth errors (401/403)', async () => {
    const fakeSecret = 'AIzaSyDecoupledCheckKey987654321';
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(JSON.stringify({ name: 'models/gemini-4-hydrogen' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      // Any unexpected Firestore call simulates HTTP 403 denied
      return new Response(JSON.stringify({ error: { code: 403, message: 'PERMISSION_DENIED' } }), { status: 403 });
    }) as typeof fetch;

    try {
      const mockStorage = {
        mode: 'FIRESTORE',
        async checkConnectivity() {
          return {
            ok: false,
            detail: 'Authentication required. Sign in with an authorized NEXUS Google operator account to access Cloud Firestore.',
          };
        },
        async listSystemEvents() {
          return [];
        },
      } as unknown as StorageAdapter;

      const res = await handleApiRequest(
        new Request('http://localhost:3000/api/v1/health'),
        mockStorage,
        { GEMINI_API_KEY: fakeSecret, GEMINI_MODEL: 'gemini-4-hydrogen' },
        'Test Runner'
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        database: { status: string };
        gemini: { status: string };
        aiDiagnostics: { connectionState: string; apiKeyConfigured: boolean };
      };
      assert.equal(body.database.status, 'NOT_CONFIGURED');
      assert.equal(body.gemini.status, 'CONFIGURED');
      assert.equal(body.aiDiagnostics.connectionState, 'CONNECTED');
      assert.equal(body.aiDiagnostics.apiKeyConfigured, true);

      // And /api/v1/ai/health succeeds even if Firestore config env vars are omitted in Worker entrypoint
      const aiOnlyRes = await workerEntry.fetch(
        new Request('https://nexus.example.workers.dev/api/v1/ai/health'),
        { GEMINI_API_KEY: fakeSecret, GEMINI_MODEL: 'gemini-4-hydrogen' }
      );
      assert.equal(aiOnlyRes.status, 200);
      const aiOnlyJson = (await aiOnlyRes.json()) as { aiDiagnostics: { connectionState: string } };
      assert.equal(aiOnlyJson.aiDiagnostics.connectionState, 'CONNECTED');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test('5. Demo Mode reports SIMULATED AI CONNECTED without external Gemini API calls', async () => {
    setGlobalOperatingMode('DEMO');
    const demoStorage = new DemoStorageAdapter();
    await demoStorage.ensureInitialized();

    const health = await demoProvider.getHealth();
    assert.equal(health.gemini.status, 'SIMULATED_CONNECTED');
    assert.equal(health.aiDiagnostics?.connectionState, 'SIMULATED AI CONNECTED');
    assert.equal(health.aiDiagnostics?.operatingMode, 'DEMO');
    assert.equal(health.aiDiagnostics?.apiKeyConfigured, false);
    assert.equal(health.aiDiagnostics?.lastConnectionError, null);
    assert.ok(health.aiDiagnostics?.lastSuccessfulHealthCheck);

    const probe = await demoProvider.probeAiHealth();
    assert.equal(probe.aiDiagnostics.connectionState, 'SIMULATED AI CONNECTED');
    assert.equal(probe.gemini.status, 'SIMULATED_CONNECTED');
  });

  await t.test('6. Secret sanitizer redacts raw keys, query parameters, and bearer tokens', () => {
    const raw =
      'Failed calling https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen?key=AIzaSySensitiveKey123456 with header Bearer eyJhbGciOi.secret.token';
    const clean = sanitizeGeminiHealthMessage(raw);
    assert.ok(!clean.includes('AIzaSySensitiveKey123456'));
    assert.ok(!clean.includes('eyJhbGciOi'));
    assert.ok(clean.includes('[REDACTED'));
  });
});
