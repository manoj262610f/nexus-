import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

const viteEnv = (import.meta as { env?: Record<string, string | undefined> }).env;

export const NEXUS_FIRESTORE_DATABASE_ID =
  viteEnv?.VITE_NEXUS_FIREBASE_DATABASE_ID || firebaseConfig.firestoreDatabaseId || 'ai-studio-nexus';

export const db = getFirestore(app, NEXUS_FIRESTORE_DATABASE_ID);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const firebaseMetadata = {
  projectId: firebaseConfig.projectId,
  authDomain: firebaseConfig.authDomain,
  firestoreDatabaseId: NEXUS_FIRESTORE_DATABASE_ID,
};

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}
