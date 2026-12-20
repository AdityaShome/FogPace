// Dev login builds an unsigned token the local backend accepts (see backend/app/auth.py dev_token).
// Cognito login uses USER_PASSWORD_AUTH and keeps the ID token (it carries cognito:groups).
const KEY = "fogpace.session";
const region = import.meta.env.VITE_COGNITO_REGION;
const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID;
export const cognitoEnabled = Boolean(clientId);

const b64 = (o) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function decodeClaims(token) {
  try {
    const p = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(p + "=".repeat((4 - (p.length % 4)) % 4)));
  } catch { return {}; }
}

export function devLogin(role) {
  const sub = `dev-${Math.random().toString(16).slice(2, 10)}`;
  const token = `${b64({ alg: "none" })}.${b64({ sub, "cognito:groups": [role] })}.`;
  return save({ token, role });
}

export async function cognitoLogin(email, password) {
  const r = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth" },
    body: JSON.stringify({ AuthFlow: "USER_PASSWORD_AUTH", ClientId: clientId, AuthParameters: { USERNAME: email, PASSWORD: password } }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.message || "Login failed");
  if (data.ChallengeName) throw new Error("Account needs a password change before first login");
  const token = data.AuthenticationResult.IdToken;
  const groups = decodeClaims(token)["cognito:groups"] || [];
  const role = groups.includes("police") ? "police" : groups.includes("rider") ? "rider" : null;
  if (!role) throw new Error("This account is not in the rider or police group");
  return save({ token, role });
}

export async function cognitoSignUp({ name, email, password }) {
  if (!cognitoEnabled) throw new Error("Backend authentication is not configured.");
  const r = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": "AWSCognitoIdentityProviderService.SignUp" },
    body: JSON.stringify({
      ClientId: clientId,
      Username: email,
      Password: password,
      UserAttributes: [{ Name: "name", Value: name }, { Name: "email", Value: email }],
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.message || "Sign up failed");
  return data;
}

function save(s) { localStorage.setItem(KEY, JSON.stringify(s)); return s; }
export const loadSession = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
export const logout = () => localStorage.removeItem(KEY);
