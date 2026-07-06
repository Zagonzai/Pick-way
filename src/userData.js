// Per-user persistence: reward wallet + match history.
// Firestore when configured, localStorage in demo mode.
//
// Firestore layout:
//   users/{uid}                  → { displayName, rewardWallet }
//   users/{uid}/matches/{id}     → one match history entry (incl. review snapshot)
import { doc, getDoc, setDoc, collection, getDocs, query, orderBy } from "firebase/firestore";
import { db, firebaseReady } from "./firebase";

const localKey = (uid) => `pickaway_data_${uid}`;

export async function loadUserData(uid) {
  if (!firebaseReady) {
    try {
      const d = JSON.parse(localStorage.getItem(localKey(uid)));
      return { rewardWallet: d?.rewardWallet || 0, matchHistory: d?.matchHistory || [] };
    } catch {
      return { rewardWallet: 0, matchHistory: [] };
    }
  }
  const userSnap = await getDoc(doc(db, "users", uid));
  const rewardWallet = userSnap.exists() ? userSnap.data().rewardWallet || 0 : 0;
  const matchSnaps = await getDocs(query(collection(db, "users", uid, "matches"), orderBy("ts", "asc")));
  const matchHistory = matchSnaps.docs.map((d) => d.data());
  return { rewardWallet, matchHistory };
}

export async function saveMatch(uid, entry, rewardWallet, displayName) {
  if (!firebaseReady) {
    let d;
    try { d = JSON.parse(localStorage.getItem(localKey(uid))) || {}; } catch { d = {}; }
    d.rewardWallet = rewardWallet;
    d.matchHistory = [...(d.matchHistory || []), entry];
    try {
      localStorage.setItem(localKey(uid), JSON.stringify(d));
    } catch {
      // localStorage full — drop oldest snapshots (they're only needed for chart review)
      d.matchHistory = d.matchHistory.map((m, i) =>
        i < d.matchHistory.length - 10 ? { ...m, snapshot: null } : m
      );
      try { localStorage.setItem(localKey(uid), JSON.stringify(d)); } catch { /* give up silently */ }
    }
    return;
  }
  await setDoc(doc(db, "users", uid, "matches", entry.id), entry);
  await setDoc(doc(db, "users", uid), { rewardWallet, displayName: displayName || "Player" }, { merge: true });
}
