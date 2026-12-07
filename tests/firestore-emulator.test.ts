import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

const PROJECT_ID = 'hypnic-factor-nlcf1';
const NEXUS_DATABASE_ID = 'ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2';

test('NEXUS AI — Real Firestore Emulator Rules Verification (Tests A through H)', async (t) => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) {
    t.skip('FIRESTORE_EMULATOR_HOST is not set. Run this test via firebase emulators:exec or npm run test:emulator');
    return;
  }

  const [hostIp, hostPort] = host.split(':');
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesContent = fs.readFileSync(rulesPath, 'utf8');

  let testEnv: RulesTestEnvironment | null = null;

  try {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host: hostIp,
        port: Number(hostPort),
        rules: rulesContent,
      },
    });
  } catch (err) {
    assert.fail(`Failed to initialize RulesTestEnvironment: ${String(err)}`);
  }

  // Pre-seed a known runbook document and admin document using rules-disabled context
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await adminDb.collection('nexus_runbooks').doc('rb-payment-retry').set({
      id: 'rb-payment-retry',
      title: 'Payment Gateway Circuit Breaker',
      serviceId: 'payment-gateway',
      severity: 'HIGH',
      description: 'Runbook for payment gateway circuit trip and recovery',
      steps: [
        {
          id: 'step-1',
          name: 'Inspect telemetry',
          action: 'READ_LOGS',
          command: 'tail -n 100 payment.log',
        },
      ],
      estimatedDurationMinutes: 5,
      version: 1,
      createdAt: '2026-12-07T00:00:00.000Z',
      serverUpdatedAt: new Date().toISOString(),
    });

    // Seed a delegated admin document for Test H
    await adminDb.collection('admins').doc('delegated-admin-uid').set({
      uid: 'delegated-admin-uid',
      email: 'sre.operator@svce.ac.in',
      grantedAt: '2026-12-07T00:00:00.000Z',
    });
  });

  t.after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  await t.test('Test A — Verified lowercase bootstrap administrator can list nexus_runbooks', async () => {
    assert.ok(testEnv);
    const ctx = testEnv.authenticatedContext('admin-lower', {
      email: 'manojreddy8022@gmail.com',
      email_verified: true,
    });
    const db = ctx.firestore();
    const querySnap = await assertSucceeds(db.collection('nexus_runbooks').get());
    assert.ok(querySnap.size >= 1, 'Expected at least 1 runbook in query result');
  });

  await t.test('Test B — Verified mixed-case bootstrap administrator can list nexus_runbooks', async () => {
    assert.ok(testEnv);
    const ctx = testEnv.authenticatedContext('admin-mixed', {
      email: 'ManojReddy8022@gmail.com',
      email_verified: true,
    });
    const db = ctx.firestore();
    const querySnap = await assertSucceeds(db.collection('nexus_runbooks').get());
    assert.ok(querySnap.size >= 1, 'Expected at least 1 runbook in query result');
  });

  await t.test('Test C — Verified uppercase bootstrap administrator can list nexus_runbooks', async () => {
    assert.ok(testEnv);
    const ctx = testEnv.authenticatedContext('admin-upper', {
      email: 'MANOJREDDY8022@gmail.com',
      email_verified: true,
    });
    const db = ctx.firestore();
    const querySnap = await assertSucceeds(db.collection('nexus_runbooks').get());
    assert.ok(querySnap.size >= 1, 'Expected at least 1 runbook in query result');
  });

  await t.test('Test D — Unverified matching email is denied listing nexus_runbooks', async () => {
    assert.ok(testEnv);
    const ctx = testEnv.authenticatedContext('unverified-admin', {
      email: 'manojreddy8022@gmail.com',
      email_verified: false,
    });
    const db = ctx.firestore();
    await assertFails(db.collection('nexus_runbooks').get());
  });

  await t.test('Test E — Unauthorized verified account is denied listing nexus_runbooks', async () => {
    assert.ok(testEnv);
    const ctx = testEnv.authenticatedContext('unauthorized-user', {
      email: 'unauthorized@example.com',
      email_verified: true,
    });
    const db = ctx.firestore();
    await assertFails(db.collection('nexus_runbooks').get());
  });

  await t.test('Test F — Unauthenticated user is denied listing nexus_runbooks', async () => {
    assert.ok(testEnv);
    const ctx = testEnv.unauthenticatedContext();
    const db = ctx.firestore();
    await assertFails(db.collection('nexus_runbooks').get());
  });

  await t.test('Test G — Default-deny denies both read and write on unlisted collections', async () => {
    assert.ok(testEnv);
    const ctx = testEnv.authenticatedContext('admin-lower', {
      email: 'manojreddy8022@gmail.com',
      email_verified: true,
    });
    const db = ctx.firestore();

    // Read denied
    await assertFails(db.collection('unlisted_internal_ops').doc('secret-doc').get());
    // Write denied
    await assertFails(db.collection('unlisted_internal_ops').doc('secret-doc').set({ secret: true }));
  });

  await t.test('Test H — Existing UID administrator path works via admin document', async () => {
    assert.ok(testEnv);
    // User with admin document in admins/delegated-admin-uid
    const adminCtx = testEnv.authenticatedContext('delegated-admin-uid', {
      email: 'sre.operator@svce.ac.in',
      email_verified: true,
    });
    const adminDb = adminCtx.firestore();

    // Get runbook is allowed for delegated admin with admin doc
    const docSnap = await assertSucceeds(adminDb.collection('nexus_runbooks').doc('rb-payment-retry').get());
    assert.ok(docSnap.exists, 'Runbook doc must exist');

    // Non-admin operator without admin doc
    const operatorCtx = testEnv.authenticatedContext('non-admin-operator', {
      email: 'regular.operator@svce.ac.in',
      email_verified: true,
    });
    const opDb = operatorCtx.firestore();

    // Get runbook is denied for non-admin without admin doc
    await assertFails(opDb.collection('nexus_runbooks').doc('rb-payment-retry').get());
  });
});
