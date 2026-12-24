/**
 * The one place the Firebase web app is created. Only depends on firebase/app,
 * so the gift recipient page (via appCheck.ts) can use it without loading
 * Auth or Firestore.
 */
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import firebaseConfig from '../../firebase-applet-config.json';

/** The existing Firebase app, or a new one from firebase-applet-config.json. */
export function getFirebaseApp(): FirebaseApp {
  return getApps()[0] ?? initializeApp(firebaseConfig);
}
