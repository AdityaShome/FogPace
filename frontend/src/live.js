// Pure helpers for opt-in live rider locations.
export function newSession() {
  const a = new Uint8Array(12);
  (globalThis.crypto || { getRandomValues: (x) => x.map(() => Math.random() * 256) }).getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const riderTip = (r) =>
  `${r.label} - ${r.moving ? `moving ${Math.round(r.speed_kmh)} km/h` : "stopped"}${r.simulated ? " (simulated)" : ""}`;

export const CONSENT = "Other riders and the control room see a dot at your position while this is on. Nothing is kept after you stop or after 2 minutes without updates. No name is shown.";
export const PRIVACY_NOTE = "Only riders who opted in are shown. No trails, no names.";
