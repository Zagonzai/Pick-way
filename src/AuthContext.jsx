import { createContext, useContext, useState, useEffect, useCallback } from "react";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  onAuthStateChanged,
  signOut as fbSignOut,
} from "firebase/auth";
import { auth, firebaseReady } from "./firebase";

// ─── DEMO-MODE FALLBACK ─────────────────────────────────────────────────────
// When no Firebase config is provided the app still fully works: accounts are
// stored in localStorage on this device only. This keeps the deployed site
// usable before the owner plugs in their Firebase project keys.
const DEMO_USERS_KEY = "pickaway_demo_users";
const DEMO_SESSION_KEY = "pickaway_demo_session";

function demoUsers() {
  try { return JSON.parse(localStorage.getItem(DEMO_USERS_KEY)) || {}; } catch { return {}; }
}
function saveDemoUsers(u) { localStorage.setItem(DEMO_USERS_KEY, JSON.stringify(u)); }

// djb2 — NOT real security; demo mode only stores data on the user's own device
function demoHash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return String(h);
}

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null); // {uid, email, displayName}
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (firebaseReady) {
      const unsub = onAuthStateChanged(auth, (u) => {
        setUser(u ? { uid: u.uid, email: u.email, displayName: u.displayName || "Player" } : null);
        setLoading(false);
      });
      return unsub;
    }
    // demo mode: restore session
    try {
      const sess = JSON.parse(localStorage.getItem(DEMO_SESSION_KEY));
      if (sess && sess.uid) setUser(sess);
    } catch { /* ignore corrupt session */ }
    setLoading(false);
  }, []);

  const signUp = useCallback(async (email, password, displayName) => {
    if (firebaseReady) {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName });
      setUser({ uid: cred.user.uid, email, displayName });
      return;
    }
    const users = demoUsers();
    const key = email.trim().toLowerCase();
    if (users[key]) throw new Error("An account with this email already exists on this device.");
    const uid = `demo_${Date.now()}`;
    users[key] = { uid, email: key, displayName, pass: demoHash(password) };
    saveDemoUsers(users);
    const sess = { uid, email: key, displayName };
    localStorage.setItem(DEMO_SESSION_KEY, JSON.stringify(sess));
    setUser(sess);
  }, []);

  const signIn = useCallback(async (email, password) => {
    if (firebaseReady) {
      await signInWithEmailAndPassword(auth, email, password);
      return;
    }
    const users = demoUsers();
    const rec = users[email.trim().toLowerCase()];
    if (!rec || rec.pass !== demoHash(password)) throw new Error("Wrong email or password.");
    const sess = { uid: rec.uid, email: rec.email, displayName: rec.displayName };
    localStorage.setItem(DEMO_SESSION_KEY, JSON.stringify(sess));
    setUser(sess);
  }, []);

  const signOut = useCallback(async () => {
    if (firebaseReady) { await fbSignOut(auth); return; }
    localStorage.removeItem(DEMO_SESSION_KEY);
    setUser(null);
  }, []);

  return (
    <AuthCtx.Provider value={{ user, loading, signUp, signIn, signOut, demoMode: !firebaseReady }}>
      {children}
    </AuthCtx.Provider>
  );
}
