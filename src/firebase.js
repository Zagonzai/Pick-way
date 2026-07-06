// Firebase bootstrap. Config comes from (in priority order):
//   1. window.__PICKAWAY_FIREBASE__  (public/firebase-config.js — editable after deploy)
//   2. VITE_FIREBASE_* env vars at build time
// If neither is present the app runs in demo mode (localStorage auth + storage).
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const envCfg = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const runtimeCfg = typeof window !== "undefined" ? window.__PICKAWAY_FIREBASE__ : null;
const cfg = runtimeCfg && runtimeCfg.apiKey ? runtimeCfg : envCfg;

export const firebaseReady = Boolean(cfg && cfg.apiKey && cfg.projectId);

let app = null, auth = null, db = null;
if (firebaseReady) {
  app = initializeApp(cfg);
  auth = getAuth(app);
  db = getFirestore(app);
}

export { app, auth, db };
