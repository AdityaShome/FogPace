import { useRef, useState } from "react";
import { cognitoEnabled, cognitoSignUp } from "./auth";
import ThemeToggle from "./ThemeToggle";
import "./Login.css";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getNameError(v) {
  const s = v.trim();
  if (!s) return "Enter your full name.";
  if (s.length < 2) return "Name must be at least 2 characters.";
  return "";
}

function getEmailError(v) {
  const s = v.trim();
  if (!s) return "Enter your email address.";
  if (!EMAIL_RE.test(s)) return "Enter a valid email, like name@example.com.";
  return "";
}

function getPwError(v) {
  if (!v) return "Create a password.";
  if (v.length < 8) return "Password must be at least 8 characters.";
  return "";
}

function getConfirmError(pw, confirm) {
  if (!confirm) return "Confirm your password.";
  if (pw !== confirm) return "Passwords do not match.";
  return "";
}

function passwordStrength(pw) {
  if (!pw) return { score: 0, label: "", color: "#cbd5e1", width: "0%" };
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { score, label: "Weak — add length, numbers or symbols", color: "#dc2626", width: "25%" };
  if (score === 2) return { score, label: "Fair — add uppercase, numbers or symbols", color: "#d97706", width: "50%" };
  if (score === 3) return { score, label: "Good", color: "#2563eb", width: "75%" };
  return { score, label: "Strong", color: "#16a34a", width: "100%" };
}

export default function Signup({ theme, onToggleTheme, onSwitchToLogin }) {
  const rootRef = useRef(null);
  const nameRef = useRef(null);
  const emailRef = useRef(null);
  const pwRef = useRef(null);
  const confirmRef = useRef(null);

  const [role, setRole] = useState("rider");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [touched, setTouched] = useState({ name: false, email: false, pw: false, confirm: false });
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const isRider = role === "rider";
  const nErr = getNameError(name);
  const eErr = getEmailError(email);
  const pErr = getPwError(password);
  const cErr = getConfirmError(password, confirm);

  const showNErr = Boolean(nErr) && (touched.name || submitted);
  const showEErr = Boolean(eErr) && (touched.email || submitted);
  const showPErr = Boolean(pErr) && (touched.pw || submitted);
  const showCErr = Boolean(cErr) && (touched.confirm || submitted);

  const strength = passwordStrength(password);

  async function handleSubmit(e) {
    e.preventDefault();
    if (loading) return;
    setSubmitted(true);
    setTouched({ name: true, email: true, pw: true, confirm: true });
    setStatusMsg("");
    setErrorMsg("");

    if (nErr || eErr || pErr || cErr) {
      if (nErr) nameRef.current?.focus();
      else if (eErr) emailRef.current?.focus();
      else if (pErr) pwRef.current?.focus();
      else confirmRef.current?.focus();
      return;
    }

    if (!cognitoEnabled) {
      setErrorMsg(
        "Account registration is unavailable because backend authentication is not configured in this environment. Use Sign in to continue."
      );
      return;
    }

    setLoading(true);
    try {
      await cognitoSignUp({ name: name.trim(), email: email.trim(), password, role });
      setStatusMsg(
        isRider
          ? "Account created. Check your email to verify your address, then sign in."
          : "Account created. Police control-room access requires your administrator to assign the police group before sign-in."
      );
    } catch (err) {
      setErrorMsg(err?.message || "Unable to create account.");
    } finally {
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

  return (
    <div
      ref={rootRef}
      className="fp-login-root"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => rootRef.current?.style.setProperty("--on", "0")}
    >
      <ThemeToggle theme={theme} onToggle={onToggleTheme} className="fp-login-theme" />

      {/* BACKGROUND LAYER */}
      <div aria-hidden="true" style={{ position: "absolute", inset: 0, zIndex: 0, pointerEvents: "none", overflow: "hidden" }}>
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
          onClick={(e) => { e.preventDefault(); onSwitchToLogin(); }}
          style={{ position: "absolute", left: "clamp(24px,4vw,56px)", top: "clamp(20px,5vh,48px)", gap: 12, fontSize: 22 }}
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
            Join FogPace for safer fog rides and fairer rosters.
          </h1>
          <p className="lp" style={{ margin: 0, maxWidth: 520, fontSize: 18, lineHeight: 1.55, color: "#334155" }}>
            Access is controlled by your assigned account group. Police control-room access requires administrator group approval.
          </p>
          <div className="hide-sm" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 16, maxWidth: 640 }}>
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
                <li>Safe pace &amp; travel advisory</li>
                <li>Stopped-only fog reporting</li>
                <li>Automatic offline sync</li>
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
                <li>Junction hazard map</li>
                <li>Fairness-first shift roster</li>
                <li>Admin group assignment required</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* RIGHT: sign-up form */}
      <section
        style={{
          position: "relative",
          zIndex: 1,
          flex: "1 1 440px",
          minWidth: 0,
          boxSizing: "border-box",
          padding: "clamp(16px,3vh,36px) 32px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderLeft: "1px solid rgba(147,197,253,0.55)",
          overflowY: "auto",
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
            padding: "clamp(16px,3vh,28px)",
            borderRadius: 24,
            display: "flex",
            flexDirection: "column",
            gap: "clamp(8px,1.6vh,16px)",
            background: "rgba(255,255,255,0.62)",
            WebkitBackdropFilter: "blur(20px) saturate(1.5)",
            backdropFilter: "blur(20px) saturate(1.5)",
            border: "1px solid rgba(255,255,255,0.95)",
            boxShadow: "0 32px 64px -32px rgba(29,78,216,0.45),inset 0 1px 0 rgba(255,255,255,0.9)",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <a
              href="#"
              className="show-sm back"
              onClick={(e) => { e.preventDefault(); onSwitchToLogin(); }}
              style={{ gap: 10, alignSelf: "flex-start", fontSize: 20, marginBottom: 4 }}
            >
              <svg width="34" height="20" viewBox="0 0 76 44" fill="none" aria-hidden="true">
                <rect x="0" y="0" width="50" height="9" rx="4.5" fill="#93a8c4" />
                <rect x="12" y="17" width="63" height="10" rx="5" fill="#1d4ed8" />
                <rect x="4" y="35" width="41" height="9" rx="4.5" fill="#7a93b3" />
              </svg>
              FogPace
            </a>
            <h2 style={{ margin: 0, fontSize: 28, letterSpacing: "-0.025em", lineHeight: 1.15 }}>Create account</h2>
            <p className="opt-c" style={{ margin: 0, fontSize: 14, lineHeight: 1.45, color: "#475569" }}>
              Select your role and fill in your details.
            </p>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 10 }}>
            <button type="button" className="rolebtn" aria-pressed={isRider} disabled={loading} onClick={() => setRole("rider")}>
              <span className="rolehead"><span className="radio" aria-hidden="true" />Rider</span>
              <span className="rolecap">Safe pace &amp; reports</span>
            </button>
            <button type="button" className="rolebtn" aria-pressed={!isRider} disabled={loading} onClick={() => setRole("police")}>
              <span className="rolehead"><span className="radio" aria-hidden="true" />Police</span>
              <span className="rolecap">Requires group approval</span>
            </button>
          </div>

          <div className="field">
            <label htmlFor="su-name">Full name</label>
            <input
              ref={nameRef}
              id="su-name"
              className="input"
              type="text"
              autoComplete="name"
              placeholder="Your full name"
              value={name}
              disabled={loading}
              aria-invalid={showNErr}
              aria-describedby="su-name-err"
              onChange={(e) => setName(e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, name: true }))}
            />
            <p id="su-name-err" className="err" role="alert" hidden={!showNErr}>{nErr}</p>
          </div>

          <div className="field">
            <label htmlFor="su-email">Email</label>
            <input
              ref={emailRef}
              id="su-email"
              className="input"
              type="text"
              inputMode="email"
              spellCheck={false}
              autoCapitalize="none"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              disabled={loading}
              aria-invalid={showEErr}
              aria-describedby="su-email-err"
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, email: true }))}
            />
            <p id="su-email-err" className="err" role="alert" hidden={!showEErr}>{eErr}</p>
          </div>

          <div className="field">
            <label htmlFor="su-password">Password</label>
            <div style={{ position: "relative" }}>
              <input
                ref={pwRef}
                id="su-password"
                className="input"
                type={showPw ? "text" : "password"}
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={password}
                disabled={loading}
                aria-invalid={showPErr}
                aria-describedby="su-pw-err"
                style={{ paddingRight: 72 }}
                onChange={(e) => setPassword(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, pw: true }))}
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
            {password && (
              <div className="strength-wrap" aria-live="polite">
                <div className="strength-track">
                  <div className="strength-fill" style={{ width: strength.width, backgroundColor: strength.color }} />
                </div>
                <span className="strength-label" style={{ color: strength.color }}>
                  Strength: {strength.label}
                </span>
              </div>
            )}
            <p id="su-pw-err" className="err" role="alert" hidden={!showPErr}>{pErr}</p>
          </div>

          <div className="field">
            <label htmlFor="su-confirm">Confirm password</label>
            <div style={{ position: "relative" }}>
              <input
                ref={confirmRef}
                id="su-confirm"
                className="input"
                type={showConfirm ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Re-enter password"
                value={confirm}
                disabled={loading}
                aria-invalid={showCErr}
                aria-describedby="su-confirm-err"
                style={{ paddingRight: 72 }}
                onChange={(e) => setConfirm(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
              />
              <button
                type="button"
                className="pwtoggle"
                aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                onClick={() => setShowConfirm((v) => !v)}
              >
                {showConfirm ? "Hide" : "Show"}
              </button>
            </div>
            <p id="su-confirm-err" className="err" role="alert" hidden={!showCErr}>{cErr}</p>
          </div>

          {errorMsg && <p className="err" role="alert">{errorMsg}</p>}
          {statusMsg && <div className="info-box" role="status">{statusMsg}</div>}

          <button type="submit" className="cta" disabled={loading} aria-busy={loading}>
            <span className="spin" aria-hidden="true" hidden={!loading} />
            <span>{loading ? "Creating account\u2026" : "Create account"}</span>
          </button>

          <p className="auth-switch">
            Already have an account?{" "}
            <button type="button" className="linkbtn" onClick={onSwitchToLogin}>
              Sign in
            </button>
          </p>
        </form>
      </section>
    </div>
  );
}
