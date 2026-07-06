import { useState, useEffect } from "react";
import { AuthProvider, useAuth } from "./AuthContext";
import AuthScreen from "./AuthScreen";
import PickawayApp from "./PickawayApp";
import { loadUserData, saveMatch } from "./userData";

function Gate() {
  const { user, loading, signOut, demoMode } = useAuth();
  const [data, setData] = useState(null); // {rewardWallet, matchHistory}

  useEffect(() => {
    if (!user) { setData(null); return; }
    let alive = true;
    loadUserData(user.uid)
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setData({ rewardWallet: 0, matchHistory: [] }); });
    return () => { alive = false; };
  }, [user]);

  if (loading || (user && !data)) {
    return (
      <div style={{ minHeight: "100vh", background: "#080d18", display: "flex", alignItems: "center", justifyContent: "center", color: "#00e5d0", fontFamily: "Inter,system-ui,sans-serif", fontWeight: 800, letterSpacing: 3, fontSize: 13 }}>
        PICKÆWAY
      </div>
    );
  }

  if (!user) return <AuthScreen />;

  return (
    <PickawayApp
      key={user.uid}
      profile={{ uid: user.uid, name: user.displayName || "Player", email: user.email }}
      initialWallet={data.rewardWallet}
      initialHistory={data.matchHistory}
      demoMode={demoMode}
      onSignOut={signOut}
      onMatchSaved={(entry, newWallet) => {
        // fire-and-forget persistence; UI state is already updated inside the game
        saveMatch(user.uid, entry, newWallet, user.displayName).catch((e) =>
          console.warn("Failed to save match:", e)
        );
      }}
    />
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
