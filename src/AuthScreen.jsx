import { useState } from "react";
import { useAuth } from "./AuthContext";

const T = {
  bg: "#080d18", card: "#0c1420", line: "#152030",
  teal: "#00e5d0", orange: "#e05a3a", gold: "#e3b341",
  muted: "#3a5060", white: "#ffffff",
};

export default function AuthScreen() {
  const { signUp, signIn, demoMode } = useAuth();
  const [mode, setMode] = useState("login"); // login | signup
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setErr(null);
    if (mode === "signup" && name.trim().length < 2) { setErr("Pick a display name (2+ characters)."); return; }
    if (pass.length < 6) { setErr("Password must be at least 6 characters."); return; }
    setBusy(true);
    try {
      if (mode === "signup") await signUp(email, pass, name.trim());
      else await signIn(email, pass);
    } catch (ex) {
      const code = ex?.code || "";
      const msg =
        code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found"
          ? "Wrong email or password."
          : code === "auth/email-already-in-use"
          ? "An account with this email already exists."
          : code === "auth/invalid-email"
          ? "That email address doesn't look valid."
          : ex?.message || "Something went wrong. Try again.";
      setErr(msg);
    } finally {
      setBusy(false);
    }
  };

  const inputStyle = {
    width: "100%", padding: "13px 14px", borderRadius: 10,
    border: `1px solid ${T.line}`, background: T.card, color: T.white,
    fontSize: 14, fontFamily: "inherit", outline: "none", marginBottom: 10,
  };

  return (
    <div style={{ minHeight: "100vh", background: T.bg, color: T.white, fontFamily: "'Inter',system-ui,sans-serif", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <style>{`
        input::placeholder{color:${T.muted}}
        input:focus{border-color:${T.teal}!important;box-shadow:0 0 14px ${T.teal}30}
      `}</style>
      <div style={{ width: "100%", maxWidth: 400 }}>
        <div style={{ textAlign: "center", marginBottom: 28 }}>
          <div style={{ fontSize: 30, fontWeight: 900, letterSpacing: 2 }}>
            PICK<span style={{ color: T.gold }}>Æ</span>WAY
          </div>
          <div style={{ fontSize: 11, color: T.muted, letterSpacing: 3, textTransform: "uppercase", marginTop: 6 }}>
            1v1 Reactive Prediction Battles
          </div>
        </div>

        <div style={{ background: T.card, border: `1px solid ${T.line}`, borderRadius: 16, padding: "22px 20px" }}>
          <div style={{ display: "flex", gap: 6, marginBottom: 18 }}>
            {[{ id: "login", label: "LOG IN" }, { id: "signup", label: "SIGN UP" }].map((t) => (
              <button key={t.id} onClick={() => { setMode(t.id); setErr(null); }}
                style={{
                  flex: 1, padding: "10px 4px", borderRadius: 8, cursor: "pointer",
                  border: `1px solid ${mode === t.id ? T.teal : T.line}`,
                  background: mode === t.id ? `${T.teal}14` : "transparent",
                  color: mode === t.id ? T.teal : T.muted,
                  fontWeight: 800, fontSize: 12, letterSpacing: 1,
                }}>
                {t.label}
              </button>
            ))}
          </div>

          <form onSubmit={submit}>
            {mode === "signup" && (
              <input style={inputStyle} placeholder="Display name" value={name} maxLength={24}
                onChange={(e) => setName(e.target.value)} autoComplete="nickname" />
            )}
            <input style={inputStyle} type="email" placeholder="Email" value={email} required
              onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            <input style={inputStyle} type="password" placeholder="Password (6+ characters)" value={pass} required
              onChange={(e) => setPass(e.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} />

            {err && (
              <div style={{ color: T.orange, fontSize: 12, marginBottom: 10, lineHeight: 1.5 }}>{err}</div>
            )}

            <button type="submit" disabled={busy}
              style={{
                width: "100%", padding: "14px", borderRadius: 10, cursor: "pointer",
                border: `1.5px solid ${T.teal}`, background: "transparent",
                color: T.white, fontWeight: 900, fontSize: 14, letterSpacing: 2,
                boxShadow: `0 0 14px ${T.teal}40`, opacity: busy ? 0.6 : 1,
              }}>
              {busy ? "..." : mode === "signup" ? "CREATE ACCOUNT" : "LOG IN"}
            </button>
          </form>
        </div>

        {demoMode && (
          <div style={{ marginTop: 14, fontSize: 11, color: T.muted, textAlign: "center", lineHeight: 1.6 }}>
            <span style={{ color: T.gold, fontWeight: 700 }}>DEMO MODE</span> — Firebase isn't configured yet, so
            accounts &amp; match history are saved only in this browser. Add your keys in{" "}
            <code style={{ color: T.teal }}>firebase-config.js</code> to go live.
          </div>
        )}
      </div>
    </div>
  );
}
