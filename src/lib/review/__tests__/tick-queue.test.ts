/** QA 4: rapid tick/untick — saves go out in order and the last action wins. */
import { describe, expect, it } from "vitest";
import { TickQueue, type SaveState, type TickResult } from "../tick-queue";

type Server = Record<string, { checked: boolean; seq: number }>;

/** A fake server with the same rule as tickChecklist: an older seq never overwrites a newer one. */
function fakeServer(opts: { delays?: number[]; failFirst?: number } = {}) {
  const stored: Server = {};
  let call = 0;
  const sent: { key: string; checked: boolean; seq: number }[] = [];
  const requests: number[] = [];
  const send = async (items: { key: string; checked: boolean; seq: number }[]): Promise<TickResult<Server>> => {
    const n = call++;
    requests.push(items.length);
    sent.push(...items);
    await new Promise((r) => setTimeout(r, opts.delays?.[n] ?? 1));
    if (opts.failFirst && n < opts.failFirst) return { ok: false, error: "Network problem" };
    for (const { key, checked, seq } of items) if (!stored[key] || stored[key].seq < seq) stored[key] = { checked, seq };
    return { ok: true, ticks: { ...stored } };
  };
  return { stored, sent, send, requests };
}

describe("checklist save queue", () => {
  it("tick/untick/tick/untick quickly: the server ends unticked, with at most two saves", async () => {
    const s = fakeServer({ delays: [30, 1, 1, 1] });
    const states: SaveState[] = [];
    let clock = 1000;
    const q = new TickQueue<Server>(s.send, (_, st) => states.push(st), () => clock++);
    q.set("pan_verified", true);
    q.set("pan_verified", false);
    q.set("pan_verified", true);
    await q.set("pan_verified", false);
    expect(s.stored.pan_verified.checked).toBe(false);
    expect(s.sent.length).toBeLessThanOrEqual(2);
    expect(states.at(-1)).toBe("saved");
    expect(q.pending("pan_verified")).toBe(false);
  });

  it("a slow response for an older action never shows as the final state", async () => {
    const s = fakeServer({ delays: [40, 1] });
    const results: { key: string; st: SaveState; checked?: boolean }[] = [];
    const q = new TickQueue<Server>(s.send, (key, st, r) => results.push({ key, st, checked: r?.ticks?.[key]?.checked }));
    q.set("gstin_matches", true);
    await new Promise((r) => setTimeout(r, 5)); // the first save is in flight
    await q.set("gstin_matches", false);
    const saved = results.filter((r) => r.st === "saved");
    expect(saved.map((r) => r.checked)).toEqual([false]); // the true-response was ignored as stale
    expect(s.stored.gstin_matches.checked).toBe(false);
  });

  it("six quick ticks on different items: none lost, at most two requests", async () => {
    const s = fakeServer({ delays: [20, 1, 1] });
    const q = new TickQueue<Server>(s.send, () => {});
    for (const k of ["a", "b", "c", "d", "e"]) q.set(k, true);
    expect(q.anyPending()).toBe(true);
    await q.set("f", true);
    expect(Object.fromEntries(Object.entries(s.stored).map(([k, v]) => [k, v.checked]))).toEqual({ a: true, b: true, c: true, d: true, e: true, f: true });
    expect(s.requests.length).toBeLessThanOrEqual(2); // the first item alone, then the other five together
    expect(q.anyPending()).toBe(false);
  });

  it("a failed save says so and Retry sends the last wish again", async () => {
    const s = fakeServer({ failFirst: 1 });
    const states: SaveState[] = [];
    const q = new TickQueue<Server>(s.send, (_, st) => states.push(st));
    await q.set("address_verified", true);
    expect(states.at(-1)).toBe("error");
    expect(q.pending("address_verified")).toBe(true);
    await q.retry("address_verified");
    expect(states.at(-1)).toBe("saved");
    expect(s.stored.address_verified.checked).toBe(true);
  });

  it("fast reload: ticks behind a slow save are sent on page hide and none are lost (QA final 1)", async () => {
    const s = fakeServer({ delays: [2_000] }); // the first save hasn't answered when the page reloads
    const q = new TickQueue<Server>(s.send, () => {});
    void q.set("legal_name_verified", true); // goes out at once
    void q.set("gstin_matches", true); // queued behind the slow save
    void q.set("pan_verified", true);
    await new Promise((r) => setTimeout(r, 5));
    expect(s.requests).toEqual([1]); // the first change was sent immediately, alone
    // pagehide → the case view posts queue.unsaved() with keepalive
    const exit = q.unsaved();
    expect(exit.map((i) => i.key).sort()).toEqual(["gstin_matches", "legal_name_verified", "pan_verified"]);
    await s.send(exit); // what /api/checklist saves (same latest-wins rule)
    expect(Object.keys(s.stored).sort()).toEqual(["gstin_matches", "legal_name_verified", "pan_verified"]);
  });
});
