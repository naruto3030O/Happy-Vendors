/**
 * Checklist saves from the case view, in order (QA: rapid tick/untick left the wrong state after a
 * reload).
 *
 *  - One save at a time per case: the server writes the whole checklist row, so two saves in flight
 *    could overwrite each other.
 *  - Last action wins: each action gets a rising sequence number. Before a save is sent, it picks up
 *    the newest wish for that item, so five quick toggles send at most two saves, and a response
 *    for an older action never changes what the screen shows.
 *  - The server also ignores a save whose sequence is older than the one it stored (tickChecklist).
 *
 * Pure (no React), so the ordering is unit-tested.
 */
export type SaveState = "saving" | "saved" | "error";
export type TickResult<T> = { ok: true; ticks: T } | { ok: false; error: string };

export class TickQueue<T> {
  private desired = new Map<string, { checked: boolean; seq: number }>();
  private sent = new Map<string, number>();
  private confirmed = new Map<string, number>();
  private chain: Promise<void> = Promise.resolve();
  private lastSeq = 0;

  constructor(
    /** Saves every item still pending in one request (one write on the server). */
    private readonly send: (items: { key: string; checked: boolean; seq: number }[]) => Promise<TickResult<T>>,
    private readonly onState: (key: string, state: SaveState, result?: { ticks?: T; error?: string }) => void,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Record the reviewer's latest wish for an item and queue its save. Resolves when the queue drains. */
  set(key: string, checked: boolean): Promise<void> {
    // Time-based so a later page load (new queue) still outranks earlier saves.
    const seq = (this.lastSeq = Math.max(this.now(), this.lastSeq + 1));
    this.desired.set(key, { checked, seq });
    this.onState(key, "saving");
    this.chain = this.chain.then(() => this.flush());
    return this.chain;
  }

  /** Try the last wish again after "Couldn't save". */
  retry(key: string): Promise<void> {
    const d = this.desired.get(key);
    return d ? this.set(key, d.checked) : Promise.resolve();
  }

  /** True while the item has a wish the server hasn't confirmed (keep the local value on screen). */
  pending(key: string): boolean {
    const d = this.desired.get(key);
    return !!d && this.confirmed.get(key) !== d.seq;
  }

  /** True while any item has an unconfirmed wish. */
  anyPending(): boolean {
    return [...this.desired.keys()].some((k) => this.pending(k));
  }

  private async flush() {
    // Everything not yet sent goes out together; a batch already covering an item is skipped.
    const batch = [...this.desired.entries()].filter(([k, d]) => this.sent.get(k) !== d.seq).map(([key, d]) => ({ key, checked: d.checked, seq: d.seq }));
    if (!batch.length) return;
    for (const b of batch) this.sent.set(b.key, b.seq);
    let r: TickResult<T>;
    try {
      r = await this.send(batch);
    } catch {
      r = { ok: false, error: "Network problem" };
    }
    for (const b of batch) {
      if (this.desired.get(b.key)?.seq !== b.seq) continue; // stale: a newer action is queued behind this one
      if (r.ok) {
        this.confirmed.set(b.key, b.seq);
        this.onState(b.key, "saved", { ticks: r.ticks });
      } else this.onState(b.key, "error", { error: r.error });
    }
  }
}
