import { handleAiHealth } from './handlers/api';
import { errorResponse } from './middleware/validation';
import { handleApiRequest } from './router';
import {
  extractBearerTokenFromRequest,
  FirestoreStorageAdapter,
  resolveNexusFirestoreConfig,
} from './services/firestore-adapter';
import type { WorkerEnv } from './types/env';

const DEFAULT_NEXUS_UI_ORIGINS = [
  'https://nexus.manojreddy8022.workers.dev',
  'https://ais-dev-5vs3ykmsoq7ezvriccbr4r-316718521676.asia-southeast1.run.app',
  'https://ais-pre-5vs3ykmsoq7ezvriccbr4r-316718521676.asia-southeast1.run.app',
];
const LOCAL_DEV_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

function resolveAllowedNexusCorsHeaders(request: Request, env: WorkerEnv): {
  originPresent: boolean;
  allowed: boolean;
  headers: Record<string, string>;
} {
  const origin = (request.headers.get('Origin') || '').trim();
  if (!origin) {
    return { originPresent: false, allowed: true, headers: {} };
  }

  const isProd = env.ENVIRONMENT === 'production';
  const configured = (env.NEXUS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '*')
    .filter((s) => !isProd || s.startsWith('https://'));

  const allowlist = new Set<string>([
    ...DEFAULT_NEXUS_UI_ORIGINS,
    ...configured,
    ...(isProd ? [] : LOCAL_DEV_ORIGINS),
  ]);

  if (!allowlist.has(origin)) {
    return { originPresent: true, allowed: false, headers: {} };
  }

  return {
    originPresent: true,
    allowed: true,
    headers: {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Nexus-Firebase-Auth',
      'Access-Control-Max-Age': '86400',
    },
  };
}

function attachCorsHeaders(response: Response, corsHeaders: Record<string, string>): Response {
  const entries = Object.entries(corsHeaders);
  if (entries.length === 0) return response;
  const headers = new Headers(response.headers);
  for (const [k, v] of entries) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const isQBiteEventsRoute = path === '/api/v1/qbite/events';
      const cors = isQBiteEventsRoute ? null : resolveAllowedNexusCorsHeaders(request, env);

      if (cors && request.method.toUpperCase() === 'OPTIONS') {
        if (cors.originPresent && !cors.allowed) {
          return errorResponse('Origin is not allowlisted for NEXUS API access.', 403, 'ORIGIN_NOT_ALLOWED');
        }
        return new Response(null, {
          status: 204,
          headers: {
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            ...cors.headers,
          },
        });
      }

      if (path === '/api/v1/ai/health' && (request.method.toUpperCase() === 'GET' || request.method.toUpperCase() === 'POST')) {
        const aiRes = await handleAiHealth(env, request);
        return cors ? attachCorsHeaders(aiRes, cors.headers) : aiRes;
      }

      const firestoreConfig = resolveNexusFirestoreConfig(env);
      if (!firestoreConfig) {
        const errRes = errorResponse(
          'Cloud Firestore configuration (NEXUS_FIREBASE_PROJECT_ID and NEXUS_FIREBASE_DATABASE_ID) is required. Legacy D1 and DemoStorageAdapter fallbacks are disabled.',
          503,
          'FIRESTORE_CONFIG_MISSING'
        );
        return cors ? attachCorsHeaders(errRes, cors.headers) : errRes;
      }

      const callerBearerToken = extractBearerTokenFromRequest(request);
      const hasServiceAccount = Boolean(
        firestoreConfig.clientEmail && firestoreConfig.privateKey
      );

      const storage = new FirestoreStorageAdapter(firestoreConfig, env, {
        callerBearerToken,
        // Allow server service-account fallback ONLY on /api/v1/qbite/events (authenticated by HMAC/Firebase/OPS_TOKEN)
        // or GET /api/v1/health when service-account credentials are explicitly provisioned.
        // Never bypass caller authorization when a Firebase bearer token is supplied on interactive operator routes.
        allowServiceAccountFallback: isQBiteEventsRoute || path === '/api/v1/health',
        preferServiceAccountOnly: isQBiteEventsRoute && hasServiceAccount,
      });

      const response = await handleApiRequest(request, storage, env, 'Cloudflare Workers');
      return cors ? attachCorsHeaders(response, cors.headers) : response;
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Static asset binding (ASSETS) not configured.', { status: 404 });
  },
};
