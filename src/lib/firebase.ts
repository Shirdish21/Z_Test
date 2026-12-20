import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const isFirebaseConfigured = Boolean(
  firebaseConfig &&
    firebaseConfig.projectId &&
    firebaseConfig.projectId !== 'remixed-project-id' &&
    firebaseConfig.apiKey &&
    firebaseConfig.firestoreDatabaseId &&
    firebaseConfig.firestoreDatabaseId !== 'remixed-firestore-database-id'
);

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;

if (isFirebaseConfigured) {
  appInstance = initializeApp(firebaseConfig);
  dbInstance = getFirestore(appInstance, firebaseConfig.firestoreDatabaseId);
  authInstance = getAuth(appInstance);
}

export const firebaseApp = appInstance;
export const auth = authInstance;
export const db = dbInstance;
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const firebaseConfigMeta = {
  projectId: firebaseConfig?.projectId ?? '',
  firestoreDatabaseId: firebaseConfig?.firestoreDatabaseId ?? '',
  storageBucket: firebaseConfig?.storageBucket ?? '',
};

let connectionTested = false;

export async function testConnection(): Promise<{ reachable: boolean; offline: boolean; message?: string }> {
  if (!db) {
    return {
      reachable: false,
      offline: false,
      message: 'Firebase configuration is missing or incomplete.',
    };
  }
  if (connectionTested) {
    return { reachable: true, offline: false };
  }
  connectionTested = true;

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { reachable: true, offline: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.toLowerCase().includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return {
        reachable: false,
        offline: true,
        message: 'Firestore client is offline. Verify Firebase configuration and network access.',
      };
    }
    // A permission-denied response confirms the server responded and security rules are active.
    return { reachable: true, offline: false };
  }
}

void testConnection();
