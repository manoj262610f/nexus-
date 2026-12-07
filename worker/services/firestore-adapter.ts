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
import {
  diagnoseFirebaseIdTokenClaims,
  type FirebaseIdTokenClaimDiagnostic,
  verifyFirebaseIdToken,
} from './qbite-event-auth';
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

export class FirestoreSchemaValidationError extends Error {
  public readonly status = 400 as const;
  public readonly code = 'FIRESTORE_SCHEMA_VALIDATION_ERROR';
  public readonly collectionName: string;
  public readonly docId: string;

  constructor(collectionName: string, docId: string, message: string) {
    super(`Firestore schema validation failed for ${collectionName}/${docId}: ${message}`);
    this.name = 'FirestoreSchemaValidationError';
    this.collectionName = collectionName;
    this.docId = docId;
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
  const candidates = [
    request.headers.get('X-Nexus-Firebase-Auth'),
    request.headers.get('Authorization'),
  ];
  for (const raw of candidates) {
    const trimmed = (raw || '').trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^Bearer\s+(.+)$/i);
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  }
  return null;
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

const VALID_INCIDENT_CATEGORIES = new Set([
  'APPLICATION',
  'DATABASE',
  'NETWORK',
  'SERVER',
  'SECURITY',
  'CLOUD',
  'STORAGE',
  'OTHER',
]);
const VALID_INCIDENT_SEVERITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const VALID_INCIDENT_STATUSES = new Set([
  'OPEN',
  'INVESTIGATING',
  'AWAITING_APPROVAL',
  'RESOLVING',
  'RESOLVED',
  'CLOSED',
  'FAILED',
]);

const VALID_RISK_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const VALID_INVESTIGATION_PROVIDERS = new Set(['GEMINI', 'DEMO_DETERMINISTIC']);
const VALID_INVESTIGATION_STATUSES = new Set(['COMPLETED', 'INSUFFICIENT_EVIDENCE', 'ERROR']);
const VALID_EVIDENCE_COMPLETENESS = new Set(['SUFFICIENT', 'PARTIAL', 'INSUFFICIENT']);
const VALID_PLAN_STATUSES = new Set(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'EXECUTED', 'SUPERSEDED']);
const VALID_APPROVAL_STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED', 'MORE_EVIDENCE_REQUESTED', 'EXPIRED']);
const VALID_EXECUTION_STATUSES = new Set(['SUCCESS', 'FAILED', 'PARTIAL_SUCCESS', 'CANCELLED', 'ROLLED_BACK']);
const VALID_SYSTEM_EVENT_SEVERITIES = new Set(['INFO', 'WARNING', 'ERROR']);
const VALID_ENV_MODES = new Set(['NORMAL', 'INCIDENT', 'RECOVERED']);
const VALID_INTEGRATION_MODES = new Set(['SIMULATION', 'REAL_QBITE']);
const VALID_TRIAGE_PRIORITIES = new Set(['P1', 'P2', 'P3', 'P4']);
const VALID_ESCALATION_LEVELS = new Set(['L1_MONITOR', 'L2_SRE_ONCALL', 'L3_SERVICE_OWNER']);
const VALID_TICKET_STATUSES = new Set([
  'NEW',
  'TRIAGED',
  'INVESTIGATING',
  'AWAITING_APPROVAL',
  'EXECUTING',
  'VERIFYING',
  'RESOLVED',
  'FAILED',
  'REJECTED',
  'ESCALATED',
  'REOPENED',
]);
const VALID_QBITE_AUTH_METHODS = new Set(['FIREBASE_ID_TOKEN', 'HMAC_SHA256']);

const SHORT_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

function nonEmptyStr(val: unknown): string | null {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function assertKeys(
  col: string,
  docId: string,
  data: Record<string, unknown>,
  required: string[],
  allowed: string[]
): void {
  const keys = Object.keys(data);
  for (const reqKey of required) {
    if (!(reqKey in data)) {
      throw new FirestoreSchemaValidationError(col, docId, `Missing required field "${reqKey}".`);
    }
  }
  for (const key of keys) {
    if (!allowed.includes(key)) {
      throw new FirestoreSchemaValidationError(col, docId, `Unexpected field "${key}".`);
    }
  }
}

function assertString(
  col: string,
  docId: string,
  data: Record<string, unknown>,
  field: string,
  maxLen: number,
  minLen = 0
): string {
  const val = data[field];
  if (typeof val !== 'string') {
    throw new FirestoreSchemaValidationError(col, docId, `Field "${field}" must be a string.`);
  }
  if (val.length < minLen || val.length > maxLen) {
    throw new FirestoreSchemaValidationError(
      col,
      docId,
      `Field "${field}" length (${val.length}) must be between ${minLen} and ${maxLen}.`
    );
  }
  return val;
}

function assertOptionalString(
  col: string,
  docId: string,
  data: Record<string, unknown>,
  field: string,
  maxLen: number
): void {
  const val = data[field];
  if (val === null || val === undefined) return;
  if (typeof val !== 'string' || val.length > maxLen) {
    throw new FirestoreSchemaValidationError(
      col,
      docId,
      `Optional field "${field}" must be null or string <= ${maxLen} chars.`
    );
  }
}

function assertEnum(
  col: string,
  docId: string,
  data: Record<string, unknown>,
  field: string,
  allowed: Set<string>
): void {
  const val = data[field];
  if (typeof val !== 'string' || !allowed.has(val)) {
    throw new FirestoreSchemaValidationError(col, docId, `Field "${field}" has invalid enum value "${String(val)}".`);
  }
}

function assertInt(
  col: string,
  docId: string,
  data: Record<string, unknown>,
  field: string,
  min?: number,
  max?: number
): void {
  const val = data[field];
  if (typeof val !== 'number' || !Number.isInteger(val)) {
    throw new FirestoreSchemaValidationError(col, docId, `Field "${field}" must be an integer.`);
  }
  if (min !== undefined && val < min) {
    throw new FirestoreSchemaValidationError(col, docId, `Field "${field}" (${val}) must be >= ${min}.`);
  }
  if (max !== undefined && val > max) {
    throw new FirestoreSchemaValidationError(col, docId, `Field "${field}" (${val}) must be <= ${max}.`);
  }
}

function assertBool(col: string, docId: string, data: Record<string, unknown>, field: string): void {
  if (typeof data[field] !== 'boolean') {
    throw new FirestoreSchemaValidationError(col, docId, `Field "${field}" must be a boolean.`);
  }
}

function assertArray(col: string, docId: string, data: Record<string, unknown>, field: string): void {
  if (!Array.isArray(data[field])) {
    throw new FirestoreSchemaValidationError(col, docId, `Field "${field}" must be an array.`);
  }
}

function assertMap(
  col: string,
  docId: string,
  data: Record<string, unknown>,
  field: string,
  nullable = false
): void {
  const val = data[field];
  if (nullable && val === null) return;
  if (!isPlainObject(val)) {
    throw new FirestoreSchemaValidationError(
      col,
      docId,
      `Field "${field}" must be ${nullable ? 'null or ' : ''}a map/object.`
    );
  }
}

function assertShortIdMatch(col: string, docId: string, fieldValue: unknown, fieldName = 'id'): void {
  if (!SHORT_ID_REGEX.test(docId)) {
    throw new FirestoreSchemaValidationError(
      col,
      docId,
      `Document ID "${docId}" does not match ^[a-zA-Z0-9_-]{1,64}$.`
    );
  }
  if (typeof fieldValue !== 'string' || fieldValue !== docId) {
    throw new FirestoreSchemaValidationError(
      col,
      docId,
      `Field "${fieldName}" (${String(fieldValue)}) must equal document ID "${docId}".`
    );
  }
}

export function validateNexusDocumentForWrite(
  collectionName: string,
  docId: string,
  data: Record<string, unknown>
): void {
  switch (collectionName) {
    case 'nexus_incidents': {
      const keys = [
        'id', 'title', 'description', 'category', 'severity', 'status',
        'affectedApplication', 'affectedService', 'environment', 'source', 'reporter',
        'isDemo', 'syntheticTelemetry', 'acknowledgedAt', 'resolvedAt', 'createdAt', 'updatedAt',
      ];
      assertKeys(collectionName, docId, data, keys, keys);
      assertShortIdMatch(collectionName, docId, data.id);
      assertString(collectionName, docId, data, 'title', 240, 1);
      assertString(collectionName, docId, data, 'description', 4000, 1);
      assertEnum(collectionName, docId, data, 'category', VALID_INCIDENT_CATEGORIES);
      assertEnum(collectionName, docId, data, 'severity', VALID_INCIDENT_SEVERITIES);
      assertEnum(collectionName, docId, data, 'status', VALID_INCIDENT_STATUSES);
      assertString(collectionName, docId, data, 'affectedApplication', 160);
      assertString(collectionName, docId, data, 'affectedService', 160);
      assertString(collectionName, docId, data, 'environment', 80);
      assertString(collectionName, docId, data, 'source', 120);
      assertString(collectionName, docId, data, 'reporter', 120);
      assertBool(collectionName, docId, data, 'isDemo');
      assertMap(collectionName, docId, data, 'syntheticTelemetry', true);
      assertOptionalString(collectionName, docId, data, 'acknowledgedAt', 64);
      assertOptionalString(collectionName, docId, data, 'resolvedAt', 64);
      assertString(collectionName, docId, data, 'createdAt', 64, 1);
      assertString(collectionName, docId, data, 'updatedAt', 64, 1);
      return;
    }

    case 'nexus_incident_notes': {
      const keys = ['id', 'incidentId', 'author', 'content', 'createdAt'];
      assertKeys(collectionName, docId, data, keys, keys);
      assertShortIdMatch(collectionName, docId, data.id);
      const incId = assertString(collectionName, docId, data, 'incidentId', 64, 1);
      if (!SHORT_ID_REGEX.test(incId)) {
        throw new FirestoreSchemaValidationError(collectionName, docId, 'Invalid incidentId format.');
      }
      assertString(collectionName, docId, data, 'author', 120, 1);
      assertString(collectionName, docId, data, 'content', 2000, 1);
      assertString(collectionName, docId, data, 'createdAt', 64, 1);
      return;
    }

    case 'nexus_diagnostic_logs': {
      const keys = [
        'id', 'incidentId', 'sourceName', 'rawContent', 'parsedEntries', 'analysisSummary',
        'entryCount', 'errorCount', 'warningCount', 'submittedBy', 'createdAt',
      ];
      assertKeys(collectionName, docId, data, keys, keys);
      assertShortIdMatch(collectionName, docId, data.id);
      const incId = assertString(collectionName, docId, data, 'incidentId', 64, 1);
      if (!SHORT_ID_REGEX.test(incId)) {
        throw new FirestoreSchemaValidationError(collectionName, docId, 'Invalid incidentId format.');
      }
      assertString(collectionName, docId, data, 'sourceName', 160);
      assertString(collectionName, docId, data, 'rawContent', 120000);
      assertArray(collectionName, docId, data, 'parsedEntries');
      assertMap(collectionName, docId, data, 'analysisSummary');
      assertInt(collectionName, docId, data, 'entryCount', 0);
      assertInt(collectionName, docId, data, 'errorCount', 0);
      assertInt(collectionName, docId, data, 'warningCount', 0);
      assertString(collectionName, docId, data, 'submittedBy', 120);
      assertString(collectionName, docId, data, 'createdAt', 64, 1);
      return;
    }

    case 'nexus_investigations': {
      const keys = [
        'id', 'incidentId', 'provider', 'engineName', 'modelName', 'status',
        'apiStatus', 'apiStatusDetail', 'fallbackUsed', 'logsAnalyzedCount',
        'logBundlesCount', 'evidenceCompleteness', 'stages', 'report', 'createdAt',
      ];
      assertKeys(collectionName, docId, data, keys, keys);
      assertShortIdMatch(collectionName, docId, data.id);
      const incId = assertString(collectionName, docId, data, 'incidentId', 64, 1);
      if (!SHORT_ID_REGEX.test(incId)) {
        throw new FirestoreSchemaValidationError(collectionName, docId, 'Invalid incidentId format.');
      }
      assertEnum(collectionName, docId, data, 'provider', VALID_INVESTIGATION_PROVIDERS);
      assertString(collectionName, docId, data, 'engineName', 120);
      assertString(collectionName, docId, data, 'modelName', 120);
      assertEnum(collectionName, docId, data, 'status', VALID_INVESTIGATION_STATUSES);
      assertString(collectionName, docId, data, 'apiStatus', 64);
      assertString(collectionName, docId, data, 'apiStatusDetail', 1000);
      assertBool(collectionName, docId, data, 'fallbackUsed');
      assertInt(collectionName, docId, data, 'logsAnalyzedCount');
      assertInt(collectionName, docId, data, 'logBundlesCount');
      assertEnum(collectionName, docId, data, 'evidenceCompleteness', VALID_EVIDENCE_COMPLETENESS);
      assertArray(collectionName, docId, data, 'stages');
      assertMap(collectionName, docId, data, 'report');
      assertString(collectionName, docId, data, 'createdAt', 64, 1);
      return;
    }

    case 'nexus_recovery_plans': {
      const required = [
        'id', 'incidentId', 'investigationId', 'actionType', 'actionName', 'actionDescription',
        'expectedResult', 'rationale', 'riskLevel', 'requiredPermissions', 'preChecks',
        'postChecks', 'steps', 'rollbackRecommendation', 'approvalRequired', 'planHash',
        'status', 'createdAt', 'updatedAt',
      ];
      const allowed = [...required, 'runbookId', 'runbookName'];
      assertKeys(collectionName, docId, data, required, allowed);
      assertShortIdMatch(collectionName, docId, data.id);
      const incId = assertString(collectionName, docId, data, 'incidentId', 64, 1);
      if (!SHORT_ID_REGEX.test(incId)) {
        throw new FirestoreSchemaValidationError(collectionName, docId, 'Invalid incidentId format.');
      }
      assertOptionalString(collectionName, docId, data, 'investigationId', 64);
      assertString(collectionName, docId, data, 'actionType', 80);
      assertString(collectionName, docId, data, 'actionName', 240);
      assertString(collectionName, docId, data, 'actionDescription', 2000);
      assertString(collectionName, docId, data, 'expectedResult', 1000);
      assertString(collectionName, docId, data, 'rationale', 2000);
      assertEnum(collectionName, docId, data, 'riskLevel', VALID_RISK_LEVELS);
      assertString(collectionName, docId, data, 'requiredPermissions', 240);
      assertArray(collectionName, docId, data, 'preChecks');
      assertArray(collectionName, docId, data, 'postChecks');
      assertArray(collectionName, docId, data, 'steps');
      assertString(collectionName, docId, data, 'rollbackRecommendation', 1000);
      assertBool(collectionName, docId, data, 'approvalRequired');
      assertString(collectionName, docId, data, 'planHash', 128);
      if ('runbookId' in data) assertOptionalString(collectionName, docId, data, 'runbookId', 64);
      if ('runbookName' in data) assertOptionalString(collectionName, docId, data, 'runbookName', 180);
      assertEnum(collectionName, docId, data, 'status', VALID_PLAN_STATUSES);
      assertString(collectionName, docId, data, 'createdAt', 64, 1);
      assertString(collectionName, docId, data, 'updatedAt', 64, 1);
      return;
    }

    case 'nexus_approvals': {
      const keys = [
        'id', 'incidentId', 'recoveryPlanId', 'requestedAction', 'riskLevel',
        'planHashAtRequest', 'status', 'requestedBy', 'requestedAt', 'expiresAt',
        'decidedBy', 'decisionNote', 'decidedAt',
      ];
      assertKeys(collectionName, docId, data, keys, keys);
      assertShortIdMatch(collectionName, docId, data.id);
      for (const relIdField of ['incidentId', 'recoveryPlanId']) {
        const relId = assertString(collectionName, docId, data, relIdField, 64, 1);
        if (!SHORT_ID_REGEX.test(relId)) {
          throw new FirestoreSchemaValidationError(collectionName, docId, `Invalid ${relIdField} format.`);
        }
      }
      assertString(collectionName, docId, data, 'requestedAction', 240);
      assertEnum(collectionName, docId, data, 'riskLevel', VALID_RISK_LEVELS);
      assertString(collectionName, docId, data, 'planHashAtRequest', 128);
      assertEnum(collectionName, docId, data, 'status', VALID_APPROVAL_STATUSES);
      assertString(collectionName, docId, data, 'requestedBy', 120);
      assertString(collectionName, docId, data, 'requestedAt', 64, 1);
      assertString(collectionName, docId, data, 'expiresAt', 64, 1);
      assertOptionalString(collectionName, docId, data, 'decidedBy', 120);
      assertOptionalString(collectionName, docId, data, 'decisionNote', 1500);
      assertOptionalString(collectionName, docId, data, 'decidedAt', 64);
      return;
    }

    case 'nexus_executions': {
      const keys = [
        'id', 'incidentId', 'recoveryPlanId', 'approvalId', 'actionType', 'runbookId',
        'simulated', 'status', 'cancelled', 'rolledBack', 'startedAt', 'completedAt',
        'stepResults', 'executionLogs', 'verification',
      ];
      assertKeys(collectionName, docId, data, keys, keys);
      assertShortIdMatch(collectionName, docId, data.id);
      for (const relIdField of ['incidentId', 'recoveryPlanId', 'approvalId']) {
        const relId = assertString(collectionName, docId, data, relIdField, 64, 1);
        if (!SHORT_ID_REGEX.test(relId)) {
          throw new FirestoreSchemaValidationError(collectionName, docId, `Invalid ${relIdField} format.`);
        }
      }
      assertString(collectionName, docId, data, 'actionType', 80);
      assertOptionalString(collectionName, docId, data, 'runbookId', 64);
      if (data.simulated !== true) {
        throw new FirestoreSchemaValidationError(
          collectionName,
          docId,
          'Execution records are strictly restricted to simulated === true.'
        );
      }
      assertEnum(collectionName, docId, data, 'status', VALID_EXECUTION_STATUSES);
      assertBool(collectionName, docId, data, 'cancelled');
      assertBool(collectionName, docId, data, 'rolledBack');
      assertString(collectionName, docId, data, 'startedAt', 64, 1);
      assertString(collectionName, docId, data, 'completedAt', 64, 1);
      assertArray(collectionName, docId, data, 'stepResults');
      assertArray(collectionName, docId, data, 'executionLogs');
      assertMap(collectionName, docId, data, 'verification');
      return;
    }

    case 'nexus_audit_logs': {
      const keys = ['id', 'incidentId', 'eventType', 'actor', 'description', 'metadata', 'createdAt'];
      assertKeys(collectionName, docId, data, keys, keys);
      assertShortIdMatch(collectionName, docId, data.id);
      assertOptionalString(collectionName, docId, data, 'incidentId', 64);
      if (typeof data.incidentId === 'string' && !SHORT_ID_REGEX.test(data.incidentId)) {
        throw new FirestoreSchemaValidationError(collectionName, docId, 'Invalid incidentId format.');
      }
      assertString(collectionName, docId, data, 'eventType', 80, 1);
      assertString(collectionName, docId, data, 'actor', 120, 1);
      assertString(collectionName, docId, data, 'description', 2000);
      assertMap(collectionName, docId, data, 'metadata');
      assertString(collectionName, docId, data, 'createdAt', 64, 1);
      return;
    }

    case 'nexus_system_events': {
      const keys = ['id', 'component', 'severity', 'message', 'details', 'createdAt'];
      assertKeys(collectionName, docId, data, keys, keys);
      assertShortIdMatch(collectionName, docId, data.id);
      assertString(collectionName, docId, data, 'component', 120, 1);
      assertEnum(collectionName, docId, data, 'severity', VALID_SYSTEM_EVENT_SEVERITIES);
      assertString(collectionName, docId, data, 'message', 2000);
      assertMap(collectionName, docId, data, 'details');
      assertString(collectionName, docId, data, 'createdAt', 64, 1);
      return;
    }

    case 'nexus_state': {
      const keys = ['id', 'environmentMode', 'integrationMode', 'lastIntegrationTest', 'updatedAt'];
      assertKeys(collectionName, docId, data, keys, keys);
      if (docId !== 'default' || data.id !== 'default') {
        throw new FirestoreSchemaValidationError(
          collectionName,
          docId,
          'nexus_state only permits document ID "default".'
        );
      }
      assertEnum(collectionName, docId, data, 'environmentMode', VALID_ENV_MODES);
      assertEnum(collectionName, docId, data, 'integrationMode', VALID_INTEGRATION_MODES);
      assertMap(collectionName, docId, data, 'lastIntegrationTest', true);
      assertString(collectionName, docId, data, 'updatedAt', 64, 1);
      return;
    }

    case 'nexus_runbooks': {
      const keys = [
        'id', 'name', 'description', 'category', 'targetServices', 'triggerConditions',
        'preconditions', 'diagnosticSteps', 'recoveryActions', 'actionType', 'riskLevel',
        'approvalPolicy', 'expectedResults', 'verificationCriteria', 'rollbackInstructions',
        'isCustom', 'updatedAt',
      ];
      assertKeys(collectionName, docId, data, keys, keys);
      assertShortIdMatch(collectionName, docId, data.id);
      assertString(collectionName, docId, data, 'name', 180, 1);
      assertString(collectionName, docId, data, 'description', 2000, 1);
      assertString(collectionName, docId, data, 'category', 64, 1);
      for (const listField of [
        'targetServices',
        'triggerConditions',
        'preconditions',
        'diagnosticSteps',
        'recoveryActions',
        'verificationCriteria',
      ]) {
        assertArray(collectionName, docId, data, listField);
      }
      assertString(collectionName, docId, data, 'actionType', 80, 1);
      assertEnum(collectionName, docId, data, 'riskLevel', VALID_RISK_LEVELS);
      assertString(collectionName, docId, data, 'approvalPolicy', 300);
      assertString(collectionName, docId, data, 'expectedResults', 1000);
      assertString(collectionName, docId, data, 'rollbackInstructions', 1000);
      assertBool(collectionName, docId, data, 'isCustom');
      assertString(collectionName, docId, data, 'updatedAt', 64, 1);
      return;
    }

    case 'nexus_triage_results': {
      const required = [
        'id', 'incidentId', 'detectedIssue', 'category', 'severity', 'priority',
        'affectedService', 'businessImpact', 'confidenceScore', 'evidenceSummary',
        'recommendedNextAction', 'recommendedRunbookId', 'provider', 'autoProcessed', 'createdAt',
      ];
      const allowed = [...required, 'escalationLevel', 'escalationReason', 'troubleshootingSteps'];
      assertKeys(collectionName, docId, data, required, allowed);
      assertShortIdMatch(collectionName, docId, data.id);
      const incId = assertString(collectionName, docId, data, 'incidentId', 64, 1);
      if (!SHORT_ID_REGEX.test(incId)) {
        throw new FirestoreSchemaValidationError(collectionName, docId, 'Invalid incidentId format.');
      }
      assertString(collectionName, docId, data, 'detectedIssue', 500, 1);
      assertString(collectionName, docId, data, 'category', 64, 1);
      assertEnum(collectionName, docId, data, 'severity', VALID_INCIDENT_SEVERITIES);
      assertEnum(collectionName, docId, data, 'priority', VALID_TRIAGE_PRIORITIES);
      assertString(collectionName, docId, data, 'affectedService', 160, 1);
      assertString(collectionName, docId, data, 'businessImpact', 1000);
      assertInt(collectionName, docId, data, 'confidenceScore', 0, 100);
      assertString(collectionName, docId, data, 'evidenceSummary', 2000);
      assertString(collectionName, docId, data, 'recommendedNextAction', 500);
      assertOptionalString(collectionName, docId, data, 'recommendedRunbookId', 64);
      if ('escalationLevel' in data && data.escalationLevel !== undefined) {
        assertEnum(collectionName, docId, data, 'escalationLevel', VALID_ESCALATION_LEVELS);
      }
      if ('escalationReason' in data && data.escalationReason !== undefined) {
        assertOptionalString(collectionName, docId, data, 'escalationReason', 1000);
      }
      if ('troubleshootingSteps' in data && data.troubleshootingSteps !== undefined) {
        assertArray(collectionName, docId, data, 'troubleshootingSteps');
      }
      assertString(collectionName, docId, data, 'provider', 64, 1);
      assertBool(collectionName, docId, data, 'autoProcessed');
      assertString(collectionName, docId, data, 'createdAt', 64, 1);
      return;
    }

    case 'nexus_tickets': {
      const keys = [
        'id', 'incidentId', 'title', 'description', 'category', 'severity', 'priority',
        'status', 'assignedTeam', 'assignedOperator', 'affectedService', 'aiDiagnosis',
        'selectedRunbookId', 'selectedRunbookName', 'approvalStatus', 'executionStatus',
        'verificationResult', 'resolutionNotes', 'activityHistory', 'createdAt', 'updatedAt',
      ];
      assertKeys(collectionName, docId, data, keys, keys);
      assertShortIdMatch(collectionName, docId, data.id);
      const incId = assertString(collectionName, docId, data, 'incidentId', 64, 1);
      if (!SHORT_ID_REGEX.test(incId)) {
        throw new FirestoreSchemaValidationError(collectionName, docId, 'Invalid incidentId format.');
      }
      assertString(collectionName, docId, data, 'title', 240, 1);
      assertString(collectionName, docId, data, 'description', 4000);
      assertString(collectionName, docId, data, 'category', 64, 1);
      assertEnum(collectionName, docId, data, 'severity', VALID_INCIDENT_SEVERITIES);
      assertEnum(collectionName, docId, data, 'priority', VALID_TRIAGE_PRIORITIES);
      assertEnum(collectionName, docId, data, 'status', VALID_TICKET_STATUSES);
      assertString(collectionName, docId, data, 'assignedTeam', 120);
      assertString(collectionName, docId, data, 'assignedOperator', 120);
      assertString(collectionName, docId, data, 'affectedService', 160);
      assertOptionalString(collectionName, docId, data, 'aiDiagnosis', 2000);
      assertOptionalString(collectionName, docId, data, 'selectedRunbookId', 64);
      assertOptionalString(collectionName, docId, data, 'selectedRunbookName', 180);
      assertString(collectionName, docId, data, 'approvalStatus', 64);
      assertString(collectionName, docId, data, 'executionStatus', 64);
      assertOptionalString(collectionName, docId, data, 'verificationResult', 1000);
      assertOptionalString(collectionName, docId, data, 'resolutionNotes', 2000);
      assertArray(collectionName, docId, data, 'activityHistory');
      assertString(collectionName, docId, data, 'createdAt', 64, 1);
      assertString(collectionName, docId, data, 'updatedAt', 64, 1);
      return;
    }

    case 'nexus_qbite_events': {
      const keys = [
        'docKey', 'ingestId', 'eventId', 'sourceId', 'authMethod', 'eventType',
        'service', 'severity', 'occurredAt', 'receivedAt', 'summary', 'metrics', 'simulated',
      ];
      assertKeys(collectionName, docId, data, keys, keys);
      if (!SHA256_HEX_REGEX.test(docId) || data.docKey !== docId) {
        throw new FirestoreSchemaValidationError(
          collectionName,
          docId,
          'docKey must be a 64-char lowercase SHA-256 hex string matching docId.'
        );
      }
      const ingestId = assertString(collectionName, docId, data, 'ingestId', 64, 1);
      if (!SHORT_ID_REGEX.test(ingestId)) {
        throw new FirestoreSchemaValidationError(collectionName, docId, 'Invalid ingestId format.');
      }
      assertString(collectionName, docId, data, 'eventId', 128, 1);
      assertString(collectionName, docId, data, 'sourceId', 128, 1);
      assertEnum(collectionName, docId, data, 'authMethod', VALID_QBITE_AUTH_METHODS);
      assertString(collectionName, docId, data, 'eventType', 80, 1);
      assertString(collectionName, docId, data, 'service', 120, 1);
      assertEnum(collectionName, docId, data, 'severity', VALID_INCIDENT_SEVERITIES);
      assertString(collectionName, docId, data, 'occurredAt', 64, 1);
      assertString(collectionName, docId, data, 'receivedAt', 64, 1);
      assertString(collectionName, docId, data, 'summary', 1000);
      assertMap(collectionName, docId, data, 'metrics');
      if (data.simulated !== false) {
        throw new FirestoreSchemaValidationError(
          collectionName,
          docId,
          'QBite operational events must have simulated === false.'
        );
      }
      return;
    }

    case 'nexus_rate_limits': {
      const keys = ['rateKeyHash', 'rateKey', 'windowStartMs', 'requestCount', 'updatedAt'];
      assertKeys(collectionName, docId, data, keys, keys);
      if (!SHA256_HEX_REGEX.test(docId) || data.rateKeyHash !== docId) {
        throw new FirestoreSchemaValidationError(
          collectionName,
          docId,
          'rateKeyHash must be a 64-char lowercase SHA-256 hex string matching docId.'
        );
      }
      assertString(collectionName, docId, data, 'rateKey', 200, 1);
      assertInt(collectionName, docId, data, 'windowStartMs', 0);
      assertInt(collectionName, docId, data, 'requestCount', 1);
      assertString(collectionName, docId, data, 'updatedAt', 64, 1);
      return;
    }

    default:
      throw new FirestoreSchemaValidationError(
        collectionName,
        docId,
        `Writes to unauthorized collection "${collectionName}" are blocked.`
      );
  }
}

interface FirestoreDocMeta {
  createTime?: string;
  updateTime?: string;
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
  private verifiedCallerEmail: string | null = null;
  private lastClaimDiagnostic: FirebaseIdTokenClaimDiagnostic | null = null;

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

  private async verifyAndBindCallerToken(bearerToken: string): Promise<string> {
    if (!this.verifiedCallerToken) {
      const expectedAdminEmail =
        (this.env.NEXUS_ADMIN_EMAILS || 'manojreddy8022@gmail.com')
          .split(',')
          .map((e) => e.trim())
          .find(Boolean) || 'manojreddy8022@gmail.com';
      this.lastClaimDiagnostic = diagnoseFirebaseIdTokenClaims(bearerToken, {
        expectedProjectId: this.config.projectId,
        expectedAdminEmail,
      });

      const check = await verifyFirebaseIdToken(bearerToken, this.env, {
        projectIdOverride: this.config.projectId,
      });
      if (!check.authenticated) {
        throw new FirestoreAdapterAuthError(check.status, check.code, check.message);
      }
      this.verifiedCallerToken = bearerToken;
      this.verifiedCallerEmail = check.verifiedEmail ?? null;
    }
    return this.verifiedCallerToken;
  }

  private async resolveAuthHeaderToken(purpose: 'interactive' | 'service'): Promise<string> {
    if (purpose === 'service' || this.options.preferServiceAccountOnly) {
      if (this.hasServiceAccount) {
        return getServiceAccountAccessToken(this.config);
      }
      if (this.options.callerBearerToken && !this.options.preferServiceAccountOnly) {
        return this.verifyAndBindCallerToken(this.options.callerBearerToken);
      }
      throw new FirestoreAdapterAuthError(
        503,
        'FIRESTORE_SERVICE_AUTH_REQUIRED',
        'Cloud Firestore server service-account credentials are required for telemetry/rate-limit persistence when no admin operator session is present.'
      );
    }

    if (this.options.callerBearerToken) {
      return this.verifyAndBindCallerToken(this.options.callerBearerToken);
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

  private sanitizeFirestorePathForLog(pathAndQuery: string): string {
    const pathOnly = (pathAndQuery.split('?')[0] || '').trim();
    if (!pathOnly) return '/documents';
    if (pathOnly.startsWith(':')) return `/documents${pathOnly}`;
    return pathOnly.startsWith('/') ? `/documents${pathOnly}` : `/documents/${pathOnly}`;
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
      const sanitizedMethod = (init.method || 'GET').toUpperCase();
      const sanitizedPath = this.sanitizeFirestorePathForLog(pathAndQuery);
      console.error(
        '[NEXUS Firestore 403]',
        JSON.stringify({
          method: sanitizedMethod,
          path: sanitizedPath,
          project: this.config.projectId,
          database: this.config.databaseId,
        })
      );

      let firestoreReason = '';
      try {
        const rawErr = await res.text();
        if (rawErr) {
          const parsed = JSON.parse(rawErr) as { error?: { message?: string; status?: string } };
          const msg = parsed?.error?.message?.trim();
          const status = parsed?.error?.status?.trim();
          if (msg || status) {
            firestoreReason = ` (${[status, msg].filter(Boolean).join(': ').slice(0, 160)})`;
          }
        }
      } catch {
        // Ignore unparseable error body
      }
      const callerDetail = this.verifiedCallerEmail
        ? ` Verified caller "${this.verifiedCallerEmail}" is not authorized by Firestore rules for database "${this.config.databaseId}" on ${sanitizedMethod} ${sanitizedPath}.`
        : ` Request ${sanitizedMethod} ${sanitizedPath} was denied for database "${this.config.databaseId}".`;
      const claimNote =
        this.lastClaimDiagnostic && !this.lastClaimDiagnostic.allMatch
          ? ` Claim mismatch: ${this.lastClaimDiagnostic.mismatches.join('; ')}.`
          : '';
      throw new FirestoreAdapterAuthError(
        403,
        'FIRESTORE_PERMISSION_DENIED',
        `Caller lacks administrator permission in Cloud Firestore security rules for NEXUS operations.${callerDetail}${claimNote}${firestoreReason}`
      );
    }

    return res;
  }

  private async getDoc(
    collectionName: string,
    docId: string,
    purpose: 'interactive' | 'service' = 'interactive'
  ): Promise<{ id: string; data: Record<string, unknown>; createTime?: string; updateTime?: string } | null> {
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
      createTime: doc.createTime,
      updateTime: doc.updateTime,
    };
  }

  private async listCollection(
    collectionName: string,
    opts?: { pageSize?: number; maskFields?: string[]; purpose?: 'interactive' | 'service' }
  ): Promise<{ id: string; data: Record<string, unknown>; createTime?: string; updateTime?: string }[]> {
    const all: { id: string; data: Record<string, unknown>; createTime?: string; updateTime?: string }[] = [];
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
          createTime: d.createTime,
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
  }): Promise<{ id: string; data: Record<string, unknown>; createTime?: string; updateTime?: string }[]> {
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
        createTime: r.document!.createTime,
        updateTime: r.document!.updateTime,
      }));
  }

  private buildUpsertWrite(
    collectionName: string,
    docId: string,
    data: Record<string, unknown>,
    precondition?: { exists?: boolean; updateTime?: string }
  ): FirestoreCommitWrite {
    validateNexusDocumentForWrite(collectionName, docId, data);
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
          runbookId: exe.runbookId ?? null,
          simulated: true,
          cancelled: Boolean(exe.cancelled),
          rolledBack: Boolean(exe.rolledBack),
          stepResults: Array.isArray(exe.stepResults) ? exe.stepResults : [],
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
        const [existingState, existingRunbooks] = await Promise.all([
          this.getDoc('nexus_state', 'default'),
          this.listCollection('nexus_runbooks', { pageSize: 1, maskFields: ['id'] }),
        ]);

        const writes: FirestoreCommitWrite[] = [];
        if (!existingState) {
          const stateDoc: StateDocument = {
            id: 'default',
            environmentMode: 'INCIDENT',
            integrationMode: 'SIMULATION',
            lastIntegrationTest: null,
            updatedAt: new Date().toISOString(),
          };
          writes.push(
            this.buildUpsertWrite('nexus_state', 'default', stateDoc as unknown as Record<string, unknown>)
          );
        }
        if (existingRunbooks.length === 0) {
          for (const rb of PREDEFINED_RUNBOOKS) {
            writes.push(
              this.buildUpsertWrite('nexus_runbooks', rb.id, rb as unknown as Record<string, unknown>)
            );
          }
        }
        if (writes.length > 0) {
          await this.commitWrites(writes);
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
    const childCollectionsToClear = [
      'nexus_tickets',
      'nexus_triage_results',
      'nexus_executions',
      'nexus_approvals',
      'nexus_recovery_plans',
      'nexus_investigations',
      'nexus_diagnostic_logs',
      'nexus_incident_notes',
    ];

    const [existingIncidents, childDocLists, bundle] = await Promise.all([
      this.listCollection('nexus_incidents', { pageSize: 300, maskFields: ['id', 'isDemo'] }),
      Promise.all(
        childCollectionsToClear.map((col) =>
          this.listCollection(col, { pageSize: 300, maskFields: ['id', 'incidentId'] })
        )
      ),
      createDemoSeedBundle(),
    ]);

    const seedIncidentIds = new Set(bundle.incidents.map((inc) => inc.id));
    const demoIncidentIdsToClear = new Set(
      existingIncidents
        .filter((doc) => doc.data.isDemo === true || seedIncidentIds.has(doc.id))
        .map((doc) => doc.id)
    );

    const deleteWrites: FirestoreCommitWrite[] = [];
    for (const id of demoIncidentIdsToClear) {
      deleteWrites.push(this.buildDeleteWrite('nexus_incidents', id));
    }
    childCollectionsToClear.forEach((col, idx) => {
      for (const doc of childDocLists[idx]) {
        const linkedIncidentId = nonEmptyStr(doc.data.incidentId);
        if (linkedIncidentId && demoIncidentIdsToClear.has(linkedIncidentId)) {
          deleteWrites.push(this.buildDeleteWrite(col, doc.id));
        }
      }
    });

    const seedWrites = this.buildSeedWrites(bundle);
    const resetAudit: AuditLogRecord = {
      id: `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      incidentId: null,
      eventType: 'DEMO_DATA_RESET',
      actor,
      description: 'Full QBite – SVCE Smart Cafe & NEXUS benchmark demo dataset reset in Cloud Firestore; existing non-demo records preserved.',
      metadata: { demoReset: true, preservedNonDemoCount: existingIncidents.length - demoIncidentIdsToClear.size },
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
          runbookId: baseline.execution.runbookId ?? null,
          simulated: true,
          cancelled: Boolean(baseline.execution.cancelled),
          rolledBack: Boolean(baseline.execution.rolledBack),
          stepResults: Array.isArray(baseline.execution.stepResults) ? baseline.execution.stepResults : [],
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

  private mapIncident(docId: string, data: Record<string, unknown>, meta?: FirestoreDocMeta): Incident {
    const id = nonEmptyStr(data.id) || docId;
    const title =
      nonEmptyStr(data.title) ||
      nonEmptyStr(data.name) ||
      nonEmptyStr(data.subject) ||
      `Incident ${docId}`;
    const description =
      nonEmptyStr(data.description) ||
      nonEmptyStr(data.summary) ||
      nonEmptyStr(data.message) ||
      nonEmptyStr(data.details) ||
      title;
    const rawCat = String(data.category || '').trim().toUpperCase();
    const category = (VALID_INCIDENT_CATEGORIES.has(rawCat) ? rawCat : 'APPLICATION') as Incident['category'];
    const rawSev = String(data.severity || '').trim().toUpperCase();
    const severity = (VALID_INCIDENT_SEVERITIES.has(rawSev) ? rawSev : 'MEDIUM') as Incident['severity'];
    const rawStatus = String(data.status || '').trim().toUpperCase();
    const status = (VALID_INCIDENT_STATUSES.has(rawStatus) ? rawStatus : 'OPEN') as Incident['status'];
    const createdAt =
      nonEmptyStr(data.createdAt) || meta?.createTime || meta?.updateTime || new Date().toISOString();
    const updatedAt =
      nonEmptyStr(data.updatedAt) || meta?.updateTime || meta?.createTime || createdAt;

    return {
      id,
      title,
      description,
      category,
      severity,
      status,
      affectedApplication:
        nonEmptyStr(data.affectedApplication) ||
        nonEmptyStr(data.application) ||
        'QBite – SVCE Smart Cafe',
      affectedService:
        nonEmptyStr(data.affectedService) || nonEmptyStr(data.service) || 'order-api',
      environment: nonEmptyStr(data.environment) || 'production',
      source: nonEmptyStr(data.source) || 'Cloud Firestore',
      reporter:
        nonEmptyStr(data.reporter) ||
        nonEmptyStr(data.author) ||
        'System / Firestore Console',
      isDemo: Boolean(data.isDemo),
      syntheticTelemetry:
        data.syntheticTelemetry && typeof data.syntheticTelemetry === 'object'
          ? (data.syntheticTelemetry as Incident['syntheticTelemetry'])
          : null,
      acknowledgedAt: nonEmptyStr(data.acknowledgedAt),
      resolvedAt: nonEmptyStr(data.resolvedAt),
      createdAt,
      updatedAt,
    };
  }

  public async listIncidents(): Promise<Incident[]> {
    await this.ensureInitialized();
    const docs = await this.listCollection('nexus_incidents');
    return docs
      .map((d) => this.mapIncident(d.id, d.data, { createTime: d.createTime, updateTime: d.updateTime }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async getIncident(id: string): Promise<Incident | null> {
    await this.ensureInitialized();
    const doc = await this.getDoc('nexus_incidents', id);
    return doc ? this.mapIncident(doc.id, doc.data, { createTime: doc.createTime, updateTime: doc.updateTime }) : null;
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
        id: nonEmptyStr(d.data.id) || d.id,
        incidentId: nonEmptyStr(d.data.incidentId) || id,
        author: nonEmptyStr(d.data.author) || 'NEXUS Operator',
        content: nonEmptyStr(d.data.content) || '',
        createdAt: nonEmptyStr(d.data.createdAt) || d.createTime || d.updateTime || new Date().toISOString(),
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

  public async deleteIncident(id: string): Promise<boolean> {
    await this.ensureInitialized();
    const existing = await this.getDoc('nexus_incidents', id);
    if (!existing) return false;
    const cleanupWrites = await this.collectIncidentCleanupWrites(id);
    await this.commitWrites(cleanupWrites);
    return true;
  }

  public async addNote(note: IncidentNote): Promise<void> {
    await this.commitWrites([
      this.buildUpsertWrite('nexus_incident_notes', note.id, note as unknown as Record<string, unknown>),
    ]);
  }

  private mapLog(docId: string, data: Record<string, unknown>, meta?: FirestoreDocMeta): DiagnosticLogRecord {
    return {
      id: nonEmptyStr(data.id) || docId,
      incidentId: nonEmptyStr(data.incidentId) || '',
      sourceName: nonEmptyStr(data.sourceName) || 'firestore-log-bundle.log',
      rawContent: typeof data.rawContent === 'string' ? data.rawContent : '',
      parsedEntries: Array.isArray(data.parsedEntries)
        ? (data.parsedEntries as DiagnosticLogRecord['parsedEntries'])
        : [],
      analysisSummary: (data.analysisSummary || {}) as DiagnosticLogRecord['analysisSummary'],
      entryCount: Number(data.entryCount || 0),
      errorCount: Number(data.errorCount || 0),
      warningCount: Number(data.warningCount || 0),
      submittedBy: nonEmptyStr(data.submittedBy) || 'NEXUS Operator',
      createdAt: nonEmptyStr(data.createdAt) || meta?.createTime || meta?.updateTime || new Date().toISOString(),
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
      .map((d) => this.mapLog(d.id, d.data, { createTime: d.createTime, updateTime: d.updateTime }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addLog(log: DiagnosticLogRecord): Promise<void> {
    await this.commitWrites([
      this.buildUpsertWrite('nexus_diagnostic_logs', log.id, log as unknown as Record<string, unknown>),
    ]);
  }

  private mapInvestigation(docId: string, data: Record<string, unknown>, meta?: FirestoreDocMeta): InvestigationRecord {
    return ensureCompleteInvestigationRecord({
      id: nonEmptyStr(data.id) || docId,
      incidentId: nonEmptyStr(data.incidentId) || '',
      provider: (nonEmptyStr(data.provider) as InvestigationRecord['provider']) || 'DEMO_DETERMINISTIC',
      engineName: nonEmptyStr(data.engineName) || 'NEXUS AI',
      modelName: nonEmptyStr(data.modelName) || 'gemini-4-hydrogen',
      status: (nonEmptyStr(data.status) as InvestigationRecord['status']) || 'COMPLETED',
      apiStatus: (nonEmptyStr(data.apiStatus) as InvestigationRecord['apiStatus']) || 'SUCCESS',
      apiStatusDetail: nonEmptyStr(data.apiStatusDetail) || '',
      fallbackUsed: Boolean(data.fallbackUsed),
      logsAnalyzedCount: Number(data.logsAnalyzedCount || 0),
      logBundlesCount: Number(data.logBundlesCount || 0),
      evidenceCompleteness:
        (nonEmptyStr(data.evidenceCompleteness) as InvestigationRecord['evidenceCompleteness']) || 'PARTIAL',
      stages: Array.isArray(data.stages) ? (data.stages as InvestigationRecord['stages']) : [],
      report: (data.report || {}) as InvestigationRecord['report'],
      createdAt: nonEmptyStr(data.createdAt) || meta?.createTime || meta?.updateTime || new Date().toISOString(),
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
      .map((d) => this.mapInvestigation(d.id, d.data, { createTime: d.createTime, updateTime: d.updateTime }))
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

  private mapPlan(docId: string, data: Record<string, unknown>, meta?: FirestoreDocMeta): RecoveryPlan {
    const createdAt = nonEmptyStr(data.createdAt) || meta?.createTime || meta?.updateTime || new Date().toISOString();
    return {
      id: nonEmptyStr(data.id) || docId,
      incidentId: nonEmptyStr(data.incidentId) || '',
      investigationId: nonEmptyStr(data.investigationId),
      actionType: (nonEmptyStr(data.actionType) as RecoveryPlan['actionType']) || 'SIMULATED_HEALTH_CHECK',
      actionName: nonEmptyStr(data.actionName) || 'Simulated Recovery Plan',
      actionDescription: nonEmptyStr(data.actionDescription) || '',
      expectedResult: nonEmptyStr(data.expectedResult) || '',
      rationale: nonEmptyStr(data.rationale) || '',
      riskLevel: (nonEmptyStr(data.riskLevel) as RecoveryPlan['riskLevel']) || 'LOW',
      requiredPermissions: nonEmptyStr(data.requiredPermissions) || 'SRE Operator',
      preChecks: Array.isArray(data.preChecks) ? data.preChecks.map(String) : [],
      postChecks: Array.isArray(data.postChecks) ? data.postChecks.map(String) : [],
      steps: Array.isArray(data.steps) ? (data.steps as RecoveryPlan['steps']) : [],
      rollbackRecommendation: nonEmptyStr(data.rollbackRecommendation) || '',
      approvalRequired: data.approvalRequired !== false,
      planHash: nonEmptyStr(data.planHash) || '',
      runbookId: nonEmptyStr(data.runbookId),
      runbookName: nonEmptyStr(data.runbookName),
      status: (nonEmptyStr(data.status) as RecoveryPlan['status']) || 'DRAFT',
      createdAt,
      updatedAt: nonEmptyStr(data.updatedAt) || meta?.updateTime || createdAt,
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
      .map((d) => this.mapPlan(d.id, d.data, { createTime: d.createTime, updateTime: d.updateTime }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async getRecoveryPlan(planId: string): Promise<RecoveryPlan | null> {
    const doc = await this.getDoc('nexus_recovery_plans', planId);
    return doc ? this.mapPlan(doc.id, doc.data, { createTime: doc.createTime, updateTime: doc.updateTime }) : null;
  }

  public async addRecoveryPlan(plan: RecoveryPlan): Promise<void> {
    const normalized: RecoveryPlan = {
      ...plan,
      actionName: String(plan.actionName || '').slice(0, 240),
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

  private mapApproval(docId: string, data: Record<string, unknown>, meta?: FirestoreDocMeta): ApprovalRecord {
    const requestedAt =
      nonEmptyStr(data.requestedAt) || meta?.createTime || meta?.updateTime || new Date().toISOString();
    return {
      id: nonEmptyStr(data.id) || docId,
      incidentId: nonEmptyStr(data.incidentId) || '',
      recoveryPlanId: nonEmptyStr(data.recoveryPlanId) || '',
      requestedAction: nonEmptyStr(data.requestedAction) || 'Simulated Recovery',
      riskLevel: (nonEmptyStr(data.riskLevel) as ApprovalRecord['riskLevel']) || 'LOW',
      planHashAtRequest: nonEmptyStr(data.planHashAtRequest) || '',
      status: (nonEmptyStr(data.status) as ApprovalRecord['status']) || 'PENDING',
      requestedBy: nonEmptyStr(data.requestedBy) || 'NEXUS RECOVERY ORCHESTRATOR',
      requestedAt,
      expiresAt: nonEmptyStr(data.expiresAt) || requestedAt,
      decidedBy: nonEmptyStr(data.decidedBy),
      decisionNote: nonEmptyStr(data.decisionNote),
      decidedAt: nonEmptyStr(data.decidedAt),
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
      .map((d) => this.mapApproval(d.id, d.data, { createTime: d.createTime, updateTime: d.updateTime }))
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  }

  public async getApproval(approvalId: string): Promise<ApprovalRecord | null> {
    const doc = await this.getDoc('nexus_approvals', approvalId);
    return doc ? this.mapApproval(doc.id, doc.data, { createTime: doc.createTime, updateTime: doc.updateTime }) : null;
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

  private mapExecution(docId: string, data: Record<string, unknown>, meta?: FirestoreDocMeta): ExecutionRecord {
    const startedAt = nonEmptyStr(data.startedAt) || meta?.createTime || meta?.updateTime || new Date().toISOString();
    return {
      id: nonEmptyStr(data.id) || docId,
      incidentId: nonEmptyStr(data.incidentId) || '',
      recoveryPlanId: nonEmptyStr(data.recoveryPlanId) || '',
      approvalId: nonEmptyStr(data.approvalId) || '',
      actionType: (nonEmptyStr(data.actionType) as ExecutionRecord['actionType']) || 'SIMULATED_HEALTH_CHECK',
      runbookId: nonEmptyStr(data.runbookId),
      simulated: true,
      status: (nonEmptyStr(data.status) as ExecutionRecord['status']) || 'SUCCESS',
      cancelled: Boolean(data.cancelled),
      rolledBack: Boolean(data.rolledBack),
      startedAt,
      completedAt: nonEmptyStr(data.completedAt) || meta?.updateTime || startedAt,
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
      .map((d) => this.mapExecution(d.id, d.data, { createTime: d.createTime, updateTime: d.updateTime }))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public async getExecution(executionId: string): Promise<ExecutionRecord | null> {
    await this.ensureInitialized();
    const doc = await this.getDoc('nexus_executions', executionId);
    return doc ? this.mapExecution(doc.id, doc.data, { createTime: doc.createTime, updateTime: doc.updateTime }) : null;
  }

  public async addExecution(execution: ExecutionRecord): Promise<void> {
    if (execution.simulated !== true) {
      throw new FirestoreSchemaValidationError(
        'nexus_executions',
        execution.id || 'unknown',
        'Execution records must explicitly set simulated === true.'
      );
    }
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
    if (patch.simulated !== undefined && patch.simulated !== true) {
      throw new FirestoreSchemaValidationError(
        'nexus_executions',
        executionId || 'unknown',
        'Execution records cannot set simulated to false.'
      );
    }
    const current = await this.getExecution(executionId);
    if (!current) return;
    if (current.simulated !== true) {
      throw new FirestoreSchemaValidationError(
        'nexus_executions',
        executionId || 'unknown',
        'Existing execution record must have simulated === true.'
      );
    }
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

  private mapRunbook(docId: string, data: Record<string, unknown>, meta?: FirestoreDocMeta): RunbookRecord {
    const id = nonEmptyStr(data.id) || docId;
    return {
      id,
      name: nonEmptyStr(data.name) || `Runbook ${id}`,
      description: nonEmptyStr(data.description) || '',
      category: (nonEmptyStr(data.category) as RunbookRecord['category']) || 'APPLICATION',
      targetServices: Array.isArray(data.targetServices) ? data.targetServices.map(String) : [],
      triggerConditions: Array.isArray(data.triggerConditions) ? data.triggerConditions.map(String) : [],
      preconditions: Array.isArray(data.preconditions) ? data.preconditions.map(String) : [],
      diagnosticSteps: Array.isArray(data.diagnosticSteps) ? data.diagnosticSteps.map(String) : [],
      recoveryActions: Array.isArray(data.recoveryActions)
        ? (data.recoveryActions as RunbookRecord['recoveryActions'])
        : [],
      actionType: (nonEmptyStr(data.actionType) as RunbookRecord['actionType']) || 'SIMULATED_HEALTH_CHECK',
      riskLevel: (nonEmptyStr(data.riskLevel) as RunbookRecord['riskLevel']) || 'LOW',
      approvalPolicy: (nonEmptyStr(data.approvalPolicy) as RunbookRecord['approvalPolicy']) || 'Requires Human Approval',
      expectedResults: nonEmptyStr(data.expectedResults) || '',
      verificationCriteria: Array.isArray(data.verificationCriteria)
        ? data.verificationCriteria.map(String)
        : [],
      rollbackInstructions: nonEmptyStr(data.rollbackInstructions) || '',
      isCustom: Boolean(data.isCustom),
      updatedAt: nonEmptyStr(data.updatedAt) || meta?.updateTime || meta?.createTime || new Date().toISOString(),
    };
  }

  public async listRunbooks(): Promise<RunbookRecord[]> {
    await this.ensureInitialized();
    const docs = await this.listCollection('nexus_runbooks');
    if (docs.length === 0) {
      return [];
    }
    return docs
      .map((d) => this.mapRunbook(d.id, d.data, { createTime: d.createTime, updateTime: d.updateTime }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  public async getRunbook(id: string): Promise<RunbookRecord | null> {
    await this.ensureInitialized();
    const doc = await this.getDoc('nexus_runbooks', id);
    return doc ? this.mapRunbook(doc.id, doc.data, { createTime: doc.createTime, updateTime: doc.updateTime }) : null;
  }

  public async saveRunbook(runbook: RunbookRecord): Promise<void> {
    await this.commitWrites([
      this.buildUpsertWrite('nexus_runbooks', runbook.id, runbook as unknown as Record<string, unknown>),
    ]);
  }

  public async deleteRunbook(id: string): Promise<boolean> {
    await this.ensureInitialized();
    const existing = await this.getDoc('nexus_runbooks', id);
    if (!existing) return false;
    await this.commitWrites([this.buildDeleteWrite('nexus_runbooks', id)]);
    return true;
  }

  private mapTriage(docId: string, data: Record<string, unknown>, meta?: FirestoreDocMeta): AITriageResult {
    const rawEscalation = nonEmptyStr(data.escalationLevel);
    const escalationLevel =
      rawEscalation === 'L1_MONITOR' ||
      rawEscalation === 'L2_SRE_ONCALL' ||
      rawEscalation === 'L3_SERVICE_OWNER'
        ? rawEscalation
        : undefined;
    const escalationReason = nonEmptyStr(data.escalationReason) ?? undefined;
    const troubleshootingSteps = Array.isArray(data.troubleshootingSteps)
      ? data.troubleshootingSteps.map(String)
      : undefined;

    return {
      id: nonEmptyStr(data.id) || docId,
      incidentId: nonEmptyStr(data.incidentId) || '',
      detectedIssue: nonEmptyStr(data.detectedIssue) || 'Operational anomaly',
      category: (nonEmptyStr(data.category) as AITriageResult['category']) || 'APPLICATION',
      severity: (nonEmptyStr(data.severity) as AITriageResult['severity']) || 'MEDIUM',
      priority: (nonEmptyStr(data.priority) as AITriageResult['priority']) || 'P3',
      affectedService: nonEmptyStr(data.affectedService) || 'order-api',
      businessImpact: nonEmptyStr(data.businessImpact) || '',
      confidenceScore: Number(data.confidenceScore || 0),
      evidenceSummary: nonEmptyStr(data.evidenceSummary) || '',
      recommendedNextAction: nonEmptyStr(data.recommendedNextAction) || '',
      recommendedRunbookId: nonEmptyStr(data.recommendedRunbookId),
      ...(escalationLevel ? { escalationLevel } : {}),
      ...(escalationReason ? { escalationReason } : {}),
      ...(troubleshootingSteps ? { troubleshootingSteps } : {}),
      provider: (nonEmptyStr(data.provider) as AITriageResult['provider']) || 'DEMO_DETERMINISTIC',
      autoProcessed: Boolean(data.autoProcessed),
      createdAt: nonEmptyStr(data.createdAt) || meta?.createTime || meta?.updateTime || new Date().toISOString(),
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
      .map((d) => this.mapTriage(d.id, d.data, { createTime: d.createTime, updateTime: d.updateTime }))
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

  private mapTicket(docId: string, data: Record<string, unknown>, meta?: FirestoreDocMeta): ITTicket {
    const id = nonEmptyStr(data.id) || docId;
    const createdAt = nonEmptyStr(data.createdAt) || meta?.createTime || meta?.updateTime || new Date().toISOString();
    return {
      id,
      incidentId: nonEmptyStr(data.incidentId) || '',
      title: nonEmptyStr(data.title) || `Ticket ${id}`,
      description: nonEmptyStr(data.description) || '',
      category: (nonEmptyStr(data.category) as ITTicket['category']) || 'APPLICATION',
      severity: (nonEmptyStr(data.severity) as ITTicket['severity']) || 'MEDIUM',
      priority: (nonEmptyStr(data.priority) as ITTicket['priority']) || 'P3',
      status: (nonEmptyStr(data.status) as ITTicket['status']) || 'NEW',
      assignedTeam: nonEmptyStr(data.assignedTeam) || 'SRE Operations',
      assignedOperator: nonEmptyStr(data.assignedOperator) || 'Unassigned',
      affectedService: nonEmptyStr(data.affectedService) || 'order-api',
      aiDiagnosis: nonEmptyStr(data.aiDiagnosis),
      selectedRunbookId: nonEmptyStr(data.selectedRunbookId),
      selectedRunbookName: nonEmptyStr(data.selectedRunbookName),
      approvalStatus: (nonEmptyStr(data.approvalStatus) as ITTicket['approvalStatus']) || 'NOT_REQUESTED',
      executionStatus: (nonEmptyStr(data.executionStatus) as ITTicket['executionStatus']) || 'NOT_STARTED',
      verificationResult: nonEmptyStr(data.verificationResult) as ITTicket['verificationResult'],
      resolutionNotes: nonEmptyStr(data.resolutionNotes),
      activityHistory: Array.isArray(data.activityHistory)
        ? (data.activityHistory as ITTicket['activityHistory'])
        : [],
      createdAt,
      updatedAt: nonEmptyStr(data.updatedAt) || meta?.updateTime || createdAt,
    };
  }

  public async listTickets(): Promise<ITTicket[]> {
    await this.ensureInitialized();
    const docs = await this.listCollection('nexus_tickets');
    return docs
      .map((d) => this.mapTicket(d.id, d.data, { createTime: d.createTime, updateTime: d.updateTime }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async getTicket(ticketId: string): Promise<ITTicket | null> {
    const doc = await this.getDoc('nexus_tickets', ticketId);
    return doc ? this.mapTicket(doc.id, doc.data, { createTime: doc.createTime, updateTime: doc.updateTime }) : null;
  }

  public async getTicketByIncident(incidentId: string): Promise<ITTicket | null> {
    const docs = await this.queryCollection({
      collectionId: 'nexus_tickets',
      whereField: 'incidentId',
      whereValue: incidentId,
      limit: 1,
    });
    return docs[0]
      ? this.mapTicket(docs[0].id, docs[0].data, { createTime: docs[0].createTime, updateTime: docs[0].updateTime })
      : null;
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

  private mapAuditLog(docId: string, data: Record<string, unknown>, meta?: FirestoreDocMeta): AuditLogRecord {
    return {
      id: nonEmptyStr(data.id) || docId,
      incidentId: nonEmptyStr(data.incidentId),
      eventType: (nonEmptyStr(data.eventType) as AuditLogRecord['eventType']) || 'INCIDENT_UPDATED',
      actor: nonEmptyStr(data.actor) || 'NEXUS System',
      description: nonEmptyStr(data.description) || '',
      metadata:
        data.metadata && typeof data.metadata === 'object'
          ? (data.metadata as Record<string, unknown>)
          : {},
      createdAt: nonEmptyStr(data.createdAt) || meta?.createTime || meta?.updateTime || new Date().toISOString(),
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
      .map((d) => this.mapAuditLog(d.id, d.data, { createTime: d.createTime, updateTime: d.updateTime }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addAuditLog(audit: AuditLogRecord): Promise<void> {
    const normalized: AuditLogRecord = {
      ...audit,
      incidentId: audit.incidentId ?? null,
      metadata: audit.metadata || {},
    };
    const purpose =
      this.options.allowServiceAccountFallback || this.options.preferServiceAccountOnly
        ? 'service'
        : 'interactive';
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
      id: nonEmptyStr(d.data.id) || d.id,
      component: nonEmptyStr(d.data.component) || 'NEXUS Platform',
      severity: (nonEmptyStr(d.data.severity) as SystemEventRecord['severity']) || 'INFO',
      message: nonEmptyStr(d.data.message) || '',
      details:
        d.data.details && typeof d.data.details === 'object'
          ? (d.data.details as Record<string, unknown>)
          : {},
      createdAt: nonEmptyStr(d.data.createdAt) || d.createTime || d.updateTime || new Date().toISOString(),
    }));
  }

  public async addSystemEvent(event: SystemEventRecord): Promise<void> {
    const normalized: SystemEventRecord = {
      ...event,
      details: event.details || {},
    };
    const purpose =
      this.options.allowServiceAccountFallback || this.options.preferServiceAccountOnly
        ? 'service'
        : 'interactive';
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
    if (event.simulated !== false) {
      throw new FirestoreSchemaValidationError(
        'nexus_qbite_events',
        event.ingestId || event.eventId || 'unknown',
        'QBite operational events must explicitly set simulated === false.'
      );
    }
    const docKey = await sha256Hex(`${event.sourceId}|${event.eventId}`);
    const purpose =
      this.options.allowServiceAccountFallback || this.options.preferServiceAccountOnly
        ? 'service'
        : 'interactive';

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
      simulated: event.simulated,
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
    const purpose =
      this.options.allowServiceAccountFallback || this.options.preferServiceAccountOnly
        ? 'service'
        : 'interactive';
    const docs = await this.queryCollection({
      collectionId: 'nexus_qbite_events',
      orderByField: 'receivedAt',
      direction: 'DESCENDING',
      limit: safeLimit,
      purpose,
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
    const purpose =
      this.options.allowServiceAccountFallback || this.options.preferServiceAccountOnly
        ? 'service'
        : 'interactive';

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
