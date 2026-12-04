export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<T[]>;
}

export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  DB?: D1Database;
  ASSETS?: AssetsBinding;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  ENVIRONMENT?: string;
  STORAGE_MODE?: string;
  QBITE_API_BASE_URL?: string;
  QBITE_FIREBASE_PROJECT_ID?: string;
  QBITE_FIREBASE_DATABASE_ID?: string;
  QBITE_FIREBASE_CLIENT_EMAIL?: string;
  QBITE_FIREBASE_PRIVATE_KEY?: string;
  QBITE_EVENT_INGEST_SECRET?: string;
  QBITE_ALLOWED_ORIGINS?: string;
  NEXUS_OPS_TOKEN?: string;
  NEXUS_ADMIN_EMAILS?: string;
  QBITE_RATE_LIMIT_IP_MAX?: string;
  QBITE_RATE_LIMIT_USER_MAX?: string;
}
