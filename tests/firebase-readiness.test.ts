import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { getOperatingMode } from '../src/context/OperatingModeContext';
import {
  classifyFirestoreDiagnosticError,
  runReadOnlyFirestoreDiagnostic,
} from '../src/firebase/readinessDiagnostic';

const EXPECTED_PROJECT_ID = 'hypnic-factor-nlcf1';
const EXPECTED_NEXUS_DB_ID = 'ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2';
const EXPECTED_QBITE_DB_ID = 'ai-studio-6a32d158-9da5-4a95-8048-53f9ee9259ff';
const EXPECTED_ADMIN_EMAILS = ['manojreddy8022@gmail.com'];
const REMOVED_ADMIN_EMAIL = 'manojreddy8283@gmail.com';

test('NEXUS AI Live Firestore Readiness & Diagnostic Suite', async (t) => {
  await t.test('1. Client, server, Worker, and env templates share exact projectId and named NEXUS databaseId', () => {
    const appletConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
    ) as { projectId: string; firestoreDatabaseId: string };
    assert.equal(appletConfig.projectId, EXPECTED_PROJECT_ID);
    assert.equal(appletConfig.firestoreDatabaseId, EXPECTED_NEXUS_DB_ID);

    const clientConfigSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/firebase/config.ts'), 'utf8');
    assert.ok(clientConfigSrc.includes(EXPECTED_NEXUS_DB_ID));
    assert.ok(clientConfigSrc.includes('getFirestore(app, NEXUS_FIRESTORE_DATABASE_ID)'));

    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.ok(serverSrc.includes(EXPECTED_PROJECT_ID));
    assert.ok(serverSrc.includes(EXPECTED_NEXUS_DB_ID));

    const wranglerRaw = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8');
    const wrangler = JSON.parse(wranglerRaw) as {
      vars: {
        NEXUS_FIREBASE_PROJECT_ID: string;
        NEXUS_FIREBASE_DATABASE_ID: string;
        QBITE_FIREBASE_PROJECT_ID: string;
        QBITE_FIREBASE_DATABASE_ID: string;
        NEXUS_ADMIN_EMAILS: string;
      };
    };
    assert.equal(wrangler.vars.NEXUS_FIREBASE_PROJECT_ID, EXPECTED_PROJECT_ID);
    assert.equal(wrangler.vars.NEXUS_FIREBASE_DATABASE_ID, EXPECTED_NEXUS_DB_ID);
    assert.equal(wrangler.vars.QBITE_FIREBASE_PROJECT_ID, EXPECTED_PROJECT_ID);
    assert.equal(wrangler.vars.QBITE_FIREBASE_DATABASE_ID, EXPECTED_QBITE_DB_ID);
    assert.notEqual(wrangler.vars.NEXUS_FIREBASE_DATABASE_ID, wrangler.vars.QBITE_FIREBASE_DATABASE_ID);

    const devVarsExample = fs.readFileSync(path.resolve(process.cwd(), '.dev.vars.example'), 'utf8');
    assert.ok(devVarsExample.includes(`NEXUS_FIREBASE_DATABASE_ID="${EXPECTED_NEXUS_DB_ID}"`));
    assert.ok(devVarsExample.includes(`QBITE_FIREBASE_DATABASE_ID="${EXPECTED_QBITE_DB_ID}"`));
  });

  await t.test('2. Admin allowlist is consistent across firestore.rules, server.ts, wrangler.jsonc, and .dev.vars.example', () => {
    const rulesSrc = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const wrangler = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8')
    ) as { vars: { NEXUS_ADMIN_EMAILS: string } };
    const devVarsExample = fs.readFileSync(path.resolve(process.cwd(), '.dev.vars.example'), 'utf8');

    const wranglerAdmins = wrangler.vars.NEXUS_ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase());
    assert.deepEqual(wranglerAdmins, EXPECTED_ADMIN_EMAILS);
    for (const adminEmail of EXPECTED_ADMIN_EMAILS) {
      assert.ok(rulesSrc.includes(adminEmail), `firestore.rules missing admin ${adminEmail}`);
      assert.ok(serverSrc.includes(adminEmail), `server.ts missing admin ${adminEmail}`);
      assert.ok(wranglerAdmins.includes(adminEmail), `wrangler.jsonc missing admin ${adminEmail}`);
      assert.ok(devVarsExample.includes(adminEmail), `.dev.vars.example missing admin ${adminEmail}`);
    }
    assert.ok(!rulesSrc.includes(REMOVED_ADMIN_EMAIL), `firestore.rules must not contain ${REMOVED_ADMIN_EMAIL}`);
    assert.ok(!serverSrc.includes(REMOVED_ADMIN_EMAIL), `server.ts must not contain ${REMOVED_ADMIN_EMAIL}`);
    assert.ok(!wranglerAdmins.includes(REMOVED_ADMIN_EMAIL), `wrangler.jsonc must not contain ${REMOVED_ADMIN_EMAIL}`);
    assert.ok(!devVarsExample.includes(REMOVED_ADMIN_EMAIL), `.dev.vars.example must not contain ${REMOVED_ADMIN_EMAIL}`);
  });

  await t.test('3. Diagnostic error classifier distinguishes database-not-found, unauthenticated, permission-denied, missing-document, and offline', () => {
    const dbNotFound = classifyFirestoreDiagnosticError(
      { code: 'not-found', message: 'Database ai-studio-nexus not found.' },
      { isAuthenticated: true, emailVerified: true, targetPath: 'test/connection' }
    );
    assert.equal(dbNotFound.status, 'database-not-found');

    const unauthRejected = classifyFirestoreDiagnosticError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      { isAuthenticated: false, targetPath: 'test/connection' }
    );
    assert.equal(unauthRejected.status, 'unauthenticated');

    const explicitUnauth = classifyFirestoreDiagnosticError(
      { code: 'unauthenticated', message: 'Request had invalid authentication credentials.' },
      { isAuthenticated: true, emailVerified: true, targetPath: 'nexus_incidents' }
    );
    assert.equal(explicitUnauth.status, 'unauthenticated');

    const permDeniedAuthed = classifyFirestoreDiagnosticError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      { isAuthenticated: true, emailVerified: true, targetPath: 'nexus_incidents' }
    );
    assert.equal(permDeniedAuthed.status, 'permission-denied');

    const permDeniedUnverified = classifyFirestoreDiagnosticError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      { isAuthenticated: true, emailVerified: false, targetPath: 'users/uid1' }
    );
    assert.equal(permDeniedUnverified.status, 'permission-denied');
    assert.match(permDeniedUnverified.detail, /not verified/i);

    const docMissing = classifyFirestoreDiagnosticError(
      { code: 'not-found', message: 'Document test/connection not found' },
      { isAuthenticated: true, emailVerified: true, targetPath: 'test/connection' }
    );
    assert.equal(docMissing.status, 'missing-document');

    const offlineErr = classifyFirestoreDiagnosticError(
      new Error('Failed to get document because the client is offline.'),
      { isAuthenticated: true, emailVerified: true, targetPath: 'test/connection' }
    );
    assert.equal(offlineErr.status, 'offline');
  });

  await t.test('4. Read-only diagnostic reports unauthenticated vs database-not-found before sign-in without writes', async () => {
    const unauthReport = await runReadOnlyFirestoreDiagnostic({
      projectId: EXPECTED_PROJECT_ID,
      databaseId: EXPECTED_NEXUS_DB_ID,
      currentUser: null,
      adapter: {
        getDocFromServer: async () => {
          throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
        },
        listLimitOneFromServer: async () => {
          throw new Error('Should not list nexus_incidents when unauthenticated');
        },
      },
    });
    assert.equal(unauthReport.overallStatus, 'unauthenticated');
    assert.equal(unauthReport.auth.signedIn, false);
    assert.equal(unauthReport.readOnlyGuarantee, true);
    assert.equal(unauthReport.probes.length, 1);
    assert.equal(unauthReport.probes[0].status, 'unauthenticated');

    const missingDbReport = await runReadOnlyFirestoreDiagnostic({
      projectId: EXPECTED_PROJECT_ID,
      databaseId: 'ai-studio-nexus',
      currentUser: null,
      adapter: {
        getDocFromServer: async () => {
          throw Object.assign(new Error('Database ai-studio-nexus does not exist.'), { code: 'not-found' });
        },
        listLimitOneFromServer: async () => ({ count: 0 }),
      },
    });
    assert.equal(missingDbReport.overallStatus, 'database-not-found');
    assert.equal(missingDbReport.probes[0].status, 'database-not-found');
  });

  await t.test('5. Authenticated bootstrapped admin read-only probe reports ok when DB accessible and missing-document when test/connection absent', async () => {
    const adminReport = await runReadOnlyFirestoreDiagnostic({
      projectId: EXPECTED_PROJECT_ID,
      databaseId: EXPECTED_NEXUS_DB_ID,
      currentUser: {
        uid: 'admin-uid-123',
        email: 'manojreddy8022@gmail.com',
        emailVerified: true,
        providerData: [{ providerId: 'google.com' }],
      },
      adapter: {
        getDocFromServer: async (col) => {
          if (col === 'test') return { exists: false };
          return { exists: true };
        },
        listLimitOneFromServer: async () => ({ count: 1 }),
      },
    });

    assert.equal(adminReport.overallStatus, 'ok');
    assert.equal(adminReport.auth.signedIn, true);
    assert.equal(adminReport.auth.emailVerified, true);
    assert.equal(adminReport.probes.find((p) => p.id === 'connection_probe')?.status, 'missing-document');
    assert.equal(adminReport.probes.find((p) => p.id === 'user_profile')?.status, 'ok');
    assert.equal(adminReport.probes.find((p) => p.id === 'default_workspace')?.status, 'ok');
    assert.equal(adminReport.probes.find((p) => p.id === 'nexus_incidents')?.status, 'ok');
  });

  await t.test('6. Authenticated non-admin operator reads missing own workspace cleanly and surfaces permission-denied on nexus_incidents', async () => {
    const operatorReport = await runReadOnlyFirestoreDiagnostic({
      projectId: EXPECTED_PROJECT_ID,
      databaseId: EXPECTED_NEXUS_DB_ID,
      currentUser: {
        uid: 'op-uid-999',
        email: 'operator@svce.ac.in',
        emailVerified: true,
        providerData: [{ providerId: 'google.com' }],
      },
      adapter: {
        getDocFromServer: async () => ({ exists: false }),
        listLimitOneFromServer: async () => {
          throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
        },
      },
    });

    assert.equal(operatorReport.overallStatus, 'permission-denied');
    assert.equal(operatorReport.probes.find((p) => p.id === 'connection_probe')?.status, 'missing-document');
    assert.equal(operatorReport.probes.find((p) => p.id === 'user_profile')?.status, 'missing-document');
    assert.equal(operatorReport.probes.find((p) => p.id === 'default_workspace')?.status, 'missing-document');
    assert.equal(operatorReport.probes.find((p) => p.id === 'nexus_incidents')?.status, 'permission-denied');
  });

  await t.test('7. Zero writes exist in readinessDiagnostic module and DEMO MODE remains default', () => {
    assert.equal(getOperatingMode(), 'DEMO');
    const diagSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/firebase/readinessDiagnostic.ts'), 'utf8');
    for (const writeToken of ['setDoc', 'updateDoc', 'addDoc', 'deleteDoc', 'writeBatch', 'runTransaction']) {
      assert.ok(!diagSrc.includes(writeToken), `Read-only diagnostic must not reference ${writeToken}`);
    }
  });

  await t.test('8. firebase.json targets ONLY the confirmed NEXUS named database and preserves QBite isolation', () => {
    const firebaseJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8')
    ) as { firestore?: Array<{ database: string; rules: string }> };

    assert.ok(Array.isArray(firebaseJson.firestore), 'firebase.json firestore field must be an array');
    assert.equal(firebaseJson.firestore.length, 1);
    assert.equal(firebaseJson.firestore[0].database, EXPECTED_NEXUS_DB_ID);
    assert.equal(firebaseJson.firestore[0].rules, 'firestore.rules');
    assert.ok(!firebaseJson.firestore.some((e) => e.database === '(default)'));
    assert.ok(!firebaseJson.firestore.some((e) => e.database === EXPECTED_QBITE_DB_ID));
  });
});
