import { useState } from "react";
import { loadSession, logout } from "./auth";
import Console from "./console/Console";
import Login from "./Login";
import RiderApp from "./rider/RiderApp";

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
