import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { handleApiRequest } from './worker/router';
import { DemoStorageAdapter } from './worker/services/demo-adapter';
import {
  extractBearerTokenFromRequest,
  FirestoreStorageAdapter,
  resolveNexusFirestoreConfig,
} from './worker/services/firestore-adapter';
import { SEED_VERSION, type SeedBundle } from './worker/services/seed';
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

function isProductionBuildMode(): boolean {
  return process.env.NODE_ENV === 'production';
}

function shouldEnableViteHmr(): boolean {
  if (process.env.DISABLE_HMR === 'true' || isProductionBuildMode()) return false;
  if (
    process.env.NGINX_PORT ||
    process.env.K_SERVICE ||
    process.env.CLOUD_RUN_JOB ||
    (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL')
  ) {
    return false;
  }
  return process.env.ENABLE_HMR === 'true';
}

export function createPreviewStorage(): DemoStorageAdapter {
  return new DemoStorageAdapter({
    loadSnapshot: () => {
      try {
        if (fs.existsSync(DEMO_DB_PATH)) {
          const raw = fs.readFileSync(DEMO_DB_PATH, 'utf-8');
          const parsed = JSON.parse(raw) as SeedBundle;
          if (parsed && parsed.seedVersion === SEED_VERSION) {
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

  const storageMode = process.env.STORAGE_MODE || 'firestore';
  const previewStorage = createPreviewStorage();
  if (storageMode !== 'firestore') {
    await previewStorage.ensureInitialized();
  }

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
      ENVIRONMENT: isProductionBuildMode() ? 'aistudio-preview' : 'aistudio-development',
      STORAGE_MODE: storageMode,
      NEXUS_FIREBASE_PROJECT_ID: process.env.NEXUS_FIREBASE_PROJECT_ID || 'hypnic-factor-nlcf1',
      NEXUS_FIREBASE_DATABASE_ID: process.env.NEXUS_FIREBASE_DATABASE_ID || 'ai-studio-nexus',
      NEXUS_FIREBASE_CLIENT_EMAIL: process.env.NEXUS_FIREBASE_CLIENT_EMAIL,
      NEXUS_FIREBASE_PRIVATE_KEY: process.env.NEXUS_FIREBASE_PRIVATE_KEY,
      QBITE_API_BASE_URL: process.env.QBITE_API_BASE_URL,
      QBITE_FIREBASE_PROJECT_ID: process.env.QBITE_FIREBASE_PROJECT_ID,
      QBITE_FIREBASE_DATABASE_ID: process.env.QBITE_FIREBASE_DATABASE_ID,
      QBITE_FIREBASE_CLIENT_EMAIL: process.env.QBITE_FIREBASE_CLIENT_EMAIL,
      QBITE_FIREBASE_PRIVATE_KEY: process.env.QBITE_FIREBASE_PRIVATE_KEY,
      QBITE_EVENT_INGEST_SECRET: process.env.QBITE_EVENT_INGEST_SECRET,
      QBITE_ALLOWED_ORIGINS: process.env.QBITE_ALLOWED_ORIGINS,
      NEXUS_OPS_TOKEN: process.env.NEXUS_OPS_TOKEN,
      NEXUS_ADMIN_EMAILS: process.env.NEXUS_ADMIN_EMAILS || 'manojreddy8022@gmail.com,manojreddy8283@gmail.com',
      QBITE_RATE_LIMIT_IP_MAX: process.env.QBITE_RATE_LIMIT_IP_MAX,
      QBITE_RATE_LIMIT_USER_MAX: process.env.QBITE_RATE_LIMIT_USER_MAX,
    };

    const firestoreCfg =
      workerEnv.STORAGE_MODE === 'firestore' ? resolveNexusFirestoreConfig(workerEnv) : null;
    const reqPath = new URL(targetUrl).pathname.replace(/\/+$/, '') || '/';
    const isQBiteEventsRoute = reqPath === '/api/v1/qbite/events';
    const requestStorage = firestoreCfg
      ? new FirestoreStorageAdapter(firestoreCfg, workerEnv, {
          callerBearerToken: extractBearerTokenFromRequest(webRequest),
          allowServiceAccountFallback: isQBiteEventsRoute || reqPath === '/api/v1/health',
          preferServiceAccountOnly:
            isQBiteEventsRoute && Boolean(firestoreCfg.clientEmail && firestoreCfg.privateKey),
        })
      : previewStorage;

    const webResponse = await handleApiRequest(
      webRequest,
      requestStorage,
      workerEnv,
      'Node/Express Preview Adapter'
    );

    res.status(webResponse.status);
    webResponse.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const arrayBuffer = await webResponse.arrayBuffer();
    res.send(Buffer.from(arrayBuffer));
  });

  if (isProductionBuildMode()) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const enableHmr = shouldEnableViteHmr() && Boolean(httpServer);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        host: '0.0.0.0',
        allowedHosts: true,
        hmr: enableHmr ? { server: httpServer, path: '/__vite_hmr' } : false,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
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
        const modeLabel = isProductionBuildMode()
          ? 'production-static'
          : shouldEnableViteHmr()
            ? 'vite-middleware-hmr'
            : 'vite-middleware-no-hmr';
        console.log(`NEXUS AI server listening on http://0.0.0.0:${PORT} (mode: ${modeLabel})`);
      });
    })
    .catch((err) => {
      console.error('Failed to start NEXUS AI server:', err);
      process.exit(1);
    });
}

