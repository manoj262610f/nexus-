import type { WorkerEnv } from '../types/env';

const OAUTH_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
const DEFAULT_TIMEOUT_MS = 8000;
const TOKEN_REFRESH_BUFFER_MS = 60_000;

export type QBiteFirestoreErrorCode =
  | 'NOT_CONFIGURED'
  | 'INVALID_CREDENTIALS'
  | 'AUTH_FAILED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'TIMEOUT'
  | 'FIRESTORE_ERROR';

export class QBiteFirestoreError extends Error {
  public readonly code: QBiteFirestoreErrorCode;
  public readonly statusCode: number;

  constructor(code: QBiteFirestoreErrorCode, statusCode: number, message: string) {
    super(message);
    this.name = 'QBiteFirestoreError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface QBiteFirebaseConfig {
  projectId: string;
  databaseId: string;
  clientEmail: string;
  privateKey: string;
}

export interface QBiteCanteenSettingsSnapshot {
  exists: boolean;
  status: 'OPEN' | 'BUSY' | 'PAUSED' | 'CLOSED' | 'UNKNOWN';
  operatingHours: string | null;
  schedulingEnabled: boolean | null;
  maxOrdersPerSlot: number | null;
  kitchenLeadTimeMinutes: number | null;
  updatedAt: string | null;
}

export interface QBiteMenuOperationalItem {
  id: string;
  name: string;
  category: string;
  price: number;
  isAvailable: boolean;
  updatedAt: string | null;
}

export interface QBiteMenuOperationalSnapshot {
  totalItems: number;
  availableCount: number;
  unavailableCount: number;
  items: QBiteMenuOperationalItem[];
}

export interface QBiteQueueOperationalState {
  exists: boolean;
  dateKey: string;
  lastToken: number;
  updatedAt: string | null;
}

export interface QBiteOrderAggregates {
  dateKey: string;
  totalSampled: number;
  todayTotal: number;
  byStatus: {
    PLACED: number;
    ACCEPTED: number;
    PREPARING: number;
    READY: number;
    COMPLETED: number;
    CANCELLED: number;
    REJECTED: number;
  };
  activeKitchenQueueCount: number;
  scheduledCount: number;
  pendingPaymentCount: number;
  avgEstimatedWaitMin: number | null;
  latestOrderActivityAt: string | null;
}

export interface QBiteNotificationAggregates {
  totalSampled: number;
  unreadCount: number;
  readCount: number;
  readyAlertCount: number;
  statusUpdateCount: number;
  latestNotificationAt: string | null;
}

interface CachedAccessToken {
  accessToken: string;
  expiresAtMs: number;
}

const tokenCache = new Map<string, CachedAccessToken>();
const inFlightTokenRequests = new Map<string, Promise<string>>();

export function clearQBiteTokenCacheForTests(): void {
  tokenCache.clear();
  inFlightTokenRequests.clear();
}

export function getTodayIstDateKey(): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

function isPlaceholderValue(val?: string): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return /^(NOT_CONFIGURED|REPLACE_WITH_|YOUR_|MY_)/i.test(trimmed);
}

export function resolveQBiteFirebaseConfig(env?: WorkerEnv): QBiteFirebaseConfig | null {
  const projectId = env?.QBITE_FIREBASE_PROJECT_ID?.trim() || '';
  const databaseId = env?.QBITE_FIREBASE_DATABASE_ID?.trim() || '';
  const clientEmail = env?.QBITE_FIREBASE_CLIENT_EMAIL?.trim() || '';
  const privateKey = env?.QBITE_FIREBASE_PRIVATE_KEY?.trim() || '';

  if (
    isPlaceholderValue(projectId) ||
    isPlaceholderValue(databaseId) ||
    isPlaceholderValue(clientEmail) ||
    isPlaceholderValue(privateKey)
  ) {
    return null;
  }

  return {
    projectId,
    databaseId,
    clientEmail,
    privateKey,
  };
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
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  return toBase64Url(bytes);
}

function pemToPkcs8ArrayBuffer(rawPem: string): ArrayBuffer {
  const normalized = rawPem.replace(/\\n/g, '\n').trim();
  if (normalized.includes('BEGIN RSA PRIVATE KEY')) {
    throw new QBiteFirestoreError(
      'INVALID_CREDENTIALS',
      500,
      'Service account private key must be PKCS#8 format (BEGIN PRIVATE KEY).'
    );
  }
  const stripped = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');

  if (!stripped) {
    throw new QBiteFirestoreError(
      'INVALID_CREDENTIALS',
      500,
      'QBITE_FIREBASE_PRIVATE_KEY is empty or malformed.'
    );
  }

  let binary: string;
  try {
    binary = atob(stripped);
  } catch {
    throw new QBiteFirestoreError(
      'INVALID_CREDENTIALS',
      500,
      'QBITE_FIREBASE_PRIVATE_KEY is not valid base64 PEM data.'
    );
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function createSignedServiceAccountJwt(config: QBiteFirebaseConfig): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = encodeJsonBase64Url({ alg: 'RS256', typ: 'JWT' });
  const claims = encodeJsonBase64Url({
    iss: config.clientEmail,
    scope: DATASTORE_SCOPE,
    aud: OAUTH_TOKEN_ENDPOINT,
    iat: nowSec,
    exp: nowSec + 3600,
  });

  const unsignedToken = `${header}.${claims}`;
  const pkcs8Buffer = pemToPkcs8ArrayBuffer(config.privateKey);

  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      'pkcs8',
      pkcs8Buffer,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
  } catch {
    throw new QBiteFirestoreError(
      'INVALID_CREDENTIALS',
      500,
      'Failed to import QBite Firebase service-account private key with Web Crypto.'
    );
  }

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(unsignedToken)
  );
  return `${unsignedToken}.${toBase64Url(new Uint8Array(signature))}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new QBiteFirestoreError(
        'TIMEOUT',
        504,
        `Upstream request to Google/Firestore timed out after ${timeoutMs}ms.`
      );
    }
    throw new QBiteFirestoreError(
      'FIRESTORE_ERROR',
      502,
      'Network error communicating with Google OAuth/Firestore REST API.'
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function getFirestoreAccessToken(
  config: QBiteFirebaseConfig,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<string> {
  const cacheKey = `${config.projectId}|${config.databaseId}|${config.clientEmail}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - Date.now() > TOKEN_REFRESH_BUFFER_MS) {
    return cached.accessToken;
  }

  const existingInFlight = inFlightTokenRequests.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const promise = (async () => {
    const assertion = await createSignedServiceAccountJwt(config);
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });

    const response = await fetchWithTimeout(
      OAUTH_TOKEN_ENDPOINT,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      timeoutMs
    );

    if (!response.ok) {
      let reason = `HTTP ${response.status}`;
      try {
        const errBody = (await response.json()) as { error?: string; error_description?: string };
        if (errBody?.error) {
          reason = `${errBody.error}${errBody.error_description ? `: ${errBody.error_description}` : ''}`;
        }
      } catch {
        // Keep HTTP status reason
      }
      throw new QBiteFirestoreError(
        'AUTH_FAILED',
        response.status === 401 || response.status === 403 ? 502 : response.status,
        `Google OAuth2 service-account authentication failed (${reason}).`
      );
    }

    const tokenPayload = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!tokenPayload?.access_token) {
      throw new QBiteFirestoreError(
        'AUTH_FAILED',
        502,
        'Google OAuth2 response did not contain an access_token.'
      );
    }

    const expiresInSec = typeof tokenPayload.expires_in === 'number' ? tokenPayload.expires_in : 3600;
    tokenCache.set(cacheKey, {
      accessToken: tokenPayload.access_token,
      expiresAtMs: Date.now() + expiresInSec * 1000,
    });
    return tokenPayload.access_token;
  })();

  inFlightTokenRequests.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inFlightTokenRequests.delete(cacheKey);
  }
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

export class QBiteFirestoreClient {
  private readonly config: QBiteFirebaseConfig;
  private readonly timeoutMs: number;
  private readonly documentsBaseUrl: string;

  constructor(config: QBiteFirebaseConfig, timeoutMs = DEFAULT_TIMEOUT_MS) {
    this.config = config;
    this.timeoutMs = timeoutMs;
    this.documentsBaseUrl =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}` +
      `/databases/${encodeURIComponent(config.databaseId)}/documents`;
  }

  public get projectId(): string {
    return this.config.projectId;
  }

  public get databaseId(): string {
    return this.config.databaseId;
  }

  private async requestFirestore(
    pathAndQuery: string,
    init: RequestInit = { method: 'GET' }
  ): Promise<Response> {
    const token = await getFirestoreAccessToken(this.config, this.timeoutMs);
    const url = `${this.documentsBaseUrl}${pathAndQuery}`;
    const response = await fetchWithTimeout(
      url,
      {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...(init.headers || {}),
        },
      },
      this.timeoutMs
    );

    if (response.status === 401) {
      // Clear cached token on 401 in case it was revoked externally
      const cacheKey = `${this.config.projectId}|${this.config.databaseId}|${this.config.clientEmail}`;
      tokenCache.delete(cacheKey);
      throw new QBiteFirestoreError(
        'AUTH_FAILED',
        502,
        'Firestore rejected the service-account access token (HTTP 401).'
      );
    }

    if (response.status === 403) {
      throw new QBiteFirestoreError(
        'PERMISSION_DENIED',
        502,
        'Service account lacks Firestore read permission on the configured named database (HTTP 403).'
      );
    }

    return response;
  }

  public async getDocument(
    collectionName: string,
    docId: string,
    maskFields?: string[]
  ): Promise<{ id: string; data: Record<string, unknown>; updateTime?: string } | null> {
    const params = new URLSearchParams();
    if (maskFields && maskFields.length > 0) {
      for (const f of maskFields) {
        params.append('mask.fieldPaths', f);
      }
    }
    const qs = params.toString() ? `?${params.toString()}` : '';
    const response = await this.requestFirestore(
      `/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}${qs}`,
      { method: 'GET' }
    );

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new QBiteFirestoreError(
        'FIRESTORE_ERROR',
        502,
        `Firestore GET ${collectionName}/${docId} failed with HTTP ${response.status}.`
      );
    }

    const doc = (await response.json()) as FirestoreDocument;
    return {
      id: docIdFromName(doc.name),
      data: decodeFirestoreFields(doc.fields),
      updateTime: doc.updateTime,
    };
  }

  public async listDocuments(
    collectionName: string,
    opts?: { pageSize?: number; maskFields?: string[] }
  ): Promise<{ id: string; data: Record<string, unknown>; updateTime?: string }[]> {
    const params = new URLSearchParams();
    params.set('pageSize', String(opts?.pageSize ?? 100));
    if (opts?.maskFields && opts.maskFields.length > 0) {
      for (const f of opts.maskFields) {
        params.append('mask.fieldPaths', f);
      }
    }

    const response = await this.requestFirestore(
      `/${encodeURIComponent(collectionName)}?${params.toString()}`,
      { method: 'GET' }
    );

    if (!response.ok) {
      throw new QBiteFirestoreError(
        'FIRESTORE_ERROR',
        502,
        `Firestore list ${collectionName} failed with HTTP ${response.status}.`
      );
    }

    const body = (await response.json()) as { documents?: FirestoreDocument[] };
    const docs = Array.isArray(body.documents) ? body.documents : [];
    return docs.map((d) => ({
      id: docIdFromName(d.name),
      data: decodeFirestoreFields(d.fields),
      updateTime: d.updateTime,
    }));
  }

  public async runProjectedQuery(params: {
    collectionId: string;
    selectFields: string[];
    limit?: number;
  }): Promise<{ id: string; data: Record<string, unknown>; updateTime?: string }[]> {
    const structuredQuery = {
      from: [{ collectionId: params.collectionId }],
      select: {
        fields: params.selectFields.map((fieldPath) => ({ fieldPath })),
      },
      limit: params.limit ?? 200,
    };

    const response = await this.requestFirestore(':runQuery', {
      method: 'POST',
      body: JSON.stringify({ structuredQuery }),
    });

    if (!response.ok) {
      throw new QBiteFirestoreError(
        'FIRESTORE_ERROR',
        502,
        `Firestore runQuery on ${params.collectionId} failed with HTTP ${response.status}.`
      );
    }

    const rows = (await response.json()) as { document?: FirestoreDocument }[];
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => Boolean(r?.document))
      .map((r) => ({
        id: docIdFromName(r.document!.name),
        data: decodeFirestoreFields(r.document!.fields),
        updateTime: r.document!.updateTime,
      }));
  }

  public async testConnection(): Promise<{ latencyMs: number; settingsExists: boolean; foodsReachable: boolean }> {
    const started = Date.now();
    const [settingsDoc, foodsSample] = await Promise.all([
      this.getDocument('settings', 'main', ['status', 'operatingHours', 'updatedAt']),
      this.listDocuments('foods', { pageSize: 1, maskFields: ['isAvailable'] }),
    ]);
    return {
      latencyMs: Math.max(1, Date.now() - started),
      settingsExists: Boolean(settingsDoc),
      foodsReachable: Array.isArray(foodsSample),
    };
  }

  public async readCanteenSettings(): Promise<QBiteCanteenSettingsSnapshot> {
    const doc = await this.getDocument('settings', 'main', [
      'status',
      'operatingHours',
      'schedulingEnabled',
      'maxOrdersPerSlot',
      'kitchenLeadTimeMinutes',
      'updatedAt',
    ]);

    if (!doc) {
      return {
        exists: false,
        status: 'UNKNOWN',
        operatingHours: null,
        schedulingEnabled: null,
        maxOrdersPerSlot: null,
        kitchenLeadTimeMinutes: null,
        updatedAt: null,
      };
    }

    const rawStatus = String(doc.data.status || '').toUpperCase();
    const status =
      rawStatus === 'OPEN' || rawStatus === 'BUSY' || rawStatus === 'PAUSED' || rawStatus === 'CLOSED'
        ? rawStatus
        : 'UNKNOWN';

    return {
      exists: true,
      status,
      operatingHours: typeof doc.data.operatingHours === 'string' ? doc.data.operatingHours : null,
      schedulingEnabled: typeof doc.data.schedulingEnabled === 'boolean' ? doc.data.schedulingEnabled : null,
      maxOrdersPerSlot: typeof doc.data.maxOrdersPerSlot === 'number' ? doc.data.maxOrdersPerSlot : null,
      kitchenLeadTimeMinutes:
        typeof doc.data.kitchenLeadTimeMinutes === 'number' ? doc.data.kitchenLeadTimeMinutes : null,
      updatedAt:
        typeof doc.data.updatedAt === 'string'
          ? doc.data.updatedAt
          : doc.updateTime || null,
    };
  }

  public async readMenuOperationalSnapshot(): Promise<QBiteMenuOperationalSnapshot> {
    const docs = await this.listDocuments('foods', {
      pageSize: 150,
      maskFields: ['id', 'name', 'category', 'price', 'isAvailable', 'updatedAt'],
    });

    const items: QBiteMenuOperationalItem[] = docs.map((d) => ({
      id: typeof d.data.id === 'string' && d.data.id ? d.data.id : d.id,
      name: typeof d.data.name === 'string' ? d.data.name : d.id,
      category: typeof d.data.category === 'string' ? d.data.category : 'Uncategorized',
      price: typeof d.data.price === 'number' ? d.data.price : 0,
      isAvailable: typeof d.data.isAvailable === 'boolean' ? d.data.isAvailable : true,
      updatedAt:
        typeof d.data.updatedAt === 'string' ? d.data.updatedAt : d.updateTime || null,
    }));

    const availableCount = items.filter((i) => i.isAvailable).length;
    return {
      totalItems: items.length,
      availableCount,
      unavailableCount: items.length - availableCount,
      items,
    };
  }

  public async readQueueOperationalState(dateKey = getTodayIstDateKey()): Promise<QBiteQueueOperationalState> {
    const doc = await this.getDocument('queue', dateKey, ['id', 'dateKey', 'lastToken', 'updatedAt']);
    if (!doc) {
      return {
        exists: false,
        dateKey,
        lastToken: 0,
        updatedAt: null,
      };
    }

    return {
      exists: true,
      dateKey: typeof doc.data.dateKey === 'string' ? doc.data.dateKey : dateKey,
      lastToken: typeof doc.data.lastToken === 'number' ? doc.data.lastToken : 0,
      updatedAt:
        typeof doc.data.updatedAt === 'string' ? doc.data.updatedAt : doc.updateTime || null,
    };
  }

  public async readOrderStatusAggregates(dateKey = getTodayIstDateKey()): Promise<QBiteOrderAggregates> {
    // Strictly select non-PII operational fields only — never fetch userId, studentUid, userName, userEmail, or notes.
    const docs = await this.runProjectedQuery({
      collectionId: 'orders',
      selectFields: [
        'status',
        'orderType',
        'dateKey',
        'paymentStatus',
        'estimatedWaitMin',
        'createdAt',
        'lastStatusChangedAt',
      ],
      limit: 200,
    });

    const byStatus = {
      PLACED: 0,
      ACCEPTED: 0,
      PREPARING: 0,
      READY: 0,
      COMPLETED: 0,
      CANCELLED: 0,
      REJECTED: 0,
    };

    let todayTotal = 0;
    let scheduledCount = 0;
    let pendingPaymentCount = 0;
    let waitSum = 0;
    let waitCount = 0;
    let latestOrderActivityAt: string | null = null;

    for (const d of docs) {
      const status = String(d.data.status || '').toUpperCase() as keyof typeof byStatus;
      if (status in byStatus) {
        byStatus[status] += 1;
      }
      if (d.data.dateKey === dateKey) {
        todayTotal += 1;
      }
      if (d.data.orderType === 'scheduled') {
        scheduledCount += 1;
      }
      if (d.data.paymentStatus === 'PENDING' && status !== 'CANCELLED' && status !== 'REJECTED') {
        pendingPaymentCount += 1;
      }
      if (typeof d.data.estimatedWaitMin === 'number' && Number.isFinite(d.data.estimatedWaitMin)) {
        waitSum += d.data.estimatedWaitMin;
        waitCount += 1;
      }
      const ts =
        (typeof d.data.lastStatusChangedAt === 'string' && d.data.lastStatusChangedAt) ||
        (typeof d.data.createdAt === 'string' && d.data.createdAt) ||
        null;
      if (ts && (!latestOrderActivityAt || ts > latestOrderActivityAt)) {
        latestOrderActivityAt = ts;
      }
    }

    return {
      dateKey,
      totalSampled: docs.length,
      todayTotal,
      byStatus,
      activeKitchenQueueCount: byStatus.PLACED + byStatus.ACCEPTED + byStatus.PREPARING,
      scheduledCount,
      pendingPaymentCount,
      avgEstimatedWaitMin: waitCount > 0 ? Math.round(waitSum / waitCount) : null,
      latestOrderActivityAt,
    };
  }

  public async readNotificationAggregates(): Promise<QBiteNotificationAggregates> {
    // Strictly select non-PII operational fields only — never fetch userId, orderId, title, or message.
    const docs = await this.runProjectedQuery({
      collectionId: 'notifications',
      selectFields: ['type', 'read', 'createdAt'],
      limit: 200,
    });

    let unreadCount = 0;
    let readCount = 0;
    let readyAlertCount = 0;
    let statusUpdateCount = 0;
    let latestNotificationAt: string | null = null;

    for (const d of docs) {
      if (d.data.read === true) readCount += 1;
      else unreadCount += 1;

      const notifType = String(d.data.type || '').toUpperCase();
      if (notifType === 'READY_ALERT') readyAlertCount += 1;
      if (notifType === 'STATUS_UPDATE') statusUpdateCount += 1;

      if (typeof d.data.createdAt === 'string') {
        if (!latestNotificationAt || d.data.createdAt > latestNotificationAt) {
          latestNotificationAt = d.data.createdAt;
        }
      }
    }

    return {
      totalSampled: docs.length,
      unreadCount,
      readCount,
      readyAlertCount,
      statusUpdateCount,
      latestNotificationAt,
    };
  }
}
