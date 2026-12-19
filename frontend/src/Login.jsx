import { useRef, useState } from "react";
import { cognitoEnabled, cognitoLogin, devLogin } from "./auth";
import "./Login.css";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getEmailError(value) {
  const v = value.trim();
  if (!v) return "Enter your email address.";
  if (!EMAIL_RE.test(v)) return "Enter a valid email, like name@example.com.";
  return "";
}

function getPwError(value) {
  if (!value) return "Enter your password.";
  if (value.length < 8) return "Password must be at least 8 characters.";
  return "";
}

export default function Login({ onLogin }) {
  const rootRef = useRef(null);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);

  const [role, setRole] = useState("rider");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [touchedEmail, setTouchedEmail] = useState(false);
  const [touchedPw, setTouchedPw] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [serverErr, setServerErr] = useState("");
  const [resetSent, setResetSent] = useState(false);

  const authConfigured = cognitoEnabled;
  const isRider = role === "rider";

  const eErr = getEmailError(email);
  const pErr = getPwError(password);
  const showEmailErr = Boolean(eErr) && (touchedEmail || submitted);
  const showPwErr = Boolean(pErr) && (touchedPw || submitted);
  const displayedPwErr = showPwErr ? pErr : serverErr;

  function handleRoleChange(nextRole) {
    setRole(nextRole);
    setServerErr("");
  }

  function handleForgot() {
    setTouchedEmail(true);
    setServerErr("");
    if (eErr) {
      emailRef.current?.focus();
      return;
    }
    setResetSent(true);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (loading) return;
    setSubmitted(true);
    setTouchedEmail(true);
    setTouchedPw(true);
    setResetSent(false);
    setServerErr("");

    if (eErr || pErr) {
      (eErr ? emailRef.current : passwordRef.current)?.focus();
      return;
    }

    setLoading(true);
    try {
      if (authConfigured) {
        const session = await cognitoLogin(email.trim(), password);
        onLogin(session);
      } else {
        onLogin(devLogin(role));
      }
    } catch (err) {
      setServerErr(err?.message || "Sign in failed.");
      setLoading(false);
    }
  }

  function handleMouseMove(e) {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    const root = rootRef.current;
    if (!root) return;
    const rb = root.getBoundingClientRect();
    if (!rb.width || !rb.height) return;
    if (e.target.closest?.(".nofx")) {
      root.style.setProperty("--on", "0");
      return;
    }
    root.style.setProperty("--mx", `${((e.clientX - rb.left) / rb.width) * 100}%`);
    root.style.setProperty("--my", `${((e.clientY - rb.top) / rb.height) * 100}%`);
    root.style.setProperty("--on", "1");

    const card = e.target.closest?.(".glow");
    if (card) {
      const b = card.getBoundingClientRect();
      card.style.setProperty("--cx", `${((e.clientX - b.left) / b.width) * 100}%`);
      card.style.setProperty("--cy", `${((e.clientY - b.top) / b.height) * 100}%`);
    }
  }

  function handleMouseLeave() {
    rootRef.current?.style.setProperty("--on", "0");
  }

  return (
    <div
      ref={rootRef}
      className="fp-login-root"
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      {/* BACKGROUND LAYER */}
      <div
        aria-hidden="true"
        style={{ position: "absolute", inset: 0, zIndex: 0, pointerEvents: "none", overflow: "hidden" }}
      >
        <div
          className="fog fog1"
          style={{
            position: "absolute",
            left: -140,
            top: -140,
            width: 560,
            height: 560,
            borderRadius: "50%",
            background: "radial-gradient(circle,rgba(96,165,250,0.5),rgba(96,165,250,0) 65%)",
          }}
        />
        <div
          className="fog fog2"
          style={{
            position: "absolute",
            right: -160,
            bottom: -160,
            width: 620,
            height: 620,
            borderRadius: "50%",
            background: "radial-gradient(circle,rgba(147,197,253,0.75),rgba(147,197,253,0) 65%)",
          }}
        />
        <div
          className="fog fog3"
          style={{
            position: "absolute",
            right: "18%",
            top: -200,
            width: 480,
            height: 480,
            borderRadius: "50%",
            background: "radial-gradient(circle,rgba(191,219,254,0.9),rgba(191,219,254,0) 65%)",
          }}
        />
        <span className="bubble" style={{ left: "6%", width: 18, height: 18, animationDuration: "19s", animationDelay: "-4s" }} />
        <span className="bubble" style={{ left: "17%", width: 34, height: 34, animationDuration: "26s", animationDelay: "-12s" }} />
        <span className="bubble" style={{ left: "31%", width: 12, height: 12, animationDuration: "16s", animationDelay: "-2s" }} />
        <span className="bubble" style={{ left: "48%", width: 44, height: 44, animationDuration: "30s", animationDelay: "-18s" }} />
        <span className="bubble" style={{ left: "63%", width: 20, height: 20, animationDuration: "21s", animationDelay: "-9s" }} />
        <span className="bubble" style={{ left: "78%", width: 30, height: 30, animationDuration: "24s", animationDelay: "-14s" }} />
        <span className="bubble" style={{ left: "91%", width: 14, height: 14, animationDuration: "17s", animationDelay: "-6s" }} />
        <div className="orb" />
      </div>

      {/* LEFT: brand and role overview */}
      <section
        className="leftpanel"
        style={{
          position: "relative",
          zIndex: 1,
          flex: "1 1 520px",
          minWidth: 0,
          boxSizing: "border-box",
          padding: "clamp(20px,5vh,48px) clamp(24px,4vw,56px)",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: "clamp(12px,3vh,40px)",
        }}
      >
        <a
          href="#"
          className="back"
          onClick={(e) => e.preventDefault()}
          style={{
            position: "absolute",
            left: "clamp(24px,4vw,56px)",
            top: "clamp(20px,5vh,48px)",
            gap: 12,
            fontSize: 22,
          }}
        >
          <svg width="38" height="22" viewBox="0 0 76 44" fill="none" aria-hidden="true">
            <rect className="bar1" x="0" y="0" width="50" height="9" rx="4.5" fill="#93a8c4" />
            <rect className="bar2" x="12" y="17" width="63" height="10" rx="5" fill="#1d4ed8" />
            <rect className="bar3" x="4" y="35" width="41" height="9" rx="4.5" fill="#7a93b3" />
          </svg>
          FogPace
        </a>

        <div className="lead" style={{ display: "flex", flexDirection: "column", gap: "clamp(12px,2.6vh,24px)" }}>
          <h1
            className="shine"
            style={{
              margin: 0,
              maxWidth: 560,
              fontSize: "clamp(30px,5.4vh,46px)",
              lineHeight: 1.06,
              letterSpacing: "-0.03em",
              fontWeight: 700,
              color: "#0b1f3a",
              WebkitTextFillColor: "transparent",
              background: "linear-gradient(90deg,#0b1f3a 0%,#1d4ed8 50%,#0b1f3a 100%)",
              backgroundSize: "200% auto",
              WebkitBackgroundClip: "text",
              backgroundClip: "text",
            }}
          >
            Riders report the fog. Police get a fairer roster.
          </h1>
          <p className="lp" style={{ margin: 0, maxWidth: 520, fontSize: 18, lineHeight: 1.55, color: "#334155" }}>
            One sign-in, two roles. What opens after you sign in depends on your account group.
          </p>
          <div
            className="hide-sm"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))",
              gap: 16,
              maxWidth: 640,
            }}
          >
            <div
              className="glow panelcard"
              style={{
                background: "rgba(255,255,255,0.55)",
                WebkitBackdropFilter: "blur(14px) saturate(1.4)",
                backdropFilter: "blur(14px) saturate(1.4)",
                border: "1px solid rgba(255,255,255,0.9)",
                borderRadius: 16,
                padding: "20px 22px",
                display: "flex",
                flexDirection: "column",
                gap: 12,
                boxShadow: "0 18px 36px -26px rgba(29,78,216,0.4)",
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "#1d4ed8" }}>
                Rider group
              </div>
              <ul className="chk">
                <li>Safe pace and honest ETA</li>
                <li>Fog report, only when stopped</li>
                <li>Reports queue offline</li>
              </ul>
            </div>
            <div
              className="glow panelcard"
              style={{
                background: "rgba(255,255,255,0.55)",
                WebkitBackdropFilter: "blur(14px) saturate(1.4)",
                backdropFilter: "blur(14px) saturate(1.4)",
                border: "1px solid rgba(255,255,255,0.9)",
                borderRadius: 16,
                padding: "20px 22px",
                display: "flex",
                flexDirection: "column",
                gap: 12,
                boxShadow: "0 18px 36px -26px rgba(29,78,216,0.4)",
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "#1d4ed8" }}>
                Police group
              </div>
              <ul className="chk">
                <li>Hazard map by junction</li>
                <li>Roster against round-robin</li>
                <li>What-if sliders</li>
                <li>Alerts: approve or dismiss</li>
              </ul>
            </div>
          </div>
        </div>

        <div
          className="hide-sm opt-d"
          style={{
            position: "absolute",
            left: "clamp(24px,4vw,56px)",
            right: "clamp(24px,4vw,56px)",
            bottom: "clamp(20px,5vh,48px)",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "10px 14px",
            fontSize: 14,
            color: "#334155",
          }}
        >
          <span>Every number says where it came from:</span>
          <span style={{ padding: "4px 12px", borderRadius: 999, background: "#1d4ed8", color: "#ffffff", fontWeight: 600, fontSize: 13 }}>
            live
          </span>
          <span style={{ padding: "4px 12px", borderRadius: 999, background: "#bfdbfe", color: "#0b1f3a", fontWeight: 600, fontSize: 13 }}>
            estimate
          </span>
          <span
            style={{
              padding: "4px 12px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.8)",
              border: "1px solid #7b8ba3",
              color: "#0b1f3a",
              fontWeight: 600,
              fontSize: 13,
            }}
          >
            simulated
          </span>
        </div>
      </section>

      {/* RIGHT: sign-in form (frosted glass) */}
      <section
        style={{
          position: "relative",
          zIndex: 1,
          flex: "1 1 440px",
          minWidth: 0,
          boxSizing: "border-box",
          padding: "clamp(16px,4vh,48px) 32px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderLeft: "1px solid rgba(147,197,253,0.55)",
        }}
      >
        <form
          className="card nofx"
          noValidate
          onSubmit={handleSubmit}
          style={{
            width: "100%",
            maxWidth: 460,
            boxSizing: "border-box",
            padding: "clamp(18px,3.6vh,34px)",
            borderRadius: 24,
            display: "flex",
            flexDirection: "column",
            gap: "clamp(10px,2.2vh,22px)",
            background: "rgba(255,255,255,0.62)",
            WebkitBackdropFilter: "blur(20px) saturate(1.5)",
            backdropFilter: "blur(20px) saturate(1.5)",
            border: "1px solid rgba(255,255,255,0.95)",
            boxShadow: "0 32px 64px -32px rgba(29,78,216,0.45),inset 0 1px 0 rgba(255,255,255,0.9)",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <a
              href="#"
              className="show-sm back"
              onClick={(e) => e.preventDefault()}
              style={{ gap: 10, alignSelf: "flex-start", fontSize: 20, marginBottom: 8 }}
            >
              <svg width="34" height="20" viewBox="0 0 76 44" fill="none" aria-hidden="true">
                <rect x="0" y="0" width="50" height="9" rx="4.5" fill="#93a8c4" />
                <rect x="12" y="17" width="63" height="10" rx="5" fill="#1d4ed8" />
                <rect x="4" y="35" width="41" height="9" rx="4.5" fill="#7a93b3" />
              </svg>
              FogPace
            </a>
            <h2 style={{ margin: 0, fontSize: 30, letterSpacing: "-0.025em", lineHeight: 1.15 }}>Sign in</h2>
            <p className="opt-c" style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: "#475569" }}>
              Choose how you use FogPace.
            </p>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 12 }}>
            <button
              type="button"
              className="rolebtn"
              aria-pressed={isRider}
              disabled={loading}
              onClick={() => handleRoleChange("rider")}
            >
              <span className="rolehead">
                <span className="radio" aria-hidden="true" />
                Rider
              </span>
              <span className="rolecap">Safe pace and fog reports</span>
            </button>
            <button
              type="button"
              className="rolebtn"
              aria-pressed={!isRider}
              disabled={loading}
              onClick={() => handleRoleChange("police")}
            >
              <span className="rolehead">
                <span className="radio" aria-hidden="true" />
                Police
              </span>
              <span className="rolecap">Map, roster and alerts</span>
            </button>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="field">
              <label htmlFor="fp-email">Email</label>
              <input
                ref={emailRef}
                id="fp-email"
                className="input"
                type="text"
                inputMode="email"
                spellCheck={false}
                autoCapitalize="none"
                name="email"
                autoComplete="username"
                placeholder="you@example.com"
                value={email}
                disabled={loading}
                aria-invalid={showEmailErr}
                aria-describedby="fp-email-err"
                onChange={(e) => {
                  setEmail(e.target.value);
                  setResetSent(false);
                  setServerErr("");
                }}
                onBlur={() => setTouchedEmail(true)}
              />
              <p id="fp-email-err" className="err" role="alert" hidden={!showEmailErr}>
                {eErr}
              </p>
            </div>

            <div className="field">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <label htmlFor="fp-password">Password</label>
                <button type="button" className="linkbtn" hidden={!authConfigured} onClick={handleForgot}>
                  Forgot password?
                </button>
              </div>
              <div style={{ position: "relative" }}>
                <input
                  ref={passwordRef}
                  id="fp-password"
                  className="input"
                  type={showPw ? "text" : "password"}
                  name="password"
                  autoComplete="current-password"
                  placeholder="Your password"
                  value={password}
                  disabled={loading}
                  aria-invalid={Boolean(displayedPwErr)}
                  aria-describedby="fp-pw-err"
                  style={{ paddingRight: 72 }}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setServerErr("");
                  }}
                  onBlur={() => setTouchedPw(true)}
                />
                <button
                  type="button"
                  className="pwtoggle"
                  aria-label={showPw ? "Hide password" : "Show password"}
                  onClick={() => setShowPw((v) => !v)}
                >
                  {showPw ? "Hide" : "Show"}
                </button>
              </div>
              <p id="fp-pw-err" className="err" role="alert" hidden={!displayedPwErr}>
                {displayedPwErr}
              </p>
              <p className="okmsg" role="status" hidden={!resetSent}>
                If an account exists for this email, a reset code is on its way.
              </p>
            </div>
          </div>

          <button type="submit" className="cta" disabled={loading} aria-busy={loading}>
            <span className="spin" aria-hidden="true" hidden={!loading} />
            <span>
              {loading ? "Signing in\u2026" : isRider ? "Continue as rider" : "Continue as police control room"}
            </span>
          </button>

          <div
            className="opt-a"
            style={{
              fontSize: 14,
              lineHeight: 1.55,
              color: "#475569",
              padding: "14px 16px",
              borderRadius: 12,
              background: "rgba(239,246,255,0.8)",
              border: "1px solid #bfdbfe",
            }}
          >
            {isRider
              ? "Opens the rider app: safe pace, an honest ETA and a fog report when you are stopped."
              : "Opens the control-room console. Your account must be in the police group, or access is refused."}
          </div>

          <div
            role="note"
            hidden={authConfigured}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "10px 14px",
              borderRadius: 12,
              background: "rgba(239,246,255,0.85)",
              border: "1px solid #bfdbfe",
              fontSize: 13,
              lineHeight: 1.45,
              color: "#334155",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none" }}>
              <circle cx="8" cy="8" r="6.5" stroke="#1d4ed8" strokeWidth="1.5" />
              <path d="M8 7.2v3.6" stroke="#1d4ed8" strokeWidth="1.5" strokeLinecap="round" />
              <circle cx="8" cy="4.9" r="0.9" fill="#1d4ed8" />
            </svg>
            <span>
              <strong style={{ color: "#0b1f3a" }}>Demo environment</strong> · Using simulated data · Authentication not configured
            </span>
          </div>
        </form>
      </section>
    </div>
  );
}
