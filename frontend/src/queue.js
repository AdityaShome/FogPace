// Offline report queue: reports taken without network are sent later; expired ones are dropped.
const KEY = "fogpace.queue";
export const TTL_MS = 15 * 60 * 1000;

const read = (store) => { try { return JSON.parse(store.getItem(KEY)) || []; } catch { return []; } };
const write = (store, q) => store.setItem(KEY, JSON.stringify(q));

export const enqueue = (store, report, now = Date.now()) => write(store, [...read(store), { ...report, at: now }]);
export const pending = (store) => read(store).length;

/** Send queued reports in order; stop at the first network failure; drop expired ones. */
export async function flush(store, send, now = Date.now()) {
  const q = read(store).filter((r) => now - r.at < TTL_MS);
  const left = [];
  let sent = 0;
  for (let i = 0; i < q.length; i++) {
    try {
      const { at, ...body } = q[i];
      await send({ ...body, ts: new Date(at).toISOString() });
      sent++;
    } catch (e) {
      if (e.status >= 400 && e.status < 500) continue;   // rejected by server: drop, don't retry forever
      left.push(...q.slice(i));
      break;
    }
  }
  write(store, left);
  return { sent, left: left.length };
}
