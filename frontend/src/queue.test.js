import { describe, expect, it } from "vitest";
import { enqueue, flush, pending, TTL_MS } from "./queue";
import { rosterToCsv, sameShare } from "./console/csv";

const mem = () => { const m = {}; return { getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = v; } }; };
const rep = { lat: 1, lng: 2, vis_class: "lt50", speed_kmh: 0 };

describe("offline queue", () => {
  it("sends queued reports in order and empties the queue", async () => {
    const s = mem(), sent = [];
    enqueue(s, rep, 1000); enqueue(s, { ...rep, vis_class: "lt200" }, 2000);
    const r = await flush(s, async (b) => sent.push(b.vis_class), 3000);
    expect(sent).toEqual(["lt50", "lt200"]); expect(r).toEqual({ sent: 2, left: 0 }); expect(pending(s)).toBe(0);
  });
  it("drops expired reports", async () => {
    const s = mem(); enqueue(s, rep, 0);
    const r = await flush(s, async () => { throw new Error("should not send"); }, TTL_MS + 1);
    expect(r).toEqual({ sent: 0, left: 0 });
  });
  it("keeps reports on network failure, drops ones the server rejects", async () => {
    const s = mem(); enqueue(s, rep, 1000); enqueue(s, rep, 1001);
    expect((await flush(s, async () => { throw Object.assign(new Error("net"), { status: 0 }); }, 2000)).left).toBe(2);
    expect((await flush(s, async () => { throw Object.assign(new Error("bad"), { status: 400 }); }, 2000)).left).toBe(0);
  });
});

describe("csv and what-if", () => {
  it("escapes csv and computes unchanged share", () => {
    const a = [{ slot: "22:00", junction_id: "J1", officer_id: "O1", hazard: 0.5, fitness: 0.8 }];
    expect(rosterToCsv(a, { J1: 'Ring "Road"' }, { O1: "A" })).toContain('"Ring ""Road"""');
    expect(sameShare(a, [{ ...a[0] }])).toBe(100);
    expect(sameShare(a, [{ ...a[0], officer_id: "O2" }])).toBe(0);
  });
});
