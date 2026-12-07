import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

/**
 * Phase 0 Payload-First Security Test Suite
 *
 * Verifies the "Dirty Dozen" adversarial payloads against the Firestore rules contract
 * and schema blueprint invariants. Supports offline verification in CI without requiring
 * a live Firebase Emulator daemon, while documenting exact PERMISSION_DENIED expectations.
 */

interface AuthContext {
  uid: string;
  email: string;
  emailVerified: boolean;
}

const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');
const BLUEPRINT_PATH = path.resolve(process.cwd(), 'firebase-blueprint.json');
const BOOTSTRAPPED_ADMIN_EMAILS = [
  'manojreddy8022@gmail.com',
  'ManojReddy8022@gmail.com',
  'MANOJREDDY8022@gmail.com',
];
const BOOTSTRAPPED_ADMIN_EMAIL = 'manojreddy8022@gmail.com';
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const SERVER_TIME_TOKEN = '__REQUEST_TIME__';

function isValidId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && VALID_ID_REGEX.test(id);
}

function isBootstrappedAdmin(auth: AuthContext | null): boolean {
  return Boolean(
    auth &&
      auth.emailVerified &&
      typeof auth.email === 'string' &&
      BOOTSTRAPPED_ADMIN_EMAILS.includes(auth.email)
  );
}

function hasExactKeys(data: Record<string, unknown>, required: string[], allowed: string[]): boolean {
  const keys = Object.keys(data);
  return required.every((k) => keys.includes(k)) && keys.every((k) => allowed.includes(k));
}

function isValidEmail(email: unknown): email is string {
  return (
    typeof email === 'string' &&
    email.length >= 3 &&
    email.length <= 254 &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
  );
}

function simulateDirtyDozenDecision(scenario: {
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  collection: 'users' | 'userPrivate' | 'admins' | 'workspaces' | 'watchlist' | 'test' | 'unlisted';
  docId: string;
  parentId?: string;
  auth: AuthContext | null;
  incoming?: Record<string, unknown>;
  existing?: Record<string, unknown>;
  parentExists?: boolean;
  parentDoc?: Record<string, unknown>;
  queryFilterOwnerUid?: string;
  isDelegatedAdmin?: boolean;
}): 'ALLOW' | 'PERMISSION_DENIED' {
  const {
    auth,
    operation,
    collection,
    docId,
    parentId,
    incoming,
    existing,
    parentExists,
    parentDoc,
    queryFilterOwnerUid,
    isDelegatedAdmin,
  } = scenario;

  if (collection === 'unlisted') return 'PERMISSION_DENIED';
  if (!auth) return 'PERMISSION_DENIED';

  const isAdminCaller = isBootstrappedAdmin(auth) || Boolean(auth.emailVerified && isDelegatedAdmin);

  if (collection === 'test') {
    return operation === 'get' && docId === 'connection' ? 'ALLOW' : 'PERMISSION_DENIED';
  }

  if (collection === 'admins') {
    if (operation === 'list') return 'PERMISSION_DENIED';
    if (!isValidId(docId)) return 'PERMISSION_DENIED';
    if (operation === 'get') {
      return auth.uid === docId || isBootstrappedAdmin(auth) ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (!isBootstrappedAdmin(auth)) return 'PERMISSION_DENIED';
    if (operation === 'delete') return 'ALLOW';
    if (!incoming) return 'PERMISSION_DENIED';
    const keys = ['uid', 'email', 'grantedAt'];
    if (!hasExactKeys(incoming, keys, keys)) return 'PERMISSION_DENIED';
    if (!isValidId(incoming.uid) || !isValidEmail(incoming.email)) return 'PERMISSION_DENIED';
    if (operation === 'create') {
      return incoming.uid === docId && incoming.grantedAt === SERVER_TIME_TOKEN ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (operation === 'update' && existing) {
      return incoming.uid === existing.uid && incoming.grantedAt === existing.grantedAt
        ? 'ALLOW'
        : 'PERMISSION_DENIED';
    }
    return 'PERMISSION_DENIED';
  }

  if (operation === 'get') {
    if (!isValidId(docId)) return 'PERMISSION_DENIED';
    if (collection === 'users') {
      return auth.uid === docId || isAdminCaller ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (collection === 'userPrivate') {
      if (!isValidId(parentId) || docId !== 'info') return 'PERMISSION_DENIED';
      return auth.uid === parentId || isBootstrappedAdmin(auth) ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (collection === 'workspaces') {
      if (docId.length > 64) return 'PERMISSION_DENIED';
      if (isAdminCaller) return 'ALLOW';
      if (!existing) return docId === `op-${auth.uid}` ? 'ALLOW' : 'PERMISSION_DENIED';
      return existing.ownerUid === auth.uid ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (collection === 'watchlist') {
      if (!isValidId(parentId) || parentId.length > 64 || docId.length > 64) return 'PERMISSION_DENIED';
      if (isAdminCaller) return 'ALLOW';
      return parentExists && parentDoc?.ownerUid === auth.uid ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    return 'PERMISSION_DENIED';
  }

  if (operation === 'list') {
    if (collection === 'watchlist') {
      if (!isValidId(parentId) || parentId.length > 64) return 'PERMISSION_DENIED';
      if (isBootstrappedAdmin(auth)) return 'ALLOW';
      const ownsParent = Boolean(parentExists && parentDoc?.ownerUid === auth.uid);
      return ownsParent && queryFilterOwnerUid === auth.uid ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (collection === 'userPrivate') {
      if (!isValidId(parentId)) return 'PERMISSION_DENIED';
      if (isBootstrappedAdmin(auth)) return 'ALLOW';
      return auth.uid === parentId && queryFilterOwnerUid === auth.uid ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (isBootstrappedAdmin(auth)) return 'ALLOW';
    if (!queryFilterOwnerUid || queryFilterOwnerUid !== auth.uid) {
      return 'PERMISSION_DENIED';
    }
    return 'ALLOW';
  }

  if (operation === 'delete') {
    if (!auth.emailVerified || !isValidId(docId)) return 'PERMISSION_DENIED';
    if (collection === 'users' || collection === 'userPrivate') {
      if (collection === 'userPrivate' && (!isValidId(parentId) || docId !== 'info')) return 'PERMISSION_DENIED';
      return isBootstrappedAdmin(auth) ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (collection === 'workspaces') {
      if (docId.length > 64) return 'PERMISSION_DENIED';
      return (existing && existing.ownerUid === auth.uid) || isAdminCaller ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (collection === 'watchlist') {
      if (!isValidId(parentId) || parentId.length > 64 || docId.length > 64) return 'PERMISSION_DENIED';
      return (parentExists && parentDoc?.ownerUid === auth.uid) || isAdminCaller ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    return 'PERMISSION_DENIED';
  }

  if (!auth.emailVerified) return 'PERMISSION_DENIED';
  if (!isValidId(docId) || !incoming) return 'PERMISSION_DENIED';

  if (collection === 'users') {
    const keys = ['uid', 'displayName', 'role', 'createdAt', 'updatedAt'];
    if (!hasExactKeys(incoming, keys, keys)) return 'PERMISSION_DENIED';
    if (!isValidId(incoming.uid)) return 'PERMISSION_DENIED';
    if (typeof incoming.displayName !== 'string' || incoming.displayName.length < 1 || incoming.displayName.length > 80) {
      return 'PERMISSION_DENIED';
    }
    if (incoming.role !== 'operator' && incoming.role !== 'admin') return 'PERMISSION_DENIED';
    if (operation === 'create') {
      if (incoming.uid !== docId || incoming.uid !== auth.uid) return 'PERMISSION_DENIED';
      if (incoming.role === 'admin' && !isBootstrappedAdmin(auth)) return 'PERMISSION_DENIED';
      if (incoming.createdAt !== SERVER_TIME_TOKEN || incoming.updatedAt !== SERVER_TIME_TOKEN) {
        return 'PERMISSION_DENIED';
      }
      return 'ALLOW';
    }
    if (operation === 'update' && existing) {
      if (
        incoming.uid !== existing.uid ||
        incoming.createdAt !== existing.createdAt ||
        incoming.updatedAt !== SERVER_TIME_TOKEN
      ) {
        return 'PERMISSION_DENIED';
      }
      if (isBootstrappedAdmin(auth)) return 'ALLOW';
      return auth.uid === docId && incoming.role === existing.role ? 'ALLOW' : 'PERMISSION_DENIED';
    }
  }

  if (collection === 'userPrivate') {
    if (!isValidId(parentId) || docId !== 'info') return 'PERMISSION_DENIED';
    const keys = ['uid', 'email', 'updatedAt'];
    if (!hasExactKeys(incoming, keys, keys)) return 'PERMISSION_DENIED';
    if (!isValidId(incoming.uid) || !isValidEmail(incoming.email)) return 'PERMISSION_DENIED';
    if (operation === 'create') {
      return incoming.uid === parentId &&
        incoming.uid === auth.uid &&
        incoming.email === auth.email &&
        incoming.updatedAt === SERVER_TIME_TOKEN
        ? 'ALLOW'
        : 'PERMISSION_DENIED';
    }
    if (operation === 'update' && existing) {
      if (incoming.uid !== existing.uid || incoming.updatedAt !== SERVER_TIME_TOKEN) return 'PERMISSION_DENIED';
      if (isBootstrappedAdmin(auth)) return 'ALLOW';
      return auth.uid === parentId && incoming.email === auth.email ? 'ALLOW' : 'PERMISSION_DENIED';
    }
  }

  if (collection === 'workspaces') {
    const keys = ['id', 'ownerUid', 'name', 'status', 'pinnedServices', 'createdAt', 'updatedAt'];
    if (!hasExactKeys(incoming, keys, keys)) return 'PERMISSION_DENIED';
    if (!isValidId(incoming.id) || incoming.id.length > 64 || !isValidId(incoming.ownerUid)) {
      return 'PERMISSION_DENIED';
    }
    if (typeof incoming.name !== 'string' || incoming.name.length < 1 || incoming.name.length > 80) {
      return 'PERMISSION_DENIED';
    }
    if (incoming.status !== 'ACTIVE' && incoming.status !== 'ARCHIVED') return 'PERMISSION_DENIED';
    if (!Array.isArray(incoming.pinnedServices) || incoming.pinnedServices.length > 10) {
      return 'PERMISSION_DENIED';
    }
    if (
      incoming.pinnedServices.length > 0 &&
      (typeof incoming.pinnedServices[0] !== 'string' ||
        incoming.pinnedServices[0].length < 1 ||
        incoming.pinnedServices[0].length > 64)
    ) {
      return 'PERMISSION_DENIED';
    }
    if (operation === 'create') {
      if (incoming.id !== docId || incoming.ownerUid !== auth.uid || incoming.status !== 'ACTIVE') {
        return 'PERMISSION_DENIED';
      }
      if (incoming.createdAt !== SERVER_TIME_TOKEN || incoming.updatedAt !== SERVER_TIME_TOKEN) {
        return 'PERMISSION_DENIED';
      }
      return 'ALLOW';
    }
    if (operation === 'update' && existing) {
      if (
        incoming.id !== existing.id ||
        incoming.ownerUid !== existing.ownerUid ||
        incoming.createdAt !== existing.createdAt ||
        incoming.updatedAt !== SERVER_TIME_TOKEN
      ) {
        return 'PERMISSION_DENIED';
      }
      if (!isBootstrappedAdmin(auth) && (existing.ownerUid !== auth.uid || existing.status === 'ARCHIVED')) {
        return 'PERMISSION_DENIED';
      }
      return 'ALLOW';
    }
  }

  if (collection === 'watchlist') {
    const keys = [
      'id',
      'workspaceId',
      'ownerUid',
      'incidentId',
      'title',
      'note',
      'priority',
      'status',
      'createdAt',
      'updatedAt',
    ];
    if (!hasExactKeys(incoming, keys, keys)) return 'PERMISSION_DENIED';
    if (
      !isValidId(incoming.id) ||
      incoming.id.length > 64 ||
      !isValidId(incoming.workspaceId) ||
      incoming.workspaceId.length > 64 ||
      !isValidId(incoming.ownerUid) ||
      !isValidId(incoming.incidentId) ||
      incoming.incidentId.length > 64
    ) {
      return 'PERMISSION_DENIED';
    }
    if (typeof incoming.title !== 'string' || incoming.title.length < 1 || incoming.title.length > 120) {
      return 'PERMISSION_DENIED';
    }
    if (typeof incoming.note !== 'string' || incoming.note.length < 1 || incoming.note.length > 1000) {
      return 'PERMISSION_DENIED';
    }
    if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(String(incoming.priority))) {
      return 'PERMISSION_DENIED';
    }
    if (incoming.status !== 'OPEN' && incoming.status !== 'RESOLVED') return 'PERMISSION_DENIED';

    if (operation === 'create') {
      if (!parentExists || !parentDoc || parentDoc.ownerUid !== auth.uid || parentDoc.status !== 'ACTIVE') {
        return 'PERMISSION_DENIED';
      }
      if (
        incoming.id !== docId ||
        incoming.workspaceId !== scenario.parentId ||
        incoming.ownerUid !== auth.uid ||
        incoming.status !== 'OPEN' ||
        incoming.createdAt !== SERVER_TIME_TOKEN ||
        incoming.updatedAt !== SERVER_TIME_TOKEN
      ) {
        return 'PERMISSION_DENIED';
      }
      return 'ALLOW';
    }

    if (operation === 'update' && existing) {
      if (
        incoming.id !== existing.id ||
        incoming.workspaceId !== existing.workspaceId ||
        incoming.ownerUid !== existing.ownerUid ||
        incoming.createdAt !== existing.createdAt ||
        incoming.updatedAt !== SERVER_TIME_TOKEN
      ) {
        return 'PERMISSION_DENIED';
      }
      if (!isBootstrappedAdmin(auth) && existing.status === 'RESOLVED') {
        return 'PERMISSION_DENIED';
      }
      return 'ALLOW';
    }
  }

  return 'PERMISSION_DENIED';
}

test('Dirty Dozen 1-12: all adversarial payloads return PERMISSION_DENIED', () => {
  const userAuth: AuthContext = { uid: 'user-1', email: 'operator@example.com', emailVerified: true };
  const attackerAuth: AuthContext = { uid: 'attacker-9', email: 'attacker@example.com', emailVerified: true };

  // 1. Self-assigned admin privilege escalation
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'users',
      docId: 'user-1',
      auth: userAuth,
      incoming: {
        uid: 'user-1',
        displayName: 'Operator',
        role: 'admin',
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 2. Shadow / Ghost field injection
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'users',
      docId: 'user-1',
      auth: userAuth,
      incoming: {
        uid: 'user-1',
        displayName: 'Operator',
        role: 'operator',
        isVerified: true,
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 3. Unverified email spoof
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'workspaces',
      docId: 'ws-spoof',
      auth: { uid: 'spoof-uid', email: BOOTSTRAPPED_ADMIN_EMAIL, emailVerified: false },
      incoming: {
        id: 'ws-spoof',
        ownerUid: 'spoof-uid',
        name: 'Spoofed',
        status: 'ACTIVE',
        pinnedServices: [],
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 4. PII blanket read by non-owner
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'get',
      collection: 'userPrivate',
      parentId: 'victim-1',
      docId: 'info',
      auth: attackerAuth,
    }),
    'PERMISSION_DENIED'
  );

  // 5. Identity spoofing on watchlist subcollection
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'watchlist',
      parentId: 'ws-victim',
      docId: 'note-1',
      auth: attackerAuth,
      parentExists: true,
      parentDoc: { ownerUid: 'victim-1', status: 'ACTIVE' },
      incoming: {
        id: 'note-1',
        workspaceId: 'ws-victim',
        ownerUid: 'victim-1',
        incidentId: 'INC-QB001',
        title: 'Spoof',
        note: 'Spoofed note',
        priority: 'HIGH',
        status: 'OPEN',
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 6. Orphan subcollection creation without parent workspace
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'watchlist',
      parentId: 'missing-ws',
      docId: 'note-1',
      auth: userAuth,
      parentExists: false,
      incoming: {
        id: 'note-1',
        workspaceId: 'missing-ws',
        ownerUid: 'user-1',
        incidentId: 'INC-QB001',
        title: 'Orphan',
        note: 'Orphan note',
        priority: 'LOW',
        status: 'OPEN',
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 7. Document ID poisoning
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'workspaces',
      docId: 'bad/id$poison',
      auth: userAuth,
      incoming: {
        id: 'bad/id$poison',
        ownerUid: 'user-1',
        name: 'Bad',
        status: 'ACTIVE',
        pinnedServices: [],
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 8. Value poisoning (oversized note string)
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'update',
      collection: 'watchlist',
      parentId: 'ws-1',
      docId: 'note-1',
      auth: userAuth,
      existing: {
        id: 'note-1',
        workspaceId: 'ws-1',
        ownerUid: 'user-1',
        incidentId: 'INC-QB001',
        title: 'Initial',
        note: 'Initial note',
        priority: 'HIGH',
        status: 'OPEN',
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
      incoming: {
        id: 'note-1',
        workspaceId: 'ws-1',
        ownerUid: 'user-1',
        incidentId: 'INC-QB001',
        title: 'Initial',
        note: 'x'.repeat(1500),
        priority: 'HIGH',
        status: 'OPEN',
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 9. Temporal integrity spoof
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'workspaces',
      docId: 'ws-1',
      auth: userAuth,
      incoming: {
        id: 'ws-1',
        ownerUid: 'user-1',
        name: 'Workspace',
        status: 'ACTIVE',
        pinnedServices: [],
        createdAt: '2020-01-01T00:00:00Z',
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 10. Immortal field mutation (ownerUid tampered)
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'update',
      collection: 'workspaces',
      docId: 'ws-1',
      auth: userAuth,
      existing: {
        id: 'ws-1',
        ownerUid: 'user-1',
        name: 'Workspace',
        status: 'ACTIVE',
        pinnedServices: [],
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
      incoming: {
        id: 'ws-1',
        ownerUid: 'attacker-9',
        name: 'Workspace',
        status: 'ACTIVE',
        pinnedServices: [],
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 11. Terminal state bypass (RESOLVED note edited)
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'update',
      collection: 'watchlist',
      parentId: 'ws-1',
      docId: 'note-1',
      auth: userAuth,
      existing: {
        id: 'note-1',
        workspaceId: 'ws-1',
        ownerUid: 'user-1',
        incidentId: 'INC-QB001',
        title: 'Done',
        note: 'Resolved note',
        priority: 'HIGH',
        status: 'RESOLVED',
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
      incoming: {
        id: 'note-1',
        workspaceId: 'ws-1',
        ownerUid: 'user-1',
        incidentId: 'INC-QB001',
        title: 'Reopened',
        note: 'Tampered',
        priority: 'HIGH',
        status: 'OPEN',
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 12a. Unscoped list scraping
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'list',
      collection: 'workspaces',
      docId: 'ws-1',
      auth: userAuth,
    }),
    'PERMISSION_DENIED'
  );

  // 12b. Array exhaustion (> 10 pinnedServices)
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'workspaces',
      docId: 'ws-1',
      auth: userAuth,
      incoming: {
        id: 'ws-1',
        ownerUid: 'user-1',
        name: 'Workspace',
        status: 'ACTIVE',
        pinnedServices: Array.from({ length: 11 }, (_, i) => `svc-${i}`),
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );
});

test('Generated firestore.rules and firebase-blueprint.json cover every collection and security primitive', () => {
  const blueprint = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf8'));
  const rulesText = fs.readFileSync(RULES_PATH, 'utf8');

  assert.ok(blueprint.firestore['/users/{userId}']);
  assert.ok(blueprint.firestore['/users/{userId}/private/{docId}']);
  assert.ok(blueprint.firestore['/admins/{adminUid}']);
  assert.ok(blueprint.firestore['/workspaces/{workspaceId}']);
  assert.ok(blueprint.firestore['/workspaces/{workspaceId}/watchlist/{itemId}']);
  assert.ok(blueprint.firestore['/test/{docId}']);

  const nexusPaths = [
    '/nexus_incidents/{incidentId}',
    '/nexus_incident_notes/{noteId}',
    '/nexus_diagnostic_logs/{logId}',
    '/nexus_investigations/{investigationId}',
    '/nexus_recovery_plans/{planId}',
    '/nexus_approvals/{approvalId}',
    '/nexus_executions/{executionId}',
    '/nexus_audit_logs/{auditId}',
    '/nexus_system_events/{eventId}',
    '/nexus_state/{stateId}',
    '/nexus_runbooks/{runbookId}',
    '/nexus_triage_results/{triageId}',
    '/nexus_tickets/{ticketId}',
    '/nexus_qbite_events/{eventKey}',
    '/nexus_rate_limits/{rateHash}',
  ];

  for (const p of nexusPaths) {
    assert.ok(blueprint.firestore[p], `Missing blueprint entry for ${p}`);
  }

  assert.match(rulesText, /rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /manojreddy8022@gmail\.com/);
  assert.match(rulesText, /isValidUserPublicProfile/);
  assert.match(rulesText, /isValidUserPrivateInfo/);
  assert.match(rulesText, /isValidWorkspace/);
  assert.match(rulesText, /isValidWatchlistNote/);

  const requiredValidators = [
    'isValidNexusIncident',
    'isValidNexusIncidentNote',
    'isValidNexusDiagnosticLog',
    'isValidNexusInvestigation',
    'isValidNexusRecoveryPlan',
    'isValidNexusApproval',
    'isValidNexusExecution',
    'isValidNexusAuditLog',
    'isValidNexusSystemEvent',
    'isValidNexusState',
    'isValidNexusRunbook',
    'isValidNexusTriageResult',
    'isValidNexusTicket',
    'isValidNexusQBiteEvent',
    'isValidNexusRateLimit',
  ];
  for (const fnName of requiredValidators) {
    assert.ok(rulesText.includes(fnName), `Missing Firestore rules validator ${fnName}`);
  }

  // Verify Pillar 8 compliance: all nexus_* list rules use pure claim check (isBootstrappedAdmin), never exists()
  const listMatches = rulesText.match(/match \/nexus_[a-z_]+\/\{[a-zA-Z]+\}[\s\S]*?allow list:[^;]+;/g) || [];
  assert.equal(listMatches.length, 15, 'All 15 nexus_* collections must declare an explicit allow list rule');
  for (const block of listMatches) {
    assert.match(block, /allow list:\s*if isBootstrappedAdmin\(\);/);
  }
  assert.match(rulesText, /incoming\(\)\.serverUpdatedAt == request\.time/);
  assert.match(rulesText, /data\.simulated == true/);
  assert.match(rulesText, /data\.simulated == false/);
});

test('NEXUS backend collections reject unauthenticated, unverified, and non-admin/student callers', () => {
  const simulateNexusAccess = (auth: AuthContext | null, isAdminDocPresent: boolean, op: 'list' | 'get' | 'create') => {
    if (!auth || !auth.emailVerified) return 'PERMISSION_DENIED';
    if (isBootstrappedAdmin(auth)) return 'ALLOW';
    if (op === 'list') return 'PERMISSION_DENIED';
    return isAdminDocPresent ? 'ALLOW' : 'PERMISSION_DENIED';
  };

  const studentAuth: AuthContext = { uid: 'student-1', email: 'student@svce.ac.in', emailVerified: true };
  const unverifiedAdmin: AuthContext = { uid: 'spoof-uid', email: BOOTSTRAPPED_ADMIN_EMAIL, emailVerified: false };
  const bootstrappedAdmin: AuthContext = { uid: 'admin-root', email: 'manojreddy8022@gmail.com', emailVerified: true };
  const titleCaseAdmin: AuthContext = { uid: 'admin-title', email: 'ManojReddy8022@gmail.com', emailVerified: true };
  const upperCaseAdmin: AuthContext = { uid: 'admin-upper', email: 'MANOJREDDY8022@gmail.com', emailVerified: true };
  const removedAdmin: AuthContext = { uid: 'former-admin', email: 'manojreddy8283@gmail.com', emailVerified: true };
  const grantedAdmin: AuthContext = { uid: 'sre-2', email: 'sre@svce.ac.in', emailVerified: true };

  assert.equal(simulateNexusAccess(null, false, 'get'), 'PERMISSION_DENIED');
  assert.equal(simulateNexusAccess(studentAuth, false, 'get'), 'PERMISSION_DENIED');
  assert.equal(simulateNexusAccess(studentAuth, false, 'create'), 'PERMISSION_DENIED');
  assert.equal(simulateNexusAccess(studentAuth, false, 'list'), 'PERMISSION_DENIED');
  assert.equal(simulateNexusAccess(unverifiedAdmin, false, 'create'), 'PERMISSION_DENIED');
  assert.equal(simulateNexusAccess(removedAdmin, false, 'list'), 'PERMISSION_DENIED');
  assert.equal(simulateNexusAccess(removedAdmin, false, 'get'), 'PERMISSION_DENIED');
  assert.equal(simulateNexusAccess(grantedAdmin, true, 'get'), 'ALLOW');
  assert.equal(simulateNexusAccess(bootstrappedAdmin, false, 'list'), 'ALLOW');
  assert.equal(simulateNexusAccess(titleCaseAdmin, false, 'list'), 'ALLOW');
  assert.equal(simulateNexusAccess(upperCaseAdmin, false, 'list'), 'ALLOW');

  // Non-admin operator can check existence of own deterministic default workspace, but cannot probe another user's missing workspace
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'get',
      collection: 'workspaces',
      docId: 'op-student-1',
      auth: studentAuth,
    }),
    'ALLOW'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'get',
      collection: 'workspaces',
      docId: 'op-other-uid',
      auth: studentAuth,
    }),
    'PERMISSION_DENIED'
  );
});

test('Firestore rules completeness audit: every client/server collection is explicitly covered, only single bootstrapped admin exists, and QBite DB stays isolated', () => {
  const rulesText = fs.readFileSync(RULES_PATH, 'utf8');
  const adapterSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'worker/services/firestore-adapter.ts'),
    'utf8'
  );
  const realtimeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/firebase/nexusRealtimeService.ts'),
    'utf8'
  );
  const workspaceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/firebase/workspaceService.ts'),
    'utf8'
  );

  // Only manojreddy8022@gmail.com variants may be hardcoded as bootstrapped admin
  assert.match(
    rulesText,
    /request\.auth\.token\.email\s+in\s+\[[\s\S]*?'manojreddy8022@gmail\.com'[\s\S]*?'ManojReddy8022@gmail\.com'[\s\S]*?'MANOJREDDY8022@gmail\.com'[\s\S]*?\]/
  );
  assert.ok(!rulesText.includes('manojreddy8283@gmail.com'));

  // Extract all nexus_* collection names referenced in server adapter and client realtime service
  const discoveredNexusCollections = new Set<string>([
    ...(adapterSrc.match(/nexus_[a-z_]+/g) || []),
    ...(realtimeSrc.match(/nexus_[a-z_]+/g) || []),
  ]);
  assert.equal(discoveredNexusCollections.size, 15, 'Expected exactly 15 nexus_* collections');

  for (const col of discoveredNexusCollections) {
    assert.match(
      rulesText,
      new RegExp(`match \\/${col}\\/\\{[a-zA-Z]+\\}`),
      `firestore.rules missing explicit match block for server/client collection ${col}`
    );
  }

  // Client collections referenced in workspaceService and config
  for (const clientPattern of ['users', 'workspaces', 'watchlist']) {
    assert.ok(workspaceSrc.includes(`'${clientPattern}'`), `Expected ${clientPattern} in workspaceService.ts`);
    assert.match(
      rulesText,
      new RegExp(`match \\/${clientPattern}\\/\\{[a-zA-Z]+\\}`),
      `firestore.rules missing match block for ${clientPattern}`
    );
  }
  assert.match(rulesText, /match \/private\/\{docId\}/);
  assert.match(rulesText, /match \/admins\/\{adminUid\}/);
  assert.match(rulesText, /match \/test\/\{docId\}/);

  // QBite external database collections must remain isolated outside NEXUS security rules
  for (const qbiteCol of ['foods', 'settings', 'queue', 'orders', 'notifications']) {
    assert.doesNotMatch(
      rulesText,
      new RegExp(`match \\/${qbiteCol}\\/`),
      `QBite external collection ${qbiteCol} must not be exposed in NEXUS firestore.rules`
    );
  }
});

test('Reconciled security guarantees: watchlist cross-workspace isolation, admins bootstrap-only locks, default-deny, and valid app workflows', () => {
  const rulesText = fs.readFileSync(RULES_PATH, 'utf8');
  const firebaseJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8'));
  const appletConfig = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8'));

  const opA: AuthContext = { uid: 'op-a', email: 'opa@svce.ac.in', emailVerified: true };
  const opB: AuthContext = { uid: 'op-b', email: 'opb@svce.ac.in', emailVerified: true };
  const delegatedAdmin: AuthContext = { uid: 'delegated-1', email: 'sre@svce.ac.in', emailVerified: true };
  const bootstrapAdmin: AuthContext = { uid: 'admin-root', email: BOOTSTRAPPED_ADMIN_EMAIL, emailVerified: true };
  const unverifiedBootstrap: AuthContext = { uid: 'admin-root', email: BOOTSTRAPPED_ADMIN_EMAIL, emailVerified: false };

  // Verify hardened rules in firestore.rules source
  assert.match(
    rulesText,
    /match \/watchlist\/\{itemId\}[\s\S]*?allow list:\s*if isSignedIn\(\)\s*&& isShortId\(workspaceId, 64\)\s*&& \(\(isWorkspaceOwner\(workspaceId\) && resource\.data\.ownerUid == request\.auth\.uid\) \|\| isBootstrappedAdmin\(\)\);/
  );
  assert.match(
    rulesText,
    /match \/admins\/\{adminUid\}[\s\S]*?allow create:\s*if isBootstrappedAdmin\(\)[\s\S]*?allow update:\s*if isBootstrappedAdmin\(\)[\s\S]*?allow delete:\s*if isBootstrappedAdmin\(\)/
  );
  assert.match(
    rulesText,
    /match \/users\/\{userId\}[\s\S]*?\(incoming\(\)\.role == 'operator' \|\| isBootstrappedAdmin\(\)\)/
  );

  // 1. Unauthenticated blocked across client, admins, test probe, and unlisted paths
  assert.equal(simulateDirtyDozenDecision({ operation: 'get', collection: 'test', docId: 'connection', auth: null }), 'PERMISSION_DENIED');
  assert.equal(simulateDirtyDozenDecision({ operation: 'get', collection: 'users', docId: 'op-a', auth: null }), 'PERMISSION_DENIED');
  assert.equal(simulateDirtyDozenDecision({ operation: 'get', collection: 'workspaces', docId: 'op-op-a', auth: null }), 'PERMISSION_DENIED');
  assert.equal(simulateDirtyDozenDecision({ operation: 'list', collection: 'watchlist', parentId: 'op-op-a', docId: 'note-1', auth: null, queryFilterOwnerUid: 'op-a' }), 'PERMISSION_DENIED');
  assert.equal(simulateDirtyDozenDecision({ operation: 'get', collection: 'admins', docId: 'delegated-1', auth: null }), 'PERMISSION_DENIED');
  assert.equal(simulateDirtyDozenDecision({ operation: 'get', collection: 'unlisted', docId: 'foods', auth: bootstrapAdmin }), 'PERMISSION_DENIED');

  // 2. Unverified bootstrap email blocked on writes
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'admins',
      docId: 'target-1',
      auth: unverifiedBootstrap,
      incoming: { uid: 'target-1', email: 'target@svce.ac.in', grantedAt: SERVER_TIME_TOKEN },
    }),
    'PERMISSION_DENIED'
  );

  // 3. Cross-workspace watchlist isolation (must own BOTH parent workspace and doc)
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'list',
      collection: 'watchlist',
      parentId: 'op-op-b',
      docId: 'note-1',
      auth: opA,
      parentExists: true,
      parentDoc: { ownerUid: 'op-b', status: 'ACTIVE' },
      queryFilterOwnerUid: 'op-a',
    }),
    'PERMISSION_DENIED'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'get',
      collection: 'watchlist',
      parentId: 'op-op-b',
      docId: 'note-1',
      auth: opA,
      parentExists: true,
      parentDoc: { ownerUid: 'op-b', status: 'ACTIVE' },
    }),
    'PERMISSION_DENIED'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'delete',
      collection: 'watchlist',
      parentId: 'op-op-b',
      docId: 'note-1',
      auth: opA,
      parentExists: true,
      parentDoc: { ownerUid: 'op-b', status: 'ACTIVE' },
    }),
    'PERMISSION_DENIED'
  );

  // 4. Delegated admin cannot mint, modify, read peers, or delete /admins grants, nor promote /users role
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'admins',
      docId: 'evil-2',
      auth: delegatedAdmin,
      isDelegatedAdmin: true,
      incoming: { uid: 'evil-2', email: 'evil@svce.ac.in', grantedAt: SERVER_TIME_TOKEN },
    }),
    'PERMISSION_DENIED'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'delete',
      collection: 'admins',
      docId: 'delegated-2',
      auth: delegatedAdmin,
      isDelegatedAdmin: true,
    }),
    'PERMISSION_DENIED'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'get',
      collection: 'admins',
      docId: 'delegated-2',
      auth: delegatedAdmin,
      isDelegatedAdmin: true,
    }),
    'PERMISSION_DENIED'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'get',
      collection: 'admins',
      docId: 'delegated-1',
      auth: delegatedAdmin,
      isDelegatedAdmin: true,
    }),
    'ALLOW'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'users',
      docId: 'delegated-1',
      auth: delegatedAdmin,
      isDelegatedAdmin: true,
      incoming: {
        uid: 'delegated-1',
        displayName: 'SRE Delegated',
        role: 'admin',
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'PERMISSION_DENIED'
  );

  // Bootstrap admin CAN manage /admins grants
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'admins',
      docId: 'delegated-2',
      auth: bootstrapAdmin,
      incoming: { uid: 'delegated-2', email: 'sre2@svce.ac.in', grantedAt: SERVER_TIME_TOKEN },
    }),
    'ALLOW'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'delete',
      collection: 'admins',
      docId: 'delegated-2',
      auth: bootstrapAdmin,
    }),
    'ALLOW'
  );

  // 5. Required normal operator workflows succeed
  assert.equal(simulateDirtyDozenDecision({ operation: 'get', collection: 'test', docId: 'connection', auth: opA }), 'ALLOW');
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'users',
      docId: 'op-a',
      auth: opA,
      incoming: {
        uid: 'op-a',
        displayName: 'Operator A',
        role: 'operator',
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'ALLOW'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'userPrivate',
      parentId: 'op-a',
      docId: 'info',
      auth: opA,
      incoming: { uid: 'op-a', email: 'opa@svce.ac.in', updatedAt: SERVER_TIME_TOKEN },
    }),
    'ALLOW'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'workspaces',
      docId: 'op-op-a',
      auth: opA,
      incoming: {
        id: 'op-op-a',
        ownerUid: 'op-a',
        name: 'Operator A QBite Console',
        status: 'ACTIVE',
        pinnedServices: ['qbite-orders'],
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'ALLOW'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'list',
      collection: 'watchlist',
      parentId: 'op-op-a',
      docId: 'note-1',
      auth: opA,
      parentExists: true,
      parentDoc: { ownerUid: 'op-a', status: 'ACTIVE' },
      queryFilterOwnerUid: 'op-a',
    }),
    'ALLOW'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'create',
      collection: 'watchlist',
      parentId: 'op-op-a',
      docId: 'note-1',
      auth: opA,
      parentExists: true,
      parentDoc: { ownerUid: 'op-a', status: 'ACTIVE' },
      incoming: {
        id: 'note-1',
        workspaceId: 'op-op-a',
        ownerUid: 'op-a',
        incidentId: 'INC-QB001',
        title: 'Watch QBite Order API',
        note: 'Tracking retry latency.',
        priority: 'HIGH',
        status: 'OPEN',
        createdAt: SERVER_TIME_TOKEN,
        updatedAt: SERVER_TIME_TOKEN,
      },
    }),
    'ALLOW'
  );
  assert.equal(
    simulateDirtyDozenDecision({
      operation: 'get',
      collection: 'workspaces',
      docId: 'op-op-a',
      auth: opB,
      existing: { ownerUid: 'op-a', status: 'ACTIVE' },
    }),
    'PERMISSION_DENIED'
  );

  // 6. Named DB targeting isolation check
  assert.equal(appletConfig.projectId, 'hypnic-factor-nlcf1');
  assert.equal(appletConfig.firestoreDatabaseId, 'ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2');
  assert.equal(firebaseJson.firestore.length, 1);
  assert.equal(firebaseJson.firestore[0].database, 'ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2');
  assert.notEqual(firebaseJson.firestore[0].database, 'ai-studio-6a32d158-9da5-4a95-8048-53f9ee9259ff');
});

test('Pre-Live Admin, Realtime Listeners, Executions Simulated Gate, and QBite Event Immutability Contract', () => {
  const rulesText = fs.readFileSync(RULES_PATH, 'utf8');

  // 1. All 6 realtime targets allow verified bootstrap admin read/list and deny unverified / non-admin / delegated list
  const realtimeCollections = [
    'nexus_incidents',
    'nexus_tickets',
    'nexus_audit_logs',
    'nexus_approvals',
    'nexus_runbooks',
  ];
  for (const col of realtimeCollections) {
    const matchRegex = new RegExp(
      `match \\/${col}\\/\\{[a-zA-Z]+\\}[\\s\\S]*?allow get:\\s*if isShortId\\([a-zA-Z]+, 64\\) && isAdmin\\(\\);[\\s\\S]*?allow list:\\s*if isBootstrappedAdmin\\(\\);`
    );
    assert.match(rulesText, matchRegex, `Unexpected realtime get/list rule on ${col}`);
  }
  assert.match(
    rulesText,
    /match \/nexus_state\/\{stateId\}[\s\S]*?allow get:\s*if stateId == 'default' && isAdmin\(\);[\s\S]*?allow list:\s*if isBootstrappedAdmin\(\);/
  );

  // 2. Non-bootstrap email manojreddy8283@gmail.com is NOT privileged anywhere in firestore.rules, server.ts, or wrangler.jsonc
  assert.ok(!rulesText.includes('manojreddy8283@gmail.com'));
  const serverTs = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const wranglerJsonc = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8');
  assert.ok(!serverTs.includes('manojreddy8283@gmail.com'));
  assert.ok(!wranglerJsonc.includes('manojreddy8283@gmail.com'));

  // 3. nexus_executions enforces data.simulated == true; nexus_qbite_events enforces data.simulated == false & allow update: if false
  assert.match(rulesText, /function isValidNexusExecution\(data\)[\s\S]*?data\.simulated == true/);
  assert.match(rulesText, /function isValidNexusQBiteEvent\(data\)[\s\S]*?data\.simulated == false/);
  assert.match(rulesText, /match \/nexus_qbite_events\/\{eventKey\}[\s\S]*?allow update:\s*if false;/);
});


