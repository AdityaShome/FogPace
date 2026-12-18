import { useState } from "react";
import { usingMock } from "./api";
import { cognitoEnabled, cognitoLogin, devLogin, loadSession, logout } from "./auth";
import Console from "./console/Console";
import RiderApp from "./rider/RiderApp";

function Login({ onLogin }) {
  const [email, setEmail] = useState(""), [pw, setPw] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr("");
    try { onLogin(await cognitoLogin(email, pw)); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <main className="login">
      <div className="mark" aria-hidden="true"><i /><i /><i /></div>
      <h1>FogPace</h1>
      <p className="tag">Riders report the fog. Police get a fairer roster.</p>
      {cognitoEnabled ? (
        <form onSubmit={submit}>
          <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></label>
          <label>Password<input type="password" required value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" /></label>
          <button className="primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          {err && <div className="error" role="alert">{err}</div>}
        </form>
      ) : (
        <div className="inline">
          <button className="primary" onClick={() => onLogin(devLogin("rider"))}>Continue as rider</button>
          <button onClick={() => onLogin(devLogin("police"))}>Continue as police control room</button>
        </div>
      )}
      {!cognitoEnabled && <p className="meta">Dev login (no Cognito configured){usingMock && ". Using the built-in mock API."}</p>}
    </main>
  );
}

export default function App() {
  const [session, setSession] = useState(loadSession());
  if (!session) return <Login onLogin={setSession} />;
  return (
    <>
      <header className="top">
        <strong className="brand"><span className="mark sm" aria-hidden="true"><i /><i /><i /></span>FogPace</strong><span className="role">{session.role === "police" ? "Control room" : "Rider"}</span>
        <button onClick={() => { logout(); setSession(null); }}>Sign out</button>
      </header>
      <main>{session.role === "police" ? <Console /> : <RiderApp />}</main>
    </>
  );
}
