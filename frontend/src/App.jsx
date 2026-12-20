import { useEffect, useState } from "react";
import { loadSession, logout } from "./auth";
import Console from "./console/Console";
import Login from "./Login";
import Signup from "./Signup";
import RiderApp from "./rider/RiderApp";
import ThemeToggle from "./ThemeToggle";

const THEME_KEY = "fogpace.theme";

function loadTheme() {
  try {
    return localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export default function App() {
  const [session, setSession] = useState(loadSession());
  const [authView, setAuthView] = useState("login");
  const [theme, setTheme] = useState(loadTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));

  if (!session) {
    return authView === "signup" ? (
      <Signup
        theme={theme}
        onToggleTheme={toggleTheme}
        onSwitchToLogin={() => setAuthView("login")}
      />
    ) : (
      <Login
        onLogin={setSession}
        theme={theme}
        onToggleTheme={toggleTheme}
        onSwitchToSignup={() => setAuthView("signup")}
      />
    );
  }

  return (
    <>
      <header className="top">
        <strong className="brand">
          <span className="mark sm" aria-hidden="true"><i /><i /><i /></span>FogPace
        </strong>
        <span className="role">{session.role === "police" ? "Control room" : "Rider"}</span>
        <div className="top-actions">
          <ThemeToggle theme={theme} onToggle={toggleTheme} />
          <button onClick={() => { logout(); setSession(null); setAuthView("login"); }}>Sign out</button>
        </div>
      </header>
      <main>{session.role === "police" ? <Console /> : <RiderApp />}</main>
    </>
  );
}
