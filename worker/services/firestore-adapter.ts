import type {
  AITriageResult,
  ApprovalRecord,
  AuditLogRecord,
  DiagnosticLogRecord,
  ExecutionRecord,
  ITTicket,
  Incident,
  IncidentDetailBundle,
  IncidentNote,
  IntegrationStatusReport,
  InvestigationRecord,
  QBiteIntegrationMode,
  QBiteOperationalEventRecord,
  RecoveryPlan,
  RunbookRecord,
  SimulationEnvironmentMode,
  SystemEventRecord,
} from '../../src/types/nexus';
import type { WorkerEnv } from '../types/env';
import { ensureCompleteInvestigationRecord } from './gemini';
import { verifyFirebaseIdToken } from './qbite-event-auth';
import { PREDEFINED_RUNBOOKS } from './runbook-engine';
import {
  buildScenarioBaselineData,
  createDemoSeedBundle,
  QBITE_SCENARIOS,
  type SeedBundle,
} from './seed';
import type { StorageAdapter } from './storage';
import { createTicketForIncident } from './ticket-engine';
import { deterministicTriage } from './triage-engine';

const OAUTH_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
const DEFAULT_TIMEOUT_MS = 10_000;
const TOKEN_REFRESH_BUFFER_MS = 60_000;
const FIRESTORE_COMMIT_BATCH_LIMIT = 400;

export class FirestoreAdapterAuthError extends Error {
  public readonly status: 401 | 403 | 502 | 503 | 504;
  public readonly code: string;

  constructor(status: 401 | 403 | 502 | 503 | 504, code: string, message: string) {
    super(message);
    this.name = 'FirestoreAdapterAuthError';
    this.status = status;
    this.code = code;
  }
}

export interface NexusFirestoreConfig {
  projectId: string;
  databaseId: string;
  clientEmail?: string;
  privateKey?: string;
}

interface CachedServiceToken {
  accessToken: string;
  expiresAtMs: number;
}

const serviceTokenCache = new Map<string, CachedServiceToken>();
const inFlightServiceTokenRequests = new Map<string, Promise<string>>();

export function clearNexusFirestoreTokenCacheForTests(): void {
  serviceTokenCache.clear();
  inFlightServiceTokenRequests.clear();
}

function isPlaceholder(val?: string): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return /^(NOT_CONFIGURED|REPLACE_WITH_|YOUR_|MY_)/i.test(trimmed);
}

export function resolveNexusFirestoreConfig(env?: WorkerEnv): NexusFirestoreConfig | null {
  const projectId = env?.NEXUS_FIREBASE_PROJECT_ID?.trim() || '';
  const databaseId = env?.NEXUS_FIREBASE_DATABASE_ID?.trim() || '';
  if (isPlaceholder(projectId) || isPlaceholder(databaseId)) {
    return null;
  }

  const clientEmail = env?.NEXUS_FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = env?.NEXUS_FIREBASE_PRIVATE_KEY?.trim();
  const hasServiceAccount = !isPlaceholder(clientEmail) && !isPlaceholder(privateKey);

  return {
    projectId,
    databaseId,
    clientEmail: hasServiceAccount ? clientEmail : undefined,
    privateKey: hasServiceAccount ? privateKey : undefined,
  };
}

export function extractBearerTokenFromRequest(request: Request): string | null {
  const authHeader = (request.headers.get('Authorization') || '').trim();
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1].trim()) return null;
  return match[1].trim();
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function encodeJsonBase64Url(obj: Record<string, unknown>): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

function pemToPkcs8ArrayBuffer(rawPem: string): ArrayBuffer {
  const normalized = rawPem.replace(/\\n/g, '\n').trim();
  if (normalized.includes('BEGIN RSA PRIVATE KEY')) {
    throw new FirestoreAdapterAuthError(
      503,
      'FIRESTORE_SERVICE_AUTH_REQUIRED',
      'NEXUS_FIREBASE_PRIVATE_KEY must be in PKCS#8 format (BEGIN PRIVATE KEY).'
    );
  }
  const stripped = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!stripped) {
    throw new FirestoreAdapterAuthError(
      503,
      'FIRESTORE_SERVICE_AUTH_REQUIRED',
      'NEXUS_FIREBASE_PRIVATE_KEY is empty or malformed.'
    );
  }

  let binary: string;
  try {
    binary = atob(stripped);
  } catch {
    throw new FirestoreAdapterAuthError(
      503,
      'FIRESTORE_SERVICE_AUTH_REQUIRED',
      'NEXUS_FIREBASE_PRIVATE_KEY is not valid base64 PEM data.'
    );
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function createServiceAccountJwt(clientEmail: string, privateKey: string): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = encodeJsonBase64Url({ alg: 'RS256', typ: 'JWT' });
  const claims = encodeJsonBase64Url({
    iss: clientEmail,
    scope: DATASTORE_SCOPE,
    aud: OAUTH_TOKEN_ENDPOINT,
    iat: nowSec,
    exp: nowSec + 3600,
  });

  const unsigned = `${header}.${claims}`;
  const pkcs8Buffer = pemToPkcs8ArrayBuffer(privateKey);
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      'pkcs8',
      pkcs8Buffer,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
  } catch {
    throw new FirestoreAdapterAuthError(
      503,
      'FIRESTORE_SERVICE_AUTH_REQUIRED',
      'Failed to import NEXUS_FIREBASE_PRIVATE_KEY via Web Crypto.'
    );
  }

  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(unsigned)
  );
  return `${unsigned}.${toBase64Url(new Uint8Array(sig))}`;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new FirestoreAdapterAuthError(
        504,
        'FIRESTORE_TIMEOUT',
        `Cloud Firestore REST request timed out after ${timeoutMs}ms.`
      );
    }
    throw new FirestoreAdapterAuthError(
      502,
      'FIRESTORE_ERROR',
      'Network error communicating with Google Cloud Firestore REST API.'
    );
  } finally {
    clearTimeout(timer);
  }
}

async function getServiceAccountAccessToken(config: NexusFirestoreConfig): Promise<string> {
  if (!config.clientEmail || !config.privateKey) {
    throw new FirestoreAdapterAuthError(
      503,
      'FIRESTORE_SERVICE_AUTH_REQUIRED',
      'Server-side Cloud Firestore service-account credentials are not configured on this project.'
    );
  }

  const cacheKey = `${config.projectId}|${config.databaseId}|${config.clientEmail}`;
  const cached = serviceTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - Date.now() > TOKEN_REFRESH_BUFFER_MS) {
    return cached.accessToken;
  }

  const existingInFlight = inFlightServiceTokenRequests.get(cacheKey);
  if (existingInFlight) return existingInFlight;

  const promise = (async () => {
    const assertion = await createServiceAccountJwt(config.clientEmail!, config.privateKey!);
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });
    const res = await fetchWithTimeout(OAUTH_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new FirestoreAdapterAuthError(
        502,
        'FIRESTORE_ERROR',
        `Google OAuth2 service-account authentication failed (HTTP ${res.status}).`
      );
    }
    const payload = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!payload?.access_token) {
      throw new FirestoreAdapterAuthError(
        502,
        'FIRESTORE_ERROR',
        'Google OAuth2 response omitted access_token.'
      );
    }
    const expiresInSec = typeof payload.expires_in === 'number' ? payload.expires_in : 3600;
    serviceTokenCache.set(cacheKey, {
      accessToken: payload.access_token,
      expiresAtMs: Date.now() + expiresInSec * 1000,
    });
    return payload.access_token;
  })();

  inFlightServiceTokenRequests.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inFlightServiceTokenRequests.delete(cacheKey);
  }
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

type FirestoreValue = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
};

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

interface FirestoreCommitWrite {
  update?: {
    name: string;
    fields: Record<string, FirestoreValue>;
  };
  delete?: string;
  currentDocument?: {
    exists?: boolean;
    updateTime?: string;
  };
  updateTransforms?: {
    fieldPath: string;
    setToServerValue: 'REQUEST_TIME';
  }[];
}

function encodeFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    if (Number.isInteger(val) && Math.abs(val) <= Number.MAX_SAFE_INTEGER) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((v) => v !== undefined).map((v) => encodeFirestoreValue(v)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFirestoreValue(v);
    }
  }
  return fields;
}

function decodeFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('doubleValue' in val) return val.doubleValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue!.values!.map((v) => decodeFirestoreValue(v))
      : [];
  }
  if ('mapValue' in val) {
    return decodeFirestoreFields(val.mapValue?.fields);
  }
  return undefined;
}

function decodeFirestoreFields(fields?: Record<string, FirestoreValue>): Record<string, unknown> {
  if (!fields) return {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    result[key] = decodeFirestoreValue(value);
  }
  return result;
}

function docIdFromName(name: string): string {
  const parts = name.split('/');
  return parts[parts.length - 1] || name;
}

interface StateDocument {
  id: 'default';
  environmentMode: SimulationEnvironmentMode;
  integrationMode: QBiteIntegrationMode;
  lastIntegrationTest: IntegrationStatusReport['lastTestResult'];
  updatedAt: string;
}

export interface FirestoreStorageAdapterOptions {
  callerBearerToken?: string | null;
  /**
   * True ONLY for routes authenticated at the Worker boundary via non-admin mechanisms
   * (e.g. QBite HMAC relay, student Firebase telemetry token, NEXUS_OPS_TOKEN, or pre-auth IP rate limit).
   * Interactive operator routes leave this false so caller bearer tokens never escalate to service-account IAM.
   */
  allowServiceAccountFallback?: boolean;
  /**
   * True when an authenticated caller's Firebase token (e.g. QBite student) is NOT a NEXUS Firestore admin,
   * so telemetry persistence must use server service-account credentials (or fail closed if unconfigured).
   */
  preferServiceAccountOnly?: boolean;
}

export class FirestoreStorageAdapter implements StorageAdapter {
  public readonly mode = 'FIRESTORE' as const;
  private readonly config: NexusFirestoreConfig;
  private readonly env: WorkerEnv;
  private readonly options: FirestoreStorageAdapterOptions;
  private readonly documentsBasePath: string;
  private readonly documentsBaseUrl: string;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private verifiedCallerToken: string | null = null;

  constructor(config: NexusFirestoreConfig, env: WorkerEnv, options: FirestoreStorageAdapterOptions = {}) {
    this.config = config;
    this.env = env;
    this.options = options;
    this.documentsBasePath =
      `projects/${this.config.projectId}/databases/${this.config.databaseId}/documents`;
    this.documentsBaseUrl =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(this.config.projectId)}` +
      `/databases/${encodeURIComponent(this.config.databaseId)}/documents`;
  }

  public get hasCallerToken(): boolean {
    return Boolean(this.options.callerBearerToken);
  }

  public get hasServiceAccount(): boolean {
    return Boolean(this.config.clientEmail && this.config.privateKey);
  }

  private docName(collectionName: string, docId: string): string {
    return `${this.documentsBasePath}/${collectionName}/${docId}`;
  }

  private async resolveAuthHeaderToken(purpose: 'interactive' | 'service'): Promise<string> {
    if (purpose === 'service' || this.options.preferServiceAccountOnly) {
      if (this.hasServiceAccount) {
        return getServiceAccountAccessToken(this.config);
      }
      if (this.options.callerBearerToken && !this.options.preferServiceAccountOnly) {
        if (!this.verifiedCallerToken) {
          const check = await verifyFirebaseIdToken(this.options.callerBearerToken, this.env, {
            projectIdOverride: this.config.projectId,
          });
          if (!check.authenticated) {
            throw new FirestoreAdapterAuthError(check.status, check.code, check.message);
          }
          this.verifiedCallerToken = this.options.callerBearerToken;
        }
        return this.verifiedCallerToken;
      }
      throw new FirestoreAdapterAuthError(
        503,
        'FIRESTORE_SERVICE_AUTH_REQUIRED',
        'Cloud Firestore server service-account credentials are required for telemetry/rate-limit persistence when no admin operator session is present.'
      );
    }

    if (this.options.callerBearerToken) {
      if (!this.verifiedCallerToken) {
        const check = await verifyFirebaseIdToken(this.options.callerBearerToken, this.env, {
          projectIdOverride: this.config.projectId,
        });
        if (!check.authenticated) {
          throw new FirestoreAdapterAuthError(check.status, check.code, check.message);
        }
        this.verifiedCallerToken = this.options.callerBearerToken;
      }
      return this.verifiedCallerToken;
    }

    if (this.options.allowServiceAccountFallback && this.hasServiceAccount) {
      return getServiceAccountAccessToken(this.config);
    }

    throw new FirestoreAdapterAuthError(
      401,
      'AUTH_REQUIRED',
      'Authentication required. Sign in with an authorized NEXUS Google operator account to access Cloud Firestore.'
    );
  }

  private async requestFirestore(
    pathAndQuery: string,
    init: RequestInit = { method: 'GET' },
    purpose: 'interactive' | 'service' = 'interactive'
  ): Promise<Response> {
    const token = await this.resolveAuthHeaderToken(purpose);
    const url = `${this.documentsBaseUrl}${pathAndQuery}`;
    const res = await fetchWithTimeout(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });

    if (res.status === 401) {
      if (purpose === 'service' && this.config.clientEmail) {
        serviceTokenCache.delete(`${this.config.projectId}|${this.config.databaseId}|${this.config.clientEmail}`);
      }
      throw new FirestoreAdapterAuthError(
        401,
        'INVALID_TOKEN',
        'Cloud Firestore rejected the authentication token (HTTP 401).'
      );
    }

    if (res.status === 403) {
      throw new FirestoreAdapterAuthError(
        403,
        'FIRESTORE_PERMISSION_DENIED',
        'Caller lacks administrator permission in Cloud Firestore security rules for NEXUS operations.'
      );
    }

    return res;
  }

  private async getDoc(
    collectionName: string,
    docId: string,
    purpose: 'interactive' | 'service' = 'interactive'
  ): Promise<{ id: string; data: Record<string, unknown>; updateTime?: string } | null> {
    const res = await this.requestFirestore(
      `/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`,
      { method: 'GET' },
      purpose
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new FirestoreAdapterAuthError(
        502,
        'FIRESTORE_ERROR',
        `Firestore GET ${collectionName}/${docId} failed (${res.status}): ${txt.slice(0, 200)}`
      );
    }
    const doc = (await res.json()) as FirestoreDocument;
    return {
      id: docIdFromName(doc.name),
      data: decodeFirestoreFields(doc.fields),
      updateTime: doc.updateTime,
    };
  }

  private async listCollection(
    collectionName: string,
    opts?: { pageSize?: number; maskFields?: string[]; purpose?: 'interactive' | 'service' }
  ): Promise<{ id: string; data: Record<string, unknown>; updateTime?: string }[]> {
    const all: { id: string; data: Record<string, unknown>; updateTime?: string }[] = [];
    let pageToken: string | undefined;
    const purpose = opts?.purpose ?? 'interactive';

    do {
      const params = new URLSearchParams();
      params.set('pageSize', String(opts?.pageSize ?? 300));
      if (pageToken) params.set('pageToken', pageToken);
      if (opts?.maskFields && opts.maskFields.length > 0) {
        for (const f of opts.maskFields) params.append('mask.fieldPaths', f);
      }

      const res = await this.requestFirestore(
        `/${encodeURIComponent(collectionName)}?${params.toString()}`,
        { method: 'GET' },
        purpose
      );
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new FirestoreAdapterAuthError(
          502,
          'FIRESTORE_ERROR',
          `Firestore list ${collectionName} failed (${res.status}): ${txt.slice(0, 200)}`
        );
      }

      const body = (await res.json()) as { documents?: FirestoreDocument[]; nextPageToken?: string };
      const docs = Array.isArray(body.documents) ? body.documents : [];
      for (const d of docs) {
        all.push({
          id: docIdFromName(d.name),
          data: decodeFirestoreFields(d.fields),
          updateTime: d.updateTime,
        });
      }
      pageToken = body.nextPageToken;
    } while (pageToken);

    return all;
  }

  private async queryCollection(params: {
    collectionId: string;
    whereField?: string;
    whereValue?: string | number | boolean;
    orderByField?: string;
    direction?: 'ASCENDING' | 'DESCENDING';
    limit?: number;
    selectFields?: string[];
    purpose?: 'interactive' | 'service';
  }): Promise<{ id: string; data: Record<string, unknown>; updateTime?: string }[]> {
    const structuredQuery: Record<string, unknown> = {
      from: [{ collectionId: params.collectionId }],
    };

    if (params.whereField !== undefined && params.whereValue !== undefined) {
      structuredQuery.where = {
        fieldFilter: {
          field: { fieldPath: params.whereField },
          op: 'EQUAL',
          value: encodeFirestoreValue(params.whereValue),
        },
      };
    }

    if (params.orderByField) {
      structuredQuery.orderBy = [
        {
          field: { fieldPath: params.orderByField },
          direction: params.direction || 'DESCENDING',
        },
      ];
    }

    if (params.selectFields && params.selectFields.length > 0) {
      structuredQuery.select = {
        fields: params.selectFields.map((fieldPath) => ({ fieldPath })),
      };
    }

    if (params.limit) {
      structuredQuery.limit = params.limit;
    }

    const res = await this.requestFirestore(
      ':runQuery',
      {
        method: 'POST',
        body: JSON.stringify({ structuredQuery }),
      },
      params.purpose ?? 'interactive'
    );

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new FirestoreAdapterAuthError(
        502,
        'FIRESTORE_ERROR',
        `Firestore query on ${params.collectionId} failed (${res.status}): ${txt.slice(0, 200)}`
      );
    }

    const rows = (await res.json()) as { document?: FirestoreDocument }[];
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => Boolean(r?.document))
      .map((r) => ({
        id: docIdFromName(r.document!.name),
        data: decodeFirestoreFields(r.document!.fields),
        updateTime: r.document!.updateTime,
      }));
  }

  private buildUpsertWrite(
    collectionName: string,
    docId: string,
    data: Record<string, unknown>,
    precondition?: { exists?: boolean; updateTime?: string }
  ): FirestoreCommitWrite {
    const write: FirestoreCommitWrite = {
      update: {
        name: this.docName(collectionName, docId),
        fields: encodeFirestoreFields(data),
      },
      updateTransforms: [
        {
          fieldPath: 'serverUpdatedAt',
          setToServerValue: 'REQUEST_TIME',
        },
      ],
    };
    if (precondition) {
      write.currentDocument = precondition;
    }
    return write;
  }

  private buildDeleteWrite(collectionName: string, docId: string): FirestoreCommitWrite {
    return {
      delete: this.docName(collectionName, docId),
    };
  }

  private async commitWrites(
    writes: FirestoreCommitWrite[],
    opts?: { transaction?: string; purpose?: 'interactive' | 'service' }
  ): Promise<void> {
    if (writes.length === 0) return;
    const purpose = opts?.purpose ?? 'interactive';

    if (opts?.transaction) {
      const res = await this.requestFirestore(
        ':commit',
        {
          method: 'POST',
          body: JSON.stringify({ writes, transaction: opts.transaction }),
        },
        purpose
      );
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        const err = new FirestoreAdapterAuthError(
          res.status === 409 ? 401 : 502,
          res.status === 409 ? 'FIRESTORE_CONFLICT' : 'FIRESTORE_ERROR',
          `Firestore commit failed (${res.status}): ${txt.slice(0, 240)}`
        );
        throw Object.assign(err, { httpStatus: res.status, rawBody: txt });
      }
      return;
    }

    for (let i = 0; i < writes.length; i += FIRESTORE_COMMIT_BATCH_LIMIT) {
      const chunk = writes.slice(i, i + FIRESTORE_COMMIT_BATCH_LIMIT);
      const res = await this.requestFirestore(
        ':commit',
        {
          method: 'POST',
          body: JSON.stringify({ writes: chunk }),
        },
        purpose
      );
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        const err = new FirestoreAdapterAuthError(
          502,
          'FIRESTORE_ERROR',
          `Firestore batch commit failed (${res.status}): ${txt.slice(0, 240)}`
        );
        throw Object.assign(err, { httpStatus: res.status, rawBody: txt });
      }
    }
  }

  private buildSeedWrites(bundle: SeedBundle): FirestoreCommitWrite[] {
    const writes: FirestoreCommitWrite[] = [];
    for (const rb of bundle.runbooks) {
      writes.push(this.buildUpsertWrite('nexus_runbooks', rb.id, rb as unknown as Record<string, unknown>));
    }
    for (const inc of bundle.incidents) {
      writes.push(this.buildUpsertWrite('nexus_incidents', inc.id, inc as unknown as Record<string, unknown>));
    }
    for (const note of bundle.notes) {
      writes.push(this.buildUpsertWrite('nexus_incident_notes', note.id, note as unknown as Record<string, unknown>));
    }
    for (const log of bundle.logs) {
      writes.push(this.buildUpsertWrite('nexus_diagnostic_logs', log.id, log as unknown as Record<string, unknown>));
    }
    for (const inv of bundle.investigations) {
      writes.push(this.buildUpsertWrite('nexus_investigations', inv.id, inv as unknown as Record<string, unknown>));
    }
    for (const plan of bundle.recoveryPlans) {
      writes.push(this.buildUpsertWrite('nexus_recovery_plans', plan.id, plan as unknown as Record<string, unknown>));
    }
    for (const apr of bundle.approvals) {
      writes.push(this.buildUpsertWrite('nexus_approvals', apr.id, apr as unknown as Record<string, unknown>));
    }
    for (const exe of bundle.executions) {
      writes.push(
        this.buildUpsertWrite('nexus_executions', exe.id, {
          ...exe,
          simulated: true,
        } as unknown as Record<string, unknown>)
      );
    }
    for (const tri of bundle.triageResults) {
      writes.push(this.buildUpsertWrite('nexus_triage_results', tri.id, tri as unknown as Record<string, unknown>));
    }
    for (const tkt of bundle.tickets) {
      writes.push(this.buildUpsertWrite('nexus_tickets', tkt.id, tkt as unknown as Record<string, unknown>));
    }
    for (const aud of bundle.auditLogs) {
      writes.push(this.buildUpsertWrite('nexus_audit_logs', aud.id, aud as unknown as Record<string, unknown>));
    }
    for (const evt of bundle.systemEvents) {
      writes.push(this.buildUpsertWrite('nexus_system_events', evt.id, evt as unknown as Record<string, unknown>));
    }

    const stateDoc: StateDocument = {
      id: 'default',
      environmentMode: bundle.environmentMode || 'INCIDENT',
      integrationMode: bundle.integrationMode || 'SIMULATION',
      lastIntegrationTest: bundle.lastIntegrationTest ?? null,
      updatedAt: new Date().toISOString(),
    };
    writes.push(this.buildUpsertWrite('nexus_state', 'default', stateDoc as unknown as Record<string, unknown>));
    return writes;
  }

  public async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const existing = await this.listCollection('nexus_incidents', {
          pageSize: 1,
          maskFields: ['id'],
        });
        if (existing.length === 0) {
          const bundle = await createDemoSeedBundle();
          await this.commitWrites(this.buildSeedWrites(bundle));
        }
        this.initialized = true;
      })();
    }
    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  public async resetDemoData(actor: string): Promise<void> {
    const collectionsToClear = [
      'nexus_tickets',
      'nexus_triage_results',
      'nexus_executions',
      'nexus_approvals',
      'nexus_recovery_plans',
      'nexus_investigations',
      'nexus_diagnostic_logs',
      'nexus_incident_notes',
      'nexus_incidents',
    ];

    const docLists = await Promise.all(
      collectionsToClear.map((col) => this.listCollection(col, { pageSize: 300, maskFields: ['id'] }))
    );

    const deleteWrites: FirestoreCommitWrite[] = [];
    collectionsToClear.forEach((col, idx) => {
      for (const doc of docLists[idx]) {
        deleteWrites.push(this.buildDeleteWrite(col, doc.id));
      }
    });

    const bundle = await createDemoSeedBundle();
    const seedWrites = this.buildSeedWrites(bundle);
    const resetAudit: AuditLogRecord = {
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId: null,
      eventType: 'DEMO_DATA_RESET',
      actor,
      description: 'Full QBite – SVCE Smart Cafe & NEXUS benchmark demo dataset reset in Cloud Firestore.',
      metadata: { demoReset: true },
      createdAt: new Date().toISOString(),
    };

    await this.commitWrites([
      ...deleteWrites,
      ...seedWrites,
      this.buildUpsertWrite('nexus_audit_logs', resetAudit.id, resetAudit as unknown as Record<string, unknown>),
    ]);
    this.initialized = true;
  }

  private async collectIncidentCleanupWrites(incidentId: string): Promise<FirestoreCommitWrite[]> {
    const childCollections = [
      'nexus_tickets',
      'nexus_triage_results',
      'nexus_executions',
      'nexus_approvals',
      'nexus_recovery_plans',
      'nexus_investigations',
      'nexus_diagnostic_logs',
      'nexus_incident_notes',
    ];

    const matches = await Promise.all(
      childCollections.map((collectionId) =>
        this.queryCollection({
          collectionId,
          whereField: 'incidentId',
          whereValue: incidentId,
          selectFields: ['id'],
        })
      )
    );

    const writes: FirestoreCommitWrite[] = [];
    childCollections.forEach((col, idx) => {
      for (const doc of matches[idx]) {
        writes.push(this.buildDeleteWrite(col, doc.id));
      }
    });
    writes.push(this.buildDeleteWrite('nexus_incidents', incidentId));
    return writes;
  }

  public async resetScenario(
    incidentId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null }> {
    const baseline = await buildScenarioBaselineData(incidentId);
    if (!baseline) return { ok: false, incident: null };

    const [cleanupWrites, runbooks, existingState] = await Promise.all([
      this.collectIncidentCleanupWrites(incidentId),
      this.listRunbooks(),
      this.getStateDoc(),
    ]);

    const writes: FirestoreCommitWrite[] = [...cleanupWrites];
    writes.push(
      this.buildUpsertWrite(
        'nexus_incidents',
        baseline.incident.id,
        baseline.incident as unknown as Record<string, unknown>
      )
    );
    writes.push(
      this.buildUpsertWrite(
        'nexus_diagnostic_logs',
        baseline.log.id,
        baseline.log as unknown as Record<string, unknown>
      )
    );
    if (baseline.note) {
      writes.push(
        this.buildUpsertWrite(
          'nexus_incident_notes',
          baseline.note.id,
          baseline.note as unknown as Record<string, unknown>
        )
      );
    }
    if (baseline.investigation) {
      writes.push(
        this.buildUpsertWrite(
          'nexus_investigations',
          baseline.investigation.id,
          baseline.investigation as unknown as Record<string, unknown>
        )
      );
    }
    if (baseline.recoveryPlan) {
      writes.push(
        this.buildUpsertWrite(
          'nexus_recovery_plans',
          baseline.recoveryPlan.id,
          baseline.recoveryPlan as unknown as Record<string, unknown>
        )
      );
    }
    if (baseline.approval) {
      writes.push(
        this.buildUpsertWrite(
          'nexus_approvals',
          baseline.approval.id,
          baseline.approval as unknown as Record<string, unknown>
        )
      );
    }
    if (baseline.execution) {
      writes.push(
        this.buildUpsertWrite('nexus_executions', baseline.execution.id, {
          ...baseline.execution,
          simulated: true,
        } as unknown as Record<string, unknown>)
      );
    }

    let triage: AITriageResult | null = null;
    if (baseline.incident.status !== 'OPEN') {
      triage = deterministicTriage({
        incident: baseline.incident,
        logs: [baseline.log],
        runbooks,
        autoProcessed: true,
      });
      writes.push(
        this.buildUpsertWrite('nexus_triage_results', triage.id, triage as unknown as Record<string, unknown>)
      );
    }

    const matchedRb = triage?.recommendedRunbookId
      ? runbooks.find((r) => r.id === triage?.recommendedRunbookId) || null
      : null;

    const ticket = createTicketForIncident({
      incident: baseline.incident,
      actor,
      triage,
      runbook: matchedRb,
      plan: baseline.recoveryPlan || null,
      approval: baseline.approval || null,
      execution: baseline.execution || null,
      aiDiagnosis: baseline.investigation?.report?.primaryRootCause || triage?.detectedIssue || null,
    });
    writes.push(this.buildUpsertWrite('nexus_tickets', ticket.id, ticket as unknown as Record<string, unknown>));

    const updatedState: StateDocument = {
      ...existingState,
      environmentMode: 'INCIDENT',
      updatedAt: new Date().toISOString(),
    };
    writes.push(this.buildUpsertWrite('nexus_state', 'default', updatedState as unknown as Record<string, unknown>));

    const audit: AuditLogRecord = {
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId,
      eventType: 'SCENARIO_RESET',
      actor,
      description: `Scenario ${incidentId} reset to baseline synthetic state in Cloud Firestore; unrelated incidents and audit history preserved.`,
      metadata: { scenarioId: incidentId },
      createdAt: new Date().toISOString(),
    };
    writes.push(this.buildUpsertWrite('nexus_audit_logs', audit.id, audit as unknown as Record<string, unknown>));

    await this.commitWrites(writes);
    return { ok: true, incident: baseline.incident };
  }

  public async injectQBiteScenario(
    scenarioId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null }> {
    const baseline = await buildScenarioBaselineData(scenarioId, { forceOpenInjected: true });
    if (!baseline) return { ok: false, incident: null };

    const [cleanupWrites, existingState] = await Promise.all([
      this.collectIncidentCleanupWrites(scenarioId),
      this.getStateDoc(),
    ]);

    const ticket = createTicketForIncident({ incident: baseline.incident, actor });
    const updatedState: StateDocument = {
      ...existingState,
      environmentMode: 'INCIDENT',
      updatedAt: new Date().toISOString(),
    };
    const audit: AuditLogRecord = {
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId: scenarioId,
      eventType: 'QBITE_INCIDENT_INJECTED',
      actor,
      description: `Injected QBite incident ${scenarioId} (${baseline.incident.affectedService}) in Cloud Firestore.`,
      metadata: { scenarioId, service: baseline.incident.affectedService, simulated: true },
      createdAt: new Date().toISOString(),
    };

    await this.commitWrites([
      ...cleanupWrites,
      this.buildUpsertWrite(
        'nexus_incidents',
        baseline.incident.id,
        baseline.incident as unknown as Record<string, unknown>
      ),
      this.buildUpsertWrite(
        'nexus_diagnostic_logs',
        baseline.log.id,
        baseline.log as unknown as Record<string, unknown>
      ),
      this.buildUpsertWrite('nexus_tickets', ticket.id, ticket as unknown as Record<string, unknown>),
      this.buildUpsertWrite('nexus_state', 'default', updatedState as unknown as Record<string, unknown>),
      this.buildUpsertWrite('nexus_audit_logs', audit.id, audit as unknown as Record<string, unknown>),
    ]);

    return { ok: true, incident: baseline.incident };
  }

  public async resetQBiteScenario(
    scenarioId: string,
    actor: string
  ): Promise<{ ok: boolean; incident: Incident | null }> {
    const sc = QBITE_SCENARIOS.find((s) => s.incidentId === scenarioId);
    if (!sc) return { ok: false, incident: null };

    const res = await this.resetScenario(scenarioId, actor);
    if (!res.ok || !res.incident) return res;

    const now = new Date().toISOString();
    const cleared = await this.updateIncident(scenarioId, {
      status: 'RESOLVED',
      acknowledgedAt: res.incident.acknowledgedAt || now,
      resolvedAt: now,
    });
    return { ok: true, incident: cleared };
  }

  public async resetAllQBiteScenarios(actor: string): Promise<void> {
    for (const sc of QBITE_SCENARIOS) {
      await this.resetQBiteScenario(sc.incidentId, actor);
    }
  }

  public async checkConnectivity(): Promise<{ ok: boolean; detail: string }> {
    try {
      await this.getDoc('nexus_state', 'default');
      return {
        ok: true,
        detail: `Connected to Cloud Firestore database (${this.config.projectId} / ${this.config.databaseId}).`,
      };
    } catch (err) {
      return {
        ok: false,
        detail: err instanceof Error ? err.message : 'Cloud Firestore connectivity check failed.',
      };
    }
  }

  private async getStateDoc(): Promise<StateDocument> {
    try {
      const doc = await this.getDoc('nexus_state', 'default');
      if (doc) {
        const envMode = String(doc.data.environmentMode || 'INCIDENT').toUpperCase();
        const intMode = String(doc.data.integrationMode || 'SIMULATION').toUpperCase();
        return {
          id: 'default',
          environmentMode:
            envMode === 'NORMAL' || envMode === 'RECOVERED' ? envMode : 'INCIDENT',
          integrationMode: intMode === 'REAL_QBITE' ? 'REAL_QBITE' : 'SIMULATION',
          lastIntegrationTest:
            doc.data.lastIntegrationTest && typeof doc.data.lastIntegrationTest === 'object'
              ? (doc.data.lastIntegrationTest as IntegrationStatusReport['lastTestResult'])
              : null,
          updatedAt: String(doc.data.updatedAt || new Date().toISOString()),
        };
      }
    } catch {
      // Fallback to clean defaults if state doc does not yet exist
    }
    return {
      id: 'default',
      environmentMode: 'INCIDENT',
      integrationMode: 'SIMULATION',
      lastIntegrationTest: null,
      updatedAt: new Date().toISOString(),
    };
  }

  private async saveStateDoc(patch: Partial<StateDocument>): Promise<StateDocument> {
    const current = await this.getStateDoc();
    const next: StateDocument = {
      ...current,
      ...patch,
      id: 'default',
      updatedAt: new Date().toISOString(),
    };
    await this.commitWrites([
      this.buildUpsertWrite('nexus_state', 'default', next as unknown as Record<string, unknown>),
    ]);
    return next;
  }

  public async getEnvironmentMode(): Promise<SimulationEnvironmentMode> {
    const st = await this.getStateDoc();
    return st.environmentMode;
  }

  public async setEnvironmentMode(mode: SimulationEnvironmentMode): Promise<SimulationEnvironmentMode> {
    const saved = await this.saveStateDoc({ environmentMode: mode });
    return saved.environmentMode;
  }

  public async getIntegrationMode(): Promise<QBiteIntegrationMode> {
    const st = await this.getStateDoc();
    return st.integrationMode;
  }

  public async setIntegrationMode(mode: QBiteIntegrationMode): Promise<QBiteIntegrationMode> {
    const saved = await this.saveStateDoc({ integrationMode: mode });
    return saved.integrationMode;
  }

  public async getLastIntegrationTest(): Promise<IntegrationStatusReport['lastTestResult']> {
    const st = await this.getStateDoc();
    return st.lastIntegrationTest;
  }

  public async setLastIntegrationTest(result: IntegrationStatusReport['lastTestResult']): Promise<void> {
    await this.saveStateDoc({ lastIntegrationTest: result });
  }

  private mapIncident(data: Record<string, unknown>): Incident {
    return {
      id: String(data.id),
      title: String(data.title),
      description: String(data.description),
      category: data.category as Incident['category'],
      severity: data.severity as Incident['severity'],
      status: data.status as Incident['status'],
      affectedApplication: String(data.affectedApplication),
      affectedService: String(data.affectedService),
      environment: String(data.environment),
      source: String(data.source),
      reporter: String(data.reporter),
      isDemo: Boolean(data.isDemo),
      syntheticTelemetry:
        data.syntheticTelemetry && typeof data.syntheticTelemetry === 'object'
          ? (data.syntheticTelemetry as Incident['syntheticTelemetry'])
          : null,
      acknowledgedAt: typeof data.acknowledgedAt === 'string' ? data.acknowledgedAt : null,
      resolvedAt: typeof data.resolvedAt === 'string' ? data.resolvedAt : null,
      createdAt: String(data.createdAt),
      updatedAt: String(data.updatedAt),
    };
  }

  public async listIncidents(): Promise<Incident[]> {
    await this.ensureInitialized();
    const docs = await this.listCollection('nexus_incidents');
    return docs
      .map((d) => this.mapIncident(d.data))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async getIncident(id: string): Promise<Incident | null> {
    await this.ensureInitialized();
    const doc = await this.getDoc('nexus_incidents', id);
    return doc ? this.mapIncident(doc.data) : null;
  }

  public async getIncidentBundle(id: string): Promise<IncidentDetailBundle | null> {
    const incident = await this.getIncident(id);
    if (!incident) return null;

    const [notesDocs, logs, investigations, recoveryPlans, approvals, executions, auditLogs, ticket, triageList] =
      await Promise.all([
        this.queryCollection({
          collectionId: 'nexus_incident_notes',
          whereField: 'incidentId',
          whereValue: id,
        }),
        this.listLogs(id),
        this.listInvestigations(id),
        this.listRecoveryPlans(id),
        this.listApprovals(id),
        this.listExecutions(id),
        this.listAuditLogs(id),
        this.getTicketByIncident(id),
        this.listTriageResults(id),
      ]);

    const notes: IncidentNote[] = notesDocs
      .map((d) => ({
        id: String(d.data.id),
        incidentId: String(d.data.incidentId),
        author: String(d.data.author),
        content: String(d.data.content),
        createdAt: String(d.data.createdAt),
      }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    return {
      incident,
      notes,
      logs,
      investigations,
      recoveryPlans,
      approvals,
      executions,
      auditLogs,
      ticket,
      latestTriage: triageList[0] || null,
    };
  }

  public async nextIncidentId(): Promise<string> {
    const docs = await this.listCollection('nexus_incidents', { maskFields: ['id'] });
    const maxNum = docs.reduce((max, d) => {
      const m = String(d.data.id || d.id).match(/^INC-(\d+)$/);
      return Math.max(max, m ? parseInt(m[1], 10) : 1000);
    }, 1000);
    return `INC-${maxNum + 1}`;
  }

  public async createIncident(incident: Incident): Promise<void> {
    const payload: Incident = {
      ...incident,
      syntheticTelemetry: incident.syntheticTelemetry ?? null,
      acknowledgedAt: incident.acknowledgedAt ?? null,
      resolvedAt: incident.resolvedAt ?? null,
    };
    await this.commitWrites([
      this.buildUpsertWrite('nexus_incidents', payload.id, payload as unknown as Record<string, unknown>),
    ]);
  }

  public async updateIncident(id: string, patch: Partial<Incident>): Promise<Incident | null> {
    const current = await this.getIncident(id);
    if (!current) return null;
    const updated: Incident = {
      ...current,
      ...patch,
      syntheticTelemetry:
        patch.syntheticTelemetry !== undefined
          ? patch.syntheticTelemetry
          : current.syntheticTelemetry ?? null,
      acknowledgedAt:
        patch.acknowledgedAt !== undefined ? patch.acknowledgedAt : current.acknowledgedAt ?? null,
      resolvedAt: patch.resolvedAt !== undefined ? patch.resolvedAt : current.resolvedAt ?? null,
      updatedAt: new Date().toISOString(),
    };
    await this.commitWrites([
      this.buildUpsertWrite('nexus_incidents', id, updated as unknown as Record<string, unknown>),
    ]);
    return updated;
  }

  public async addNote(note: IncidentNote): Promise<void> {
    await this.commitWrites([
      this.buildUpsertWrite('nexus_incident_notes', note.id, note as unknown as Record<string, unknown>),
    ]);
  }

  private mapLog(data: Record<string, unknown>): DiagnosticLogRecord {
    return {
      id: String(data.id),
      incidentId: String(data.incidentId),
      sourceName: String(data.sourceName),
      rawContent: String(data.rawContent),
      parsedEntries: Array.isArray(data.parsedEntries)
        ? (data.parsedEntries as DiagnosticLogRecord['parsedEntries'])
        : [],
      analysisSummary: (data.analysisSummary || {}) as DiagnosticLogRecord['analysisSummary'],
      entryCount: Number(data.entryCount || 0),
      errorCount: Number(data.errorCount || 0),
      warningCount: Number(data.warningCount || 0),
      submittedBy: String(data.submittedBy),
      createdAt: String(data.createdAt),
    };
  }

  public async listLogs(incidentId?: string): Promise<DiagnosticLogRecord[]> {
    await this.ensureInitialized();
    const docs = incidentId
      ? await this.queryCollection({
          collectionId: 'nexus_diagnostic_logs',
          whereField: 'incidentId',
          whereValue: incidentId,
        })
      : await this.listCollection('nexus_diagnostic_logs');
    return docs
      .map((d) => this.mapLog(d.data))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addLog(log: DiagnosticLogRecord): Promise<void> {
    await this.commitWrites([
      this.buildUpsertWrite('nexus_diagnostic_logs', log.id, log as unknown as Record<string, unknown>),
    ]);
  }

  private mapInvestigation(data: Record<string, unknown>): InvestigationRecord {
    return ensureCompleteInvestigationRecord({
      id: String(data.id),
      incidentId: String(data.incidentId),
      provider: data.provider as InvestigationRecord['provider'],
      engineName: String(data.engineName || 'NEXUS AI'),
      modelName: String(data.modelName),
      status: data.status as InvestigationRecord['status'],
      apiStatus: (data.apiStatus as InvestigationRecord['apiStatus']) || 'SUCCESS',
      apiStatusDetail: String(data.apiStatusDetail || ''),
      fallbackUsed: Boolean(data.fallbackUsed),
      logsAnalyzedCount: Number(data.logsAnalyzedCount || 0),
      logBundlesCount: Number(data.logBundlesCount || 0),
      evidenceCompleteness:
        (data.evidenceCompleteness as InvestigationRecord['evidenceCompleteness']) || 'PARTIAL',
      stages: Array.isArray(data.stages) ? (data.stages as InvestigationRecord['stages']) : [],
      report: (data.report || {}) as InvestigationRecord['report'],
      createdAt: String(data.createdAt),
    });
  }

  public async listInvestigations(incidentId?: string): Promise<InvestigationRecord[]> {
    await this.ensureInitialized();
    const docs = incidentId
      ? await this.queryCollection({
          collectionId: 'nexus_investigations',
          whereField: 'incidentId',
          whereValue: incidentId,
        })
      : await this.listCollection('nexus_investigations');
    return docs
      .map((d) => this.mapInvestigation(d.data))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addInvestigation(investigation: InvestigationRecord): Promise<void> {
    const complete = ensureCompleteInvestigationRecord(investigation);
    await this.commitWrites([
      this.buildUpsertWrite(
        'nexus_investigations',
        complete.id,
        complete as unknown as Record<string, unknown>
      ),
    ]);
  }

  private mapPlan(data: Record<string, unknown>): RecoveryPlan {
    return {
      id: String(data.id),
      incidentId: String(data.incidentId),
      investigationId: typeof data.investigationId === 'string' ? data.investigationId : null,
      actionType: data.actionType as RecoveryPlan['actionType'],
      actionName: String(data.actionName),
      actionDescription: String(data.actionDescription),
      expectedResult: String(data.expectedResult),
      rationale: String(data.rationale),
      riskLevel: data.riskLevel as RecoveryPlan['riskLevel'],
      requiredPermissions: String(data.requiredPermissions),
      preChecks: Array.isArray(data.preChecks) ? data.preChecks.map(String) : [],
      postChecks: Array.isArray(data.postChecks) ? data.postChecks.map(String) : [],
      steps: Array.isArray(data.steps) ? (data.steps as RecoveryPlan['steps']) : [],
      rollbackRecommendation: String(data.rollbackRecommendation),
      approvalRequired: data.approvalRequired !== false,
      planHash: String(data.planHash),
      status: data.status as RecoveryPlan['status'],
      createdAt: String(data.createdAt),
      updatedAt: String(data.updatedAt),
    };
  }

  public async listRecoveryPlans(incidentId?: string): Promise<RecoveryPlan[]> {
    await this.ensureInitialized();
    const docs = incidentId
      ? await this.queryCollection({
          collectionId: 'nexus_recovery_plans',
          whereField: 'incidentId',
          whereValue: incidentId,
        })
      : await this.listCollection('nexus_recovery_plans');
    return docs
      .map((d) => this.mapPlan(d.data))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async getRecoveryPlan(planId: string): Promise<RecoveryPlan | null> {
    const doc = await this.getDoc('nexus_recovery_plans', planId);
    return doc ? this.mapPlan(doc.data) : null;
  }

  public async addRecoveryPlan(plan: RecoveryPlan): Promise<void> {
    const normalized: RecoveryPlan = {
      ...plan,
      investigationId: plan.investigationId ?? null,
    };
    await this.commitWrites([
      this.buildUpsertWrite(
        'nexus_recovery_plans',
        normalized.id,
        normalized as unknown as Record<string, unknown>
      ),
    ]);
  }

  public async updateRecoveryPlan(planId: string, patch: Partial<RecoveryPlan>): Promise<void> {
    const current = await this.getRecoveryPlan(planId);
    if (!current) return;
    const updated: RecoveryPlan = {
      ...current,
      ...patch,
      investigationId:
        patch.investigationId !== undefined ? patch.investigationId : current.investigationId ?? null,
      updatedAt: new Date().toISOString(),
    };
    await this.commitWrites([
      this.buildUpsertWrite('nexus_recovery_plans', planId, updated as unknown as Record<string, unknown>),
    ]);
  }

  private mapApproval(data: Record<string, unknown>): ApprovalRecord {
    return {
      id: String(data.id),
      incidentId: String(data.incidentId),
      recoveryPlanId: String(data.recoveryPlanId),
      requestedAction: String(data.requestedAction),
      riskLevel: data.riskLevel as ApprovalRecord['riskLevel'],
      planHashAtRequest: String(data.planHashAtRequest),
      status: data.status as ApprovalRecord['status'],
      requestedBy: String(data.requestedBy),
      requestedAt: String(data.requestedAt),
      expiresAt: String(data.expiresAt),
      decidedBy: typeof data.decidedBy === 'string' ? data.decidedBy : null,
      decisionNote: typeof data.decisionNote === 'string' ? data.decisionNote : null,
      decidedAt: typeof data.decidedAt === 'string' ? data.decidedAt : null,
    };
  }

  public async listApprovals(incidentId?: string): Promise<ApprovalRecord[]> {
    await this.ensureInitialized();
    const docs = incidentId
      ? await this.queryCollection({
          collectionId: 'nexus_approvals',
          whereField: 'incidentId',
          whereValue: incidentId,
        })
      : await this.listCollection('nexus_approvals');
    return docs
      .map((d) => this.mapApproval(d.data))
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  }

  public async getApproval(approvalId: string): Promise<ApprovalRecord | null> {
    const doc = await this.getDoc('nexus_approvals', approvalId);
    return doc ? this.mapApproval(doc.data) : null;
  }

  public async addApproval(approval: ApprovalRecord): Promise<void> {
    const normalized: ApprovalRecord = {
      ...approval,
      decidedBy: approval.decidedBy ?? null,
      decisionNote: approval.decisionNote ?? null,
      decidedAt: approval.decidedAt ?? null,
    };
    await this.commitWrites([
      this.buildUpsertWrite('nexus_approvals', normalized.id, normalized as unknown as Record<string, unknown>),
    ]);
  }

  public async updateApproval(approvalId: string, patch: Partial<ApprovalRecord>): Promise<void> {
    const current = await this.getApproval(approvalId);
    if (!current) return;
    const updated: ApprovalRecord = {
      ...current,
      ...patch,
      decidedBy: patch.decidedBy !== undefined ? patch.decidedBy : current.decidedBy ?? null,
      decisionNote: patch.decisionNote !== undefined ? patch.decisionNote : current.decisionNote ?? null,
      decidedAt: patch.decidedAt !== undefined ? patch.decidedAt : current.decidedAt ?? null,
    };
    await this.commitWrites([
      this.buildUpsertWrite('nexus_approvals', approvalId, updated as unknown as Record<string, unknown>),
    ]);
  }

  private mapExecution(data: Record<string, unknown>): ExecutionRecord {
    return {
      id: String(data.id),
      incidentId: String(data.incidentId),
      recoveryPlanId: String(data.recoveryPlanId),
      approvalId: String(data.approvalId),
      actionType: data.actionType as ExecutionRecord['actionType'],
      runbookId: typeof data.runbookId === 'string' ? data.runbookId : null,
      simulated: true,
      status: data.status as ExecutionRecord['status'],
      cancelled: Boolean(data.cancelled),
      rolledBack: Boolean(data.rolledBack),
      startedAt: String(data.startedAt),
      completedAt: String(data.completedAt),
      stepResults: Array.isArray(data.stepResults)
        ? (data.stepResults as ExecutionRecord['stepResults'])
        : [],
      executionLogs: Array.isArray(data.executionLogs)
        ? (data.executionLogs as ExecutionRecord['executionLogs'])
        : [],
      verification: (data.verification || {}) as ExecutionRecord['verification'],
    };
  }

  public async listExecutions(incidentId?: string): Promise<ExecutionRecord[]> {
    await this.ensureInitialized();
    const docs = incidentId
      ? await this.queryCollection({
          collectionId: 'nexus_executions',
          whereField: 'incidentId',
          whereValue: incidentId,
        })
      : await this.listCollection('nexus_executions');
    return docs
      .map((d) => this.mapExecution(d.data))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public async getExecution(executionId: string): Promise<ExecutionRecord | null> {
    await this.ensureInitialized();
    const doc = await this.getDoc('nexus_executions', executionId);
    return doc ? this.mapExecution(doc.data) : null;
  }

  public async addExecution(execution: ExecutionRecord): Promise<void> {
    const normalized: ExecutionRecord = {
      ...execution,
      runbookId: execution.runbookId ?? null,
      simulated: true,
      cancelled: Boolean(execution.cancelled),
      rolledBack: Boolean(execution.rolledBack),
      stepResults: Array.isArray(execution.stepResults) ? execution.stepResults : [],
    };
    await this.commitWrites([
      this.buildUpsertWrite(
        'nexus_executions',
        normalized.id,
        normalized as unknown as Record<string, unknown>
      ),
    ]);
  }

  public async updateExecution(executionId: string, patch: Partial<ExecutionRecord>): Promise<void> {
    const current = await this.getExecution(executionId);
    if (!current) return;
    const updated: ExecutionRecord = {
      ...current,
      ...patch,
      runbookId: patch.runbookId !== undefined ? patch.runbookId : current.runbookId ?? null,
      simulated: true,
      stepResults: Array.isArray(patch.stepResults)
        ? patch.stepResults
        : current.stepResults || [],
    };
    await this.commitWrites([
      this.buildUpsertWrite('nexus_executions', executionId, updated as unknown as Record<string, unknown>),
    ]);
  }

  private mapRunbook(data: Record<string, unknown>): RunbookRecord {
    return {
      id: String(data.id),
      name: String(data.name),
      description: String(data.description),
      category: data.category as RunbookRecord['category'],
      targetServices: Array.isArray(data.targetServices) ? data.targetServices.map(String) : [],
      triggerConditions: Array.isArray(data.triggerConditions) ? data.triggerConditions.map(String) : [],
      preconditions: Array.isArray(data.preconditions) ? data.preconditions.map(String) : [],
      diagnosticSteps: Array.isArray(data.diagnosticSteps) ? data.diagnosticSteps.map(String) : [],
      recoveryActions: Array.isArray(data.recoveryActions)
        ? (data.recoveryActions as RunbookRecord['recoveryActions'])
        : [],
      actionType: data.actionType as RunbookRecord['actionType'],
      riskLevel: data.riskLevel as RunbookRecord['riskLevel'],
      approvalPolicy: data.approvalPolicy as RunbookRecord['approvalPolicy'],
      expectedResults: String(data.expectedResults),
      verificationCriteria: Array.isArray(data.verificationCriteria)
        ? data.verificationCriteria.map(String)
        : [],
      rollbackInstructions: String(data.rollbackInstructions),
      isCustom: Boolean(data.isCustom),
      updatedAt: String(data.updatedAt),
    };
  }

  public async listRunbooks(): Promise<RunbookRecord[]> {
    const docs = await this.listCollection('nexus_runbooks');
    if (docs.length === 0) {
      return PREDEFINED_RUNBOOKS.map((r) => ({ ...r }));
    }
    return docs.map((d) => this.mapRunbook(d.data)).sort((a, b) => a.id.localeCompare(b.id));
  }

  public async getRunbook(id: string): Promise<RunbookRecord | null> {
    const doc = await this.getDoc('nexus_runbooks', id);
    return doc ? this.mapRunbook(doc.data) : null;
  }

  public async saveRunbook(runbook: RunbookRecord): Promise<void> {
    await this.commitWrites([
      this.buildUpsertWrite('nexus_runbooks', runbook.id, runbook as unknown as Record<string, unknown>),
    ]);
  }

  private mapTriage(data: Record<string, unknown>): AITriageResult {
    return {
      id: String(data.id),
      incidentId: String(data.incidentId),
      detectedIssue: String(data.detectedIssue),
      category: data.category as AITriageResult['category'],
      severity: data.severity as AITriageResult['severity'],
      priority: data.priority as AITriageResult['priority'],
      affectedService: String(data.affectedService),
      businessImpact: String(data.businessImpact),
      confidenceScore: Number(data.confidenceScore || 0),
      evidenceSummary: String(data.evidenceSummary),
      recommendedNextAction: String(data.recommendedNextAction),
      recommendedRunbookId:
        typeof data.recommendedRunbookId === 'string' ? data.recommendedRunbookId : null,
      provider: data.provider as AITriageResult['provider'],
      autoProcessed: Boolean(data.autoProcessed),
      createdAt: String(data.createdAt),
    };
  }

  public async listTriageResults(incidentId?: string): Promise<AITriageResult[]> {
    const docs = incidentId
      ? await this.queryCollection({
          collectionId: 'nexus_triage_results',
          whereField: 'incidentId',
          whereValue: incidentId,
        })
      : await this.listCollection('nexus_triage_results');
    return docs
      .map((d) => this.mapTriage(d.data))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addTriageResult(triage: AITriageResult): Promise<void> {
    const normalized: AITriageResult = {
      ...triage,
      confidenceScore: Math.max(0, Math.min(100, Math.round(Number(triage.confidenceScore || 0)))),
      recommendedRunbookId: triage.recommendedRunbookId ?? null,
    };
    await this.commitWrites([
      this.buildUpsertWrite(
        'nexus_triage_results',
        normalized.id,
        normalized as unknown as Record<string, unknown>
      ),
    ]);
  }

  private mapTicket(data: Record<string, unknown>): ITTicket {
    return {
      id: String(data.id),
      incidentId: String(data.incidentId),
      title: String(data.title),
      description: String(data.description),
      category: data.category as ITTicket['category'],
      severity: data.severity as ITTicket['severity'],
      priority: data.priority as ITTicket['priority'],
      status: data.status as ITTicket['status'],
      assignedTeam: String(data.assignedTeam),
      assignedOperator: String(data.assignedOperator),
      affectedService: String(data.affectedService),
      aiDiagnosis: typeof data.aiDiagnosis === 'string' ? data.aiDiagnosis : null,
      selectedRunbookId: typeof data.selectedRunbookId === 'string' ? data.selectedRunbookId : null,
      selectedRunbookName:
        typeof data.selectedRunbookName === 'string' ? data.selectedRunbookName : null,
      approvalStatus: data.approvalStatus as ITTicket['approvalStatus'],
      executionStatus: data.executionStatus as ITTicket['executionStatus'],
      verificationResult:
        typeof data.verificationResult === 'string'
          ? (data.verificationResult as ITTicket['verificationResult'])
          : null,
      resolutionNotes: typeof data.resolutionNotes === 'string' ? data.resolutionNotes : null,
      activityHistory: Array.isArray(data.activityHistory)
        ? (data.activityHistory as ITTicket['activityHistory'])
        : [],
      createdAt: String(data.createdAt),
      updatedAt: String(data.updatedAt),
    };
  }

  public async listTickets(): Promise<ITTicket[]> {
    await this.ensureInitialized();
    const docs = await this.listCollection('nexus_tickets');
    return docs
      .map((d) => this.mapTicket(d.data))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async getTicket(ticketId: string): Promise<ITTicket | null> {
    const doc = await this.getDoc('nexus_tickets', ticketId);
    return doc ? this.mapTicket(doc.data) : null;
  }

  public async getTicketByIncident(incidentId: string): Promise<ITTicket | null> {
    const docs = await this.queryCollection({
      collectionId: 'nexus_tickets',
      whereField: 'incidentId',
      whereValue: incidentId,
      limit: 1,
    });
    return docs[0] ? this.mapTicket(docs[0].data) : null;
  }

  public async upsertTicket(ticket: ITTicket): Promise<void> {
    const normalized: ITTicket = {
      ...ticket,
      aiDiagnosis: ticket.aiDiagnosis ?? null,
      selectedRunbookId: ticket.selectedRunbookId ?? null,
      selectedRunbookName: ticket.selectedRunbookName ?? null,
      verificationResult: ticket.verificationResult ?? null,
      resolutionNotes: ticket.resolutionNotes ?? null,
    };
    await this.commitWrites([
      this.buildUpsertWrite('nexus_tickets', normalized.id, normalized as unknown as Record<string, unknown>),
    ]);
  }

  private mapAuditLog(data: Record<string, unknown>): AuditLogRecord {
    return {
      id: String(data.id),
      incidentId: typeof data.incidentId === 'string' ? data.incidentId : null,
      eventType: data.eventType as AuditLogRecord['eventType'],
      actor: String(data.actor),
      description: String(data.description),
      metadata:
        data.metadata && typeof data.metadata === 'object'
          ? (data.metadata as Record<string, unknown>)
          : {},
      createdAt: String(data.createdAt),
    };
  }

  public async listAuditLogs(incidentId?: string): Promise<AuditLogRecord[]> {
    await this.ensureInitialized();
    const docs = incidentId
      ? await this.queryCollection({
          collectionId: 'nexus_audit_logs',
          whereField: 'incidentId',
          whereValue: incidentId,
        })
      : await this.listCollection('nexus_audit_logs');
    return docs
      .map((d) => this.mapAuditLog(d.data))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addAuditLog(audit: AuditLogRecord): Promise<void> {
    const normalized: AuditLogRecord = {
      ...audit,
      incidentId: audit.incidentId ?? null,
      metadata: audit.metadata || {},
    };
    const purpose = this.options.preferServiceAccountOnly ? 'service' : 'interactive';
    await this.commitWrites(
      [
        this.buildUpsertWrite(
          'nexus_audit_logs',
          normalized.id,
          normalized as unknown as Record<string, unknown>
        ),
      ],
      { purpose }
    );
  }

  public async listSystemEvents(limit = 25): Promise<SystemEventRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    const docs = await this.queryCollection({
      collectionId: 'nexus_system_events',
      orderByField: 'createdAt',
      direction: 'DESCENDING',
      limit: safeLimit,
    });
    return docs.map((d) => ({
      id: String(d.data.id),
      component: String(d.data.component),
      severity: d.data.severity as SystemEventRecord['severity'],
      message: String(d.data.message),
      details:
        d.data.details && typeof d.data.details === 'object'
          ? (d.data.details as Record<string, unknown>)
          : {},
      createdAt: String(d.data.createdAt),
    }));
  }

  public async addSystemEvent(event: SystemEventRecord): Promise<void> {
    const normalized: SystemEventRecord = {
      ...event,
      details: event.details || {},
    };
    const purpose = this.options.preferServiceAccountOnly ? 'service' : 'interactive';
    await this.commitWrites(
      [
        this.buildUpsertWrite(
          'nexus_system_events',
          normalized.id,
          normalized as unknown as Record<string, unknown>
        ),
      ],
      { purpose }
    );
  }

  private mapQBiteEvent(data: Record<string, unknown>): QBiteOperationalEventRecord {
    return {
      ingestId: String(data.ingestId),
      eventId: String(data.eventId),
      sourceId: String(data.sourceId),
      authMethod: data.authMethod as QBiteOperationalEventRecord['authMethod'],
      eventType: data.eventType as QBiteOperationalEventRecord['eventType'],
      service: data.service as QBiteOperationalEventRecord['service'],
      severity: data.severity as QBiteOperationalEventRecord['severity'],
      occurredAt: String(data.occurredAt),
      receivedAt: String(data.receivedAt),
      summary: String(data.summary),
      metrics:
        data.metrics && typeof data.metrics === 'object'
          ? (data.metrics as QBiteOperationalEventRecord['metrics'])
          : {},
      simulated: false,
    };
  }

  public async recordQBiteEvent(event: QBiteOperationalEventRecord): Promise<{
    accepted: boolean;
    duplicate: boolean;
    event: QBiteOperationalEventRecord;
  }> {
    const docKey = await sha256Hex(`${event.sourceId}|${event.eventId}`);
    const purpose = this.options.preferServiceAccountOnly ? 'service' : 'interactive';

    const docPayload = {
      docKey,
      ingestId: event.ingestId,
      eventId: event.eventId,
      sourceId: event.sourceId,
      authMethod: event.authMethod,
      eventType: event.eventType,
      service: event.service,
      severity: event.severity,
      occurredAt: event.occurredAt,
      receivedAt: event.receivedAt,
      summary: event.summary,
      metrics: event.metrics || {},
      simulated: false,
    };

    try {
      await this.commitWrites(
        [this.buildUpsertWrite('nexus_qbite_events', docKey, docPayload, { exists: false })],
        { purpose }
      );
      return {
        accepted: true,
        duplicate: false,
        event: { ...event, simulated: false },
      };
    } catch (err) {
      const details = err as { httpStatus?: number; rawBody?: string };
      const msg = `${err instanceof Error ? err.message : ''} ${details.rawBody || ''}`.toUpperCase();
      const isAlreadyExists =
        details.httpStatus === 409 ||
        msg.includes('ALREADY_EXISTS') ||
        msg.includes('FAILED_PRECONDITION') ||
        msg.includes('ALREADY EXISTS');

      if (!isAlreadyExists) {
        throw err;
      }

      const existing = await this.getDoc('nexus_qbite_events', docKey, purpose);
      return {
        accepted: false,
        duplicate: true,
        event: existing ? this.mapQBiteEvent(existing.data) : { ...event, simulated: false },
      };
    }
  }

  public async listQBiteEvents(limit = 50): Promise<QBiteOperationalEventRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    const docs = await this.queryCollection({
      collectionId: 'nexus_qbite_events',
      orderByField: 'receivedAt',
      direction: 'DESCENDING',
      limit: safeLimit,
    });
    return docs.map((d) => this.mapQBiteEvent(d.data));
  }

  public async checkAndConsumeRateLimit(params: {
    key: string;
    limit: number;
    windowSeconds: number;
    nowMs?: number;
  }): Promise<{
    allowed: boolean;
    limit: number;
    remaining: number;
    resetAtEpochSec: number;
    retryAfterSeconds: number;
  }> {
    const nowMs = params.nowMs ?? Date.now();
    const safeLimit = Math.max(1, Math.round(params.limit));
    const windowMs = Math.max(1, Math.round(params.windowSeconds)) * 1000;
    const nowIso = new Date(nowMs).toISOString();
    const rateKeyHash = await sha256Hex(params.key);
    const purpose = this.options.preferServiceAccountOnly ? 'service' : 'interactive';

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const txRes = await this.requestFirestore(
        ':beginTransaction',
        {
          method: 'POST',
          body: JSON.stringify({ options: { readWrite: {} } }),
        },
        purpose
      );
      if (!txRes.ok) {
        throw new FirestoreAdapterAuthError(
          502,
          'FIRESTORE_ERROR',
          `Failed to begin Firestore rate-limit transaction (${txRes.status}).`
        );
      }
      const { transaction } = (await txRes.json()) as { transaction?: string };
      if (!transaction) {
        throw new FirestoreAdapterAuthError(
          502,
          'FIRESTORE_ERROR',
          'Firestore beginTransaction did not return a transaction token.'
        );
      }

      const existingRes = await this.requestFirestore(
        `/nexus_rate_limits/${encodeURIComponent(rateKeyHash)}?transaction=${encodeURIComponent(transaction)}`,
        { method: 'GET' },
        purpose
      );

      let windowStartMs = nowMs;
      let nextCount = 1;
      let existingUpdateTime: string | undefined;

      if (existingRes.status === 200) {
        const doc = (await existingRes.json()) as FirestoreDocument;
        const fields = decodeFirestoreFields(doc.fields);
        existingUpdateTime = doc.updateTime;
        const prevStart = Number(fields.windowStartMs ?? 0);
        const prevCount = Number(fields.requestCount ?? 0);
        if (nowMs - prevStart < windowMs && prevStart > 0) {
          windowStartMs = prevStart;
          nextCount = prevCount + 1;
        }
      } else if (existingRes.status !== 404) {
        throw new FirestoreAdapterAuthError(
          502,
          'FIRESTORE_ERROR',
          `Failed to read Firestore rate limit bucket (${existingRes.status}).`
        );
      }

      const nextDoc = {
        rateKeyHash,
        rateKey: params.key.slice(0, 200),
        windowStartMs,
        requestCount: nextCount,
        updatedAt: nowIso,
      };

      const precondition = existingUpdateTime ? { updateTime: existingUpdateTime } : { exists: false };

      try {
        await this.commitWrites(
          [this.buildUpsertWrite('nexus_rate_limits', rateKeyHash, nextDoc, precondition)],
          { transaction, purpose }
        );

        const resetMs = windowStartMs + windowMs;
        const resetAtEpochSec = Math.ceil(resetMs / 1000);
        const retryAfterSeconds = Math.max(1, Math.ceil((resetMs - nowMs) / 1000));
        const remaining = Math.max(0, safeLimit - nextCount);
        return {
          allowed: nextCount <= safeLimit,
          limit: safeLimit,
          remaining,
          resetAtEpochSec,
          retryAfterSeconds,
        };
      } catch (err) {
        const details = err as { httpStatus?: number };
        if (details.httpStatus === 409 && attempt < maxAttempts) {
          continue;
        }
        throw err;
      }
    }

    throw new FirestoreAdapterAuthError(
      502,
      'FIRESTORE_ERROR',
      'Exceeded rate-limit transaction retries in Cloud Firestore.'
    );
  }
}
