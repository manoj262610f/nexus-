import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  limit,
  query,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  runReadOnlyFirestoreDiagnostic,
  type FirestoreReadinessReport,
} from './readinessDiagnostic';

const app = initializeApp(firebaseConfig);

const viteEnv = (import.meta as { env?: Record<string, string | undefined> }).env;

export const NEXUS_FIRESTORE_DATABASE_ID =
  viteEnv?.VITE_NEXUS_FIREBASE_DATABASE_ID ||
  firebaseConfig.firestoreDatabaseId ||
  'ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2';

export const db = getFirestore(app, NEXUS_FIRESTORE_DATABASE_ID);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const firebaseMetadata = {
  projectId: firebaseConfig.projectId,
  authDomain: firebaseConfig.authDomain,
  firestoreDatabaseId: NEXUS_FIRESTORE_DATABASE_ID,
};

export async function runLiveFirebaseClientDiagnostic(): Promise<FirestoreReadinessReport> {
  let currentIdToken: string | null = null;
  if (auth.currentUser) {
    try {
      currentIdToken = await auth.currentUser.getIdToken();
    } catch {
      currentIdToken = null;
    }
  }
  return runReadOnlyFirestoreDiagnostic({
    projectId: firebaseMetadata.projectId,
    databaseId: firebaseMetadata.firestoreDatabaseId,
    currentUser: auth.currentUser,
    idToken: currentIdToken,
    adapter: {
      getDocFromServer: async (collectionName: string, docId: string) => {
        const snap = await getDocFromServer(doc(db, collectionName, docId));
        return { exists: snap.exists() };
      },
      listLimitOneFromServer: async (collectionName: string) => {
        const snap = await getDocsFromServer(query(collection(db, collectionName), limit(1)));
        return { count: snap.size };
      },
    },
  });
}

export async function testConnection(): Promise<boolean> {
  const report = await runLiveFirebaseClientDiagnostic();
  if (
    report.overallStatus === 'database-not-found' ||
    report.overallStatus === 'offline' ||
    report.overallStatus === 'error'
  ) {
    console.error(`[Firestore Diagnostic] ${report.overallStatus}: ${report.summary}`);
    return false;
  }
  return true;
}
