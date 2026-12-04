import { errorResponse } from './middleware/validation';
import { handleApiRequest } from './router';
import {
  extractBearerTokenFromRequest,
  FirestoreStorageAdapter,
  resolveNexusFirestoreConfig,
} from './services/firestore-adapter';
import type { WorkerEnv } from './types/env';

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const firestoreConfig = resolveNexusFirestoreConfig(env);
      if (!firestoreConfig) {
        return errorResponse(
          'Cloud Firestore configuration (NEXUS_FIREBASE_PROJECT_ID and NEXUS_FIREBASE_DATABASE_ID) is required. Legacy D1 and DemoStorageAdapter fallbacks are disabled.',
          503,
          'FIRESTORE_CONFIG_MISSING'
        );
      }

      const path = url.pathname.replace(/\/+$/, '') || '/';
      const callerBearerToken = extractBearerTokenFromRequest(request);
      const isQBiteEventsRoute = path === '/api/v1/qbite/events';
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

      return handleApiRequest(request, storage, env, 'Cloudflare Workers');
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Static asset binding (ASSETS) not configured.', { status: 404 });
  },
};
