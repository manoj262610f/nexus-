import { diagnoseFirebaseIdTokenClaims, type FirebaseIdTokenClaimDiagnostic } from './tokenClaimsDiagnostic';
import { getDefaultWorkspaceId } from './workspaceService';

export type FirestoreDiagnosticCategory =
  | 'ok'
  | 'missing-document'
  | 'unauthenticated'
  | 'permission-denied'
  | 'database-not-found'
  | 'offline'
  | 'error';

export interface FirestoreProbeResult {
  id: 'connection_probe' | 'user_profile' | 'default_workspace' | 'nexus_incidents';
  path: string;
  operation: 'GET' | 'LIST';
  status: FirestoreDiagnosticCategory;
  exists: boolean | null;
  recordCount?: number;
  latencyMs: number;
  detail: string;
  code?: string;
}

export interface FirestoreAuthDiagnosticState {
  signedIn: boolean;
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  providerIds: string[];
}

export interface FirestoreReadinessReport {
  checkedAt: string;
  projectId: string;
  databaseId: string;
  overallStatus: FirestoreDiagnosticCategory;
  readOnlyGuarantee: true;
  auth: FirestoreAuthDiagnosticState;
  tokenClaims?: FirebaseIdTokenClaimDiagnostic | null;
  probes: FirestoreProbeResult[];
  summary: string;
}

export interface DiagnosticUserLike {
  uid: string;
  email?: string | null;
  emailVerified?: boolean;
  providerData?: Array<{ providerId?: string | null }>;
}

export interface ReadOnlyProbeAdapter {
  getDocFromServer: (collectionName: string, docId: string) => Promise<{ exists: boolean }>;
  listLimitOneFromServer: (collectionName: string) => Promise<{ count: number }>;
}

export function classifyFirestoreDiagnosticError(
  error: unknown,
  context: { isAuthenticated: boolean; emailVerified?: boolean; targetPath?: string }
): {
  status: Exclude<FirestoreDiagnosticCategory, 'ok'>;
  code?: string;
  detail: string;
} {
  const errObj = error && typeof error === 'object' ? (error as { code?: unknown; message?: unknown }) : null;
  const rawCode = typeof errObj?.code === 'string' ? errObj.code.trim().toLowerCase() : '';
  const message =
    typeof errObj?.message === 'string'
      ? errObj.message
      : error instanceof Error
        ? error.message
        : String(error);

  const isDocLevelNotFound =
    /\bdocument\b.*\bnot found\b/i.test(message) && !/\bdatabase\b/i.test(message);
  const isDatabaseNotFound =
    !isDocLevelNotFound &&
    (rawCode === 'not-found' ||
      rawCode === 'firestore/not-found' ||
      /database\s+['"]?[^'"]+['"]?\s+(not found|does not exist)/i.test(message) ||
      (/not_found/i.test(message) && /databases\//i.test(message)));

  if (isDatabaseNotFound) {
    return {
      status: 'database-not-found',
      code: rawCode || 'not-found',
      detail: `Configured Firestore database was not found: ${message}`,
    };
  }

  if (isDocLevelNotFound) {
    return {
      status: 'missing-document',
      code: rawCode || 'not-found',
      detail: `Document does not exist at ${context.targetPath || 'target path'} (database reachable and rules allowed check).`,
    };
  }

  const isOffline =
    rawCode === 'unavailable' ||
    rawCode === 'firestore/unavailable' ||
    /the client is offline|client is offline|network request failed|failed to fetch/i.test(message);

  if (isOffline) {
    return {
      status: 'offline',
      code: rawCode || 'unavailable',
      detail: `Firestore client is offline or unreachable: ${message}`,
    };
  }

  const isExplicitAuthError =
    rawCode === 'unauthenticated' ||
    rawCode === 'firestore/unauthenticated' ||
    rawCode.startsWith('auth/') ||
    /unauthenticated|invalid authentication credentials|request had invalid authentication/i.test(message);

  if (isExplicitAuthError) {
    return {
      status: 'unauthenticated',
      code: rawCode || 'unauthenticated',
      detail: `Authentication required before accessing Cloud Firestore: ${message}`,
    };
  }

  const isPermissionDenied =
    rawCode === 'permission-denied' ||
    rawCode === 'firestore/permission-denied' ||
    /permission_denied|missing or insufficient permissions/i.test(message);

  if (isPermissionDenied) {
    if (!context.isAuthenticated) {
      return {
        status: 'unauthenticated',
        code: rawCode || 'permission-denied',
        detail:
          'Database responded, but request is unauthenticated (Firestore security rules rejected anonymous/unauthenticated read).',
      };
    }

    if (context.emailVerified === false) {
      return {
        status: 'permission-denied',
        code: rawCode || 'permission-denied',
        detail: `Permission denied for ${context.targetPath || 'path'}: signed-in account email is not verified (rules require email_verified == true).`,
      };
    }

    return {
      status: 'permission-denied',
      code: rawCode || 'permission-denied',
      detail: `Permission denied by Firestore security rules on ${context.targetPath || 'target path'}: ${message}`,
    };
  }

  return {
    status: 'error',
    code: rawCode || undefined,
    detail: message || 'Unknown Firestore diagnostic error.',
  };
}

export async function runReadOnlyFirestoreDiagnostic(params: {
  projectId: string;
  databaseId: string;
  currentUser: DiagnosticUserLike | null;
  idToken?: string | null;
  adapter: ReadOnlyProbeAdapter;
}): Promise<FirestoreReadinessReport> {
  const { projectId, databaseId, currentUser, idToken, adapter } = params;
  const checkedAt = new Date().toISOString();
  const isAuthenticated = Boolean(currentUser?.uid);
  const tokenClaims = idToken
    ? diagnoseFirebaseIdTokenClaims(idToken, { expectedProjectId: projectId })
    : null;

  const authState: FirestoreAuthDiagnosticState = {
    signedIn: isAuthenticated,
    uid: currentUser?.uid ?? null,
    email: currentUser?.email ?? null,
    emailVerified: Boolean(currentUser?.emailVerified),
    providerIds:
      currentUser?.providerData
        ?.map((p) => p.providerId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0) ?? [],
  };

  const runDocProbe = async (
    id: 'connection_probe' | 'user_profile' | 'default_workspace',
    collectionName: string,
    docId: string
  ): Promise<FirestoreProbeResult> => {
    const path = `${collectionName}/${docId}`;
    const start = Date.now();
    try {
      const res = await adapter.getDocFromServer(collectionName, docId);
      const latencyMs = Date.now() - start;
      if (res.exists) {
        return {
          id,
          path,
          operation: 'GET',
          status: 'ok',
          exists: true,
          latencyMs,
          detail: `Document ${path} exists and is readable from server.`,
        };
      }
      return {
        id,
        path,
        operation: 'GET',
        status: 'missing-document',
        exists: false,
        latencyMs,
        detail: `Database reachable and read allowed; document ${path} does not exist (no document created).`,
      };
    } catch (error) {
      const latencyMs = Date.now() - start;
      const classified = classifyFirestoreDiagnosticError(error, {
        isAuthenticated,
        emailVerified: authState.emailVerified,
        targetPath: path,
      });
      return {
        id,
        path,
        operation: 'GET',
        status: classified.status,
        exists: classified.status === 'missing-document' ? false : null,
        latencyMs,
        detail: classified.detail,
        code: classified.code,
      };
    }
  };

  const runListProbe = async (): Promise<FirestoreProbeResult> => {
    const path = 'nexus_incidents';
    const start = Date.now();
    try {
      const res = await adapter.listLimitOneFromServer(path);
      const latencyMs = Date.now() - start;
      if (res.count > 0) {
        return {
          id: 'nexus_incidents',
          path,
          operation: 'LIST',
          status: 'ok',
          exists: true,
          recordCount: res.count,
          latencyMs,
          detail: `Collection ${path} reachable and readable (sampled ${res.count} doc via limit(1)).`,
        };
      }
      return {
        id: 'nexus_incidents',
        path,
        operation: 'LIST',
        status: 'missing-document',
        exists: false,
        recordCount: 0,
        latencyMs,
        detail: `Collection ${path} reachable and list rule allowed; 0 documents returned.`,
      };
    } catch (error) {
      const latencyMs = Date.now() - start;
      const classified = classifyFirestoreDiagnosticError(error, {
        isAuthenticated,
        emailVerified: authState.emailVerified,
        targetPath: path,
      });
      return {
        id: 'nexus_incidents',
        path,
        operation: 'LIST',
        status: classified.status,
        exists: null,
        latencyMs,
        detail: classified.detail,
        code: classified.code,
      };
    }
  };

  if (!currentUser?.uid) {
    const connProbe = await runDocProbe('connection_probe', 'test', 'connection');
    const overallStatus: FirestoreDiagnosticCategory =
      connProbe.status === 'database-not-found' ||
      connProbe.status === 'offline' ||
      connProbe.status === 'error'
        ? connProbe.status
        : 'unauthenticated';

    const summary =
      overallStatus === 'database-not-found'
        ? `Database '${databaseId}' was not found in project '${projectId}'.`
        : overallStatus === 'offline'
          ? `Unable to reach Cloud Firestore database '${databaseId}' (client offline).`
          : `Database '${databaseId}' responded, but no Firebase Auth session is signed in. Sign in to run authenticated read-only checks.`;

    return {
      checkedAt,
      projectId,
      databaseId,
      overallStatus,
      readOnlyGuarantee: true,
      auth: authState,
      probes: [connProbe],
      summary,
    };
  }

  const workspaceId = getDefaultWorkspaceId(currentUser.uid);
  const probes = await Promise.all([
    runDocProbe('connection_probe', 'test', 'connection'),
    runDocProbe('user_profile', 'users', currentUser.uid),
    runDocProbe('default_workspace', 'workspaces', workspaceId),
    runListProbe(),
  ]);

  let overallStatus: FirestoreDiagnosticCategory = 'missing-document';
  if (probes.some((p) => p.status === 'database-not-found')) {
    overallStatus = 'database-not-found';
  } else if (probes.some((p) => p.status === 'offline')) {
    overallStatus = 'offline';
  } else if (probes.some((p) => p.status === 'unauthenticated')) {
    overallStatus = 'unauthenticated';
  } else if (probes.some((p) => p.status === 'error')) {
    overallStatus = 'error';
  } else {
    const incidentProbe = probes.find((p) => p.id === 'nexus_incidents');
    const profileProbe = probes.find((p) => p.id === 'user_profile');
    const connProbe = probes.find((p) => p.id === 'connection_probe');

    if (
      connProbe?.status === 'permission-denied' ||
      profileProbe?.status === 'permission-denied' ||
      incidentProbe?.status === 'permission-denied'
    ) {
      overallStatus = 'permission-denied';
    } else if (probes.some((p) => p.status === 'ok')) {
      overallStatus = 'ok';
    } else {
      overallStatus = 'missing-document';
    }
  }

  const summaryByStatus: Record<FirestoreDiagnosticCategory, string> = {
    ok: `Authenticated user (${authState.email || authState.uid}) verified read-only access to '${databaseId}'.`,
    'missing-document': `Database '${databaseId}' is reachable and rules permit access for ${authState.email || authState.uid}, though probed documents do not exist yet.`,
    unauthenticated: `Firebase Authentication credentials were rejected or missing for '${databaseId}'.`,
    'permission-denied': `Database '${databaseId}' is reachable, but Firestore security rules denied one or more authenticated reads (check admin allowlist, email verification, or deployed rules).`,
    'database-not-found': `Named Firestore database '${databaseId}' was not found in project '${projectId}'.`,
    offline: `Client appears offline or unable to reach Cloud Firestore endpoint for '${databaseId}'.`,
    error: `Unexpected error during read-only Firestore diagnostic for '${databaseId}'.`,
  };

  return {
    checkedAt,
    projectId,
    databaseId,
    overallStatus,
    readOnlyGuarantee: true,
    auth: authState,
    tokenClaims,
    probes,
    summary: summaryByStatus[overallStatus],
  };
}
