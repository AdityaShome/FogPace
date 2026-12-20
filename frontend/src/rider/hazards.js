// Hazards a rider can report. "road" hazards say nothing about visibility, so they never change a fog band.
export const HAZARDS = [
  { v: "fog", label: "Fog", icon: "🌫️" },
  { v: "smog", label: "Smog / haze", icon: "🏭" },
  { v: "rain", label: "Heavy rain", icon: "🌧️" },
  { v: "dust", label: "Dust / smoke", icon: "💨" },
  { v: "slippery", label: "Slippery road", icon: "⚠️", road: true },
  { v: "waterlogging", label: "Waterlogging", icon: "🌊", road: true },
];
export const HAZARD = Object.fromEntries(HAZARDS.map((h) => [h.v, h]));
export const isRoad = (v) => !!HAZARD[v]?.road;

const VOTED_KEY = "fogpace.voted";
export function loadVoted() {
  try { const v = JSON.parse(localStorage.getItem(VOTED_KEY)); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function saveVoted(list) {
  try { localStorage.setItem(VOTED_KEY, JSON.stringify(list.slice(-100))); } catch { /* storage full */ }
}
