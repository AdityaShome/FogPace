import { loadSession } from "./auth";
import { mock } from "./mock/engine";
import { boundsParams } from "./console/zones";

const BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
export const usingMock = !BASE;

async function call(method, path, body) {
  const s = loadSession();
  const r = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${s?.token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.message || `Request failed (${r.status})`), { status: r.status });
  return data;
}
const qs = (o) => new URLSearchParams(o).toString();

const real = {
  postReport: (b) => call("POST", "/reports", b),
  voteReport: (id, vote) => call("POST", `/reports/${encodeURIComponent(id)}/vote`, { vote }),
  advice: (q) => call("GET", `/rider/advice?${qs(q)}`),
  nearby: () => call("GET", "/rider/junctions"),
  reports: () => call("GET", "/rider/reports"),
  readings: ({ lat, lng }) => call("GET", `/rider/readings?${qs({ lat, lng })}`),
  photoCheck: (image_base64) => call("POST", "/rider/photo-check", { image_base64 }),
  junctions: () => call("GET", "/junctions"),
  junctionDetail: (id) => call("GET", `/junctions/${encodeURIComponent(id)}/detail`),
  riderJunctionDetail: (id) => call("GET", `/rider/junctions/${encodeURIComponent(id)}/detail`),
  me: () => call("GET", "/me"),
  saveProfile: (b) => call("POST", "/me/profile", b),
  myShift: () => call("GET", "/me/shift"),
  officers: () => call("GET", "/officers"),
  addOfficer: (b) => call("POST", "/officers", b),
  roster: (b) => call("POST", "/roster", b),
  saveOfficerWeights: (id, weights) => call("PUT", `/officers/${id}/weights`, { weights }),
  zonesCities: () => call("GET", "/zones/cities"),
  zonesCityJunctions: (id, hour) => call("GET", `/zones/city/${encodeURIComponent(id)}/junctions?${qs({ hour })}`),
  zonesJunctions: (b, zoom, hour) => call("GET", `/zones/junctions?${qs(boundsParams(b, zoom, hour))}`),
  shareLocation: (b) => call("POST", "/rider/location", b),
  stopSharing: (session) => call("DELETE", `/rider/location?${qs({ session })}`),
  liveRiders: (session) => call("GET", `/rider/live?${qs({ session })}`),
  liveRidersPolice: () => call("GET", "/live/riders"),
  alerts: () => call("GET", "/alerts"),
  decide: (id, action) => call("POST", `/alerts/${id}/decision`, { action }),
};

export const api = usingMock ? mock : real;
