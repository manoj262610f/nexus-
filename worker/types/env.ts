export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: AssetsBinding;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  ENVIRONMENT?: string;
  STORAGE_MODE?: string;
  NEXUS_FIREBASE_PROJECT_ID?: string;
  NEXUS_FIREBASE_DATABASE_ID?: string;
  NEXUS_FIREBASE_CLIENT_EMAIL?: string;
  NEXUS_FIREBASE_PRIVATE_KEY?: string;
  QBITE_API_BASE_URL?: string;
  QBITE_FIREBASE_PROJECT_ID?: string;
  QBITE_FIREBASE_DATABASE_ID?: string;
  QBITE_FIREBASE_CLIENT_EMAIL?: string;
  QBITE_FIREBASE_PRIVATE_KEY?: string;
  QBITE_EVENT_INGEST_SECRET?: string;
  QBITE_ALLOWED_ORIGINS?: string;
  NEXUS_OPS_TOKEN?: string;
  NEXUS_ADMIN_EMAILS?: string;
  NEXUS_ALLOWED_ORIGINS?: string;
  QBITE_RATE_LIMIT_IP_MAX?: string;
  QBITE_RATE_LIMIT_USER_MAX?: string;
}
