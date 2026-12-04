import { errorResponse } from './middleware/validation';
import { handleApiRequest } from './router';
import { D1StorageAdapter } from './services/d1-adapter';
import { DemoStorageAdapter } from './services/demo-adapter';
import type { WorkerEnv } from './types/env';

let fallbackDemoAdapter: DemoStorageAdapter | null = null;

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const requiresD1 =
        env.ENVIRONMENT === 'production' || env.STORAGE_MODE === 'cloudflare-d1';

      if (requiresD1 && !env.DB) {
        return errorResponse(
          'Cloudflare D1 database binding (DB) is required in production. DemoStorageAdapter fallback is disabled.',
          503,
          'D1_BINDING_MISSING'
        );
      }

      const storage = env.DB
        ? new D1StorageAdapter(env.DB)
        : (fallbackDemoAdapter ??= new DemoStorageAdapter());

      return handleApiRequest(request, storage, env, 'Cloudflare Workers');
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Static asset binding (ASSETS) not configured.', { status: 404 });
  },
};
