import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { handleApiRequest } from './worker/router';
import { DemoStorageAdapter } from './worker/services/demo-adapter';
import type { SeedBundle } from './worker/services/seed';
import type { WorkerEnv } from './worker/types/env';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEMO_DB_PATH = path.resolve(__dirname, '.nexus-demo-store.json');

function resolveListenPort(): number {
  const portArgIdx = process.argv.indexOf('--port');
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const parsed = Number(process.argv[portArgIdx + 1]);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT || 3000);
  const envPort = process.env.PORT ? Number(process.env.PORT) : undefined;
  const nginxPort = process.env.NGINX_PORT ? Number(process.env.NGINX_PORT) : undefined;
  if (envPort && Number.isInteger(envPort) && envPort !== nginxPort) {
    return envPort;
  }
  return defaultAppPort;
}

const PORT = resolveListenPort();

function isHostedPreviewEnvironment(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    process.env.DISABLE_HMR === 'true' ||
    Boolean(process.env.NGINX_PORT) ||
    Boolean(process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL')
  );
}

export function createPreviewStorage(): DemoStorageAdapter {
  return new DemoStorageAdapter({
    loadSnapshot: () => {
      try {
        if (fs.existsSync(DEMO_DB_PATH)) {
          const raw = fs.readFileSync(DEMO_DB_PATH, 'utf-8');
          const parsed = JSON.parse(raw) as SeedBundle;
          if (parsed && parsed.seedVersion === 2) {
            return parsed;
          }
        }
      } catch {
        // Ignore corrupt snapshot and re-seed cleanly
      }
      return null;
    },
    saveSnapshot: (bundle) => {
      fs.writeFileSync(DEMO_DB_PATH, JSON.stringify(bundle, null, 2), 'utf-8');
    },
  });
}

export async function createServerApp(httpServer?: http.Server) {
  const app = express();
  app.set('trust proxy', true);

  const storage = createPreviewStorage();
  await storage.ensureInitialized();

  // Read raw request body for Web-Standard Request adapter
  app.use('/api/v1', express.raw({ type: '*/*', limit: '1mb' }));

  app.use('/api/v1', async (req, res) => {
    const protocol = req.protocol || 'http';
    const host = req.get('host') || `localhost:${PORT}`;
    const targetUrl = `${protocol}://${host}${req.originalUrl}`;

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(', '));
    }

    const method = req.method.toUpperCase();
    const hasBody = method !== 'GET' && method !== 'HEAD';
    const bodyBuffer = hasBody && Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : undefined;

    const webRequest = new Request(targetUrl, {
      method,
      headers,
      body: bodyBuffer,
    });

    const workerEnv: WorkerEnv = {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
      ENVIRONMENT: process.env.NODE_ENV === 'production' ? 'aistudio-preview' : 'aistudio-development',
      STORAGE_MODE: 'demo-adapter',
    };

    const webResponse = await handleApiRequest(webRequest, storage, workerEnv, 'Node/Express Preview Adapter');

    res.status(webResponse.status);
    webResponse.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const arrayBuffer = await webResponse.arrayBuffer();
    res.send(Buffer.from(arrayBuffer));
  });

  if (isHostedPreviewEnvironment()) {
    const distPath = path.resolve(__dirname, 'dist');
    if (process.env.NODE_ENV !== 'production') {
      const { build } = await import('vite');
      await build();
    }
    app.use(express.static(distPath));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: httpServer ? { server: httpServer } : false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  return app;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  const httpServer = http.createServer();
  createServerApp(httpServer)
    .then((app) => {
      httpServer.on('request', app);
      httpServer.listen(PORT, '0.0.0.0', () => {
        console.log(
          `NEXUS AI server listening on http://0.0.0.0:${PORT} (mode: ${
            isHostedPreviewEnvironment() ? 'static-preview-no-hmr' : 'vite-hmr'
          })`
        );
      });
    })
    .catch((err) => {
      console.error('Failed to start NEXUS AI server:', err);
      process.exit(1);
    });
}

