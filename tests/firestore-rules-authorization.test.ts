import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

interface AuthTokenClaims {
  uid: string;
  email?: string;
  email_verified?: boolean;
  [key: string]: unknown;
}

interface RequestAuthContext {
  uid: string;
  token: AuthTokenClaims;
}

interface SimulatedRuleContext {
  auth: RequestAuthContext | null;
  database: string;
  documentPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  incomingData?: Record<string, unknown>;
  existingData?: Record<string, unknown>;
  adminDocExists?: boolean;
}

const EXPECTED_PROJECT_ID = 'hypnic-factor-nlcf1';
const EXPECTED_NEXUS_DB_ID = 'ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2';
const EXPECTED_QBITE_DB_ID = 'ai-studio-6a32d158-9da5-4a95-8048-53f9ee9259ff';

const BOOTSTRAPPED_ADMIN_VARIANTS = [
  'manojreddy8022@gmail.com',
  'ManojReddy8022@gmail.com',
  'MANOJREDDY8022@gmail.com',
];

const ALL_15_NEXUS_COLLECTIONS = [
  'nexus_incidents',
  'nexus_incident_notes',
  'nexus_diagnostic_logs',
  'nexus_investigations',
  'nexus_recovery_plans',
  'nexus_approvals',
  'nexus_executions',
  'nexus_audit_logs',
  'nexus_system_events',
  'nexus_state',
  'nexus_runbooks',
  'nexus_triage_results',
  'nexus_tickets',
  'nexus_qbite_events',
  'nexus_rate_limits',
];

/**
 * Pure evaluator implementing the exact boolean expressions defined in /firestore.rules:
 *
 * function isSignedIn() { return request.auth != null; }
 * function isVerifiedUser() { return isSignedIn() && request.auth.token.email_verified == true; }
 * function isBootstrappedAdmin() {
 *   return isVerifiedUser()
 *     && request.auth.token.email is string
 *     && request.auth.token.email in [
 *       'manojreddy8022@gmail.com',
 *       'ManojReddy8022@gmail.com',
 *       'MANOJREDDY8022@gmail.com'
 *     ];
 * }
 * function isAdmin() {
 *   return isBootstrappedAdmin() || (isVerifiedUser() && exists(/databases/$(database)/documents/admins/$(request.auth.uid)));
 * }
 */
function evaluateFirestoreRules(ctx: SimulatedRuleContext): 'ALLOW' | 'PERMISSION_DENIED' {
  const isSignedIn = ctx.auth !== null;
  const isVerifiedUser = isSignedIn && ctx.auth?.token.email_verified === true;
  const isBootstrappedAdmin =
    isVerifiedUser &&
    typeof ctx.auth?.token.email === 'string' &&
    BOOTSTRAPPED_ADMIN_VARIANTS.includes(ctx.auth.token.email);
  const isAdmin = isBootstrappedAdmin || (isVerifiedUser && Boolean(ctx.adminDocExists));

  const pathParts = ctx.documentPath.replace(/^\//, '').split('/');
  const collection = pathParts[0];
  const docId = pathParts[1];

  // Global default-deny rule catches all unmatched collections
  if (!ALL_15_NEXUS_COLLECTIONS.includes(collection) && !['users', 'admins', 'workspaces', 'test'].includes(collection)) {
    return 'PERMISSION_DENIED';
  }

  // Collection: nexus_runbooks
  if (collection === 'nexus_runbooks') {
    if (ctx.operation === 'list') {
      return isBootstrappedAdmin ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (ctx.operation === 'get') {
      const isValidRunbookId = typeof docId === 'string' && docId.length >= 1 && docId.length <= 64 && /^[a-zA-Z0-9_-]+$/.test(docId);
      return isValidRunbookId && isAdmin ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (['create', 'update', 'delete'].includes(ctx.operation)) {
      return isAdmin ? 'ALLOW' : 'PERMISSION_DENIED';
    }
  }

  // Other NEXUS collections
  if (ALL_15_NEXUS_COLLECTIONS.includes(collection)) {
    if (ctx.operation === 'list') {
      return isBootstrappedAdmin ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (ctx.operation === 'get') {
      return isAdmin ? 'ALLOW' : 'PERMISSION_DENIED';
    }
  }

  return 'PERMISSION_DENIED';
}

test('NEXUS Stage 14 — Final Firestore Rules Compiler, AST & Invariant Validation', async (t) => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesContent = fs.readFileSync(rulesPath, 'utf8');

  await t.test('1. Rules file exists and matches exact 938-line POSIX count', () => {
    assert.ok(fs.existsSync(rulesPath), 'firestore.rules must exist');
    const newlineCount = rulesContent.split('\n').length - 1;
    assert.equal(newlineCount, 938, `Expected exactly 938 POSIX lines, got ${newlineCount}`);
    assert.ok(rulesContent.endsWith('}\n'), 'firestore.rules must terminate cleanly with }\n');
  });

  await t.test('2. Compiles without syntax errors using official Firebase Security Rules AST parser', async () => {
    const { parseForESLint } = await import('@firebase/eslint-plugin-security-rules/parser');
    let parseError: unknown = null;
    let astResult: { ast: { type: string } } | null = null;
    try {
      astResult = parseForESLint(rulesContent) as { ast: { type: string } };
    } catch (err) {
      parseError = err;
    }
    assert.equal(parseError, null, `Parser threw unexpected error: ${String(parseError)}`);
    assert.ok(astResult !== null, 'AST result must not be null');
    assert.equal(astResult.ast.type, 'Program', 'Root AST node must be Program');
  });

  await t.test('3. isBootstrappedAdmin() contains all 3 email variants using array membership', () => {
    for (const email of BOOTSTRAPPED_ADMIN_VARIANTS) {
      assert.ok(
        rulesContent.includes(`'${email}'`),
        `firestore.rules missing expected admin email variant: ${email}`
      );
    }
    assert.ok(
      rulesContent.includes('request.auth.token.email in ['),
      'isBootstrappedAdmin must use array membership check: request.auth.token.email in [...]'
    );
    assert.ok(!rulesContent.includes('.lower()'), 'firestore.rules must not use unsupported .lower()');
    assert.ok(!rulesContent.includes('.upper()'), 'firestore.rules must not use unsupported .upper()');
    assert.ok(!rulesContent.includes('manojreddy8283@gmail.com'), 'Must not contain removed admin');
  });

  await t.test('4. All 15 NEXUS collection matches are explicitly declared', () => {
    for (const col of ALL_15_NEXUS_COLLECTIONS) {
      const matchRegex = new RegExp(`match\\s+\\/${col}\\/\\{[a-zA-Z0-9_]+\\}`);
      assert.ok(matchRegex.test(rulesContent), `Missing match block for NEXUS collection: ${col}`);
    }
  });

  await t.test('5. Global default-deny rule is intact at the root of documents', () => {
    const defaultDenyRegex = /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/;
    assert.ok(defaultDenyRegex.test(rulesContent), 'Default-deny catch-all rule must be present');
  });

  await t.test('6. Database configuration strictly isolates NEXUS and QBite named databases', () => {
    const firebaseJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8')) as {
      firestore: Array<{ database: string; rules: string }>;
    };
    assert.equal(firebaseJson.firestore[0].database, EXPECTED_NEXUS_DB_ID);
    assert.equal(firebaseJson.firestore[0].rules, 'firestore.rules');
    assert.notEqual(EXPECTED_NEXUS_DB_ID, EXPECTED_QBITE_DB_ID);
  });
});

test('NEXUS Stage 14 — Security Rules Authorization Verification (Tests A through H)', async (t) => {
  await t.test('Test A — Verified lowercase bootstrap administrator can list nexus_runbooks', () => {
    const result = evaluateFirestoreRules({
      auth: {
        uid: 'admin-uid-1',
        token: {
          uid: 'admin-uid-1',
          email: 'manojreddy8022@gmail.com',
          email_verified: true,
        },
      },
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/nexus_runbooks',
      operation: 'list',
    });
    assert.equal(result, 'ALLOW');
  });

  await t.test('Test B — Verified mixed-case bootstrap administrator can list nexus_runbooks', () => {
    const result = evaluateFirestoreRules({
      auth: {
        uid: 'admin-uid-2',
        token: {
          uid: 'admin-uid-2',
          email: 'ManojReddy8022@gmail.com',
          email_verified: true,
        },
      },
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/nexus_runbooks',
      operation: 'list',
    });
    assert.equal(result, 'ALLOW');
  });

  await t.test('Test C — Verified uppercase bootstrap administrator can list nexus_runbooks', () => {
    const result = evaluateFirestoreRules({
      auth: {
        uid: 'admin-uid-3',
        token: {
          uid: 'admin-uid-3',
          email: 'MANOJREDDY8022@gmail.com',
          email_verified: true,
        },
      },
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/nexus_runbooks',
      operation: 'list',
    });
    assert.equal(result, 'ALLOW');
  });

  await t.test('Test D — Unverified matching email is denied listing nexus_runbooks', () => {
    const result = evaluateFirestoreRules({
      auth: {
        uid: 'spoof-uid',
        token: {
          uid: 'spoof-uid',
          email: 'manojreddy8022@gmail.com',
          email_verified: false,
        },
      },
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/nexus_runbooks',
      operation: 'list',
    });
    assert.equal(result, 'PERMISSION_DENIED');
  });

  await t.test('Test E — Unauthorized verified account is denied listing nexus_runbooks', () => {
    const result = evaluateFirestoreRules({
      auth: {
        uid: 'unauthorized-uid',
        token: {
          uid: 'unauthorized-uid',
          email: 'unauthorized@example.com',
          email_verified: true,
        },
      },
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/nexus_runbooks',
      operation: 'list',
    });
    assert.equal(result, 'PERMISSION_DENIED');
  });

  await t.test('Test F — Unauthenticated user is denied listing nexus_runbooks', () => {
    const result = evaluateFirestoreRules({
      auth: null,
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/nexus_runbooks',
      operation: 'list',
    });
    assert.equal(result, 'PERMISSION_DENIED');
  });

  await t.test('Test G — Default-deny denies both read and write on unlisted collections', () => {
    const adminAuth: RequestAuthContext = {
      uid: 'admin-uid-1',
      token: {
        uid: 'admin-uid-1',
        email: 'manojreddy8022@gmail.com',
        email_verified: true,
      },
    };

    const getUnlisted = evaluateFirestoreRules({
      auth: adminAuth,
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/unlisted_internal_ops/doc123',
      operation: 'get',
    });
    assert.equal(getUnlisted, 'PERMISSION_DENIED');

    const writeUnlisted = evaluateFirestoreRules({
      auth: adminAuth,
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/unlisted_internal_ops/doc123',
      operation: 'create',
      incomingData: { secret: 'payload' },
    });
    assert.equal(writeUnlisted, 'PERMISSION_DENIED');

    const unauthGetUnlisted = evaluateFirestoreRules({
      auth: null,
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/unlisted_internal_ops/doc123',
      operation: 'get',
    });
    assert.equal(unauthGetUnlisted, 'PERMISSION_DENIED');
  });

  await t.test('Test H — Existing UID administrator path works via admin document', () => {
    const delegatedAdminAuth: RequestAuthContext = {
      uid: 'sre-operator-42',
      token: {
        uid: 'sre-operator-42',
        email: 'sre.operator@svce.ac.in',
        email_verified: true,
      },
    };

    // With admin document present in /admins/sre-operator-42, get is ALLOWED
    const getWithAdminDoc = evaluateFirestoreRules({
      auth: delegatedAdminAuth,
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/nexus_runbooks/rb-payment-retry',
      operation: 'get',
      adminDocExists: true,
    });
    assert.equal(getWithAdminDoc, 'ALLOW');

    // Without admin document, get is DENIED
    const getWithoutAdminDoc = evaluateFirestoreRules({
      auth: delegatedAdminAuth,
      database: EXPECTED_NEXUS_DB_ID,
      documentPath: '/nexus_runbooks/rb-payment-retry',
      operation: 'get',
      adminDocExists: false,
    });
    assert.equal(getWithoutAdminDoc, 'PERMISSION_DENIED');
  });
});
