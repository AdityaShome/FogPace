export function rosterToCsv(assignments, junctionNames = {}, officerNames = {}) {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["slot", "junction_id", "junction", "officer_id", "officer", "hazard", "fitness"]];
  for (const a of assignments)
    rows.push([a.slot, a.junction_id, junctionNames[a.junction_id], a.officer_id, a.officer_id == null ? "UNSTAFFED" : officerNames[a.officer_id], a.hazard, a.fitness]);
  return rows.map((r) => r.map(esc).join(",")).join("\r\n");
}

export function sameShare(prev, next) {
  if (!prev || !next) return null;
  const key = (a) => `${a.slot}|${a.junction_id}`;
  const p = new Map(prev.map((a) => [key(a), a.officer_id]));
  const same = next.filter((a) => p.get(key(a)) === a.officer_id).length;
  return next.length ? Math.round((100 * same) / next.length) : null;
}

export function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}
