import { getAuth, GoogleAuthProvider, connectAuthEmulator } from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  connectFirestoreEmulator,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { getFirebaseApp } from './firebaseApp';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  /** The document path with the reader's id replaced, e.g. users/[uid]/shelf/book-1. */
  path: string | null;
  signedIn: boolean;
}

/** Logs and rethrows a Firestore failure. No email, uid or provider details: the console is not private. */
export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const uid = auth.currentUser?.uid;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path: path && uid ? path.split(uid).join('[uid]') : path,
    signedIn: Boolean(auth.currentUser),
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const app = getFirebaseApp();

// CRITICAL: Always pass firestoreDatabaseId with ignoreUndefinedProperties.
// Offline persistence (IndexedDB, shared by open tabs): reads work offline and
// writes made offline are queued on disk and sent when the connection returns,
// even after a reload. The cache holds only the signed-in reader's own
// documents (rules allow nothing else) and is cleared on sign-out.
export const db = (() => {
  try {
    return initializeFirestore(
      app,
      {
        ignoreUndefinedProperties: true,
        localCache:
          typeof indexedDB !== 'undefined'
            ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
            : memoryLocalCache(),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
})();
export const auth = getAuth(app);

// Local end-to-end testing only: VITE_USE_FIREBASE_EMULATORS=true points the app at
// the Auth (9199) and Firestore (8181) emulators started by firebase.json.
if (import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true') {
  connectAuthEmulator(auth, 'http://127.0.0.1:9199', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8181);
}
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

