/**
 * In-memory stand-in for the Supabase client, for integration tests of the whole pipeline
 * (orchestrator + all 14 stages + submission service) without a network or a database.
 *
 * It implements only the slice of the PostgREST query builder this codebase uses:
 *   from(t).select/insert/update/upsert/delete, eq/neq/in/not(in)/is/like/gte/lte/gt/lt,
 *   order, limit, single, maybeSingle, { count: "exact", head: true },
 *   one level of embedded many-to-one joins ("vendors!inner(id, legal_name)"),
 * plus storage.from(bucket).upload/download/list/remove.
 * Column lists are not projected (rows come back whole) — extra columns are harmless to callers.
 * RLS is NOT simulated: it is tested against real Postgres in supabase/tests/rls.test.mjs.
 */
import { randomUUID } from "node:crypto";

type Row = Record<string, unknown>;
type Result = { data: unknown; error: { message: string; code?: string } | null; count?: number | null };

const DEFAULTS: Record<string, () => Row> = {
  vendors: () => ({ status: "draft", priority_score: 0, priority_reasons: [], is_strategic: false }),
  runs: () => ({ status: "queued", decision: null, assigned_to: null, entered_review_at: null, due_at: null, sla_tier: null, started_at: null, finished_at: null, duration_ms: null }),
  findings: () => ({ resolved: false }),
  risk_flags: () => ({ resolved: false }),
  profiles: () => ({ is_out_of_office: false, mute_non_urgent: false }),
  reviews: () => ({ checklist: {}, overrode_ai: false }),
};
/** ON DELETE CASCADE foreign keys, as in supabase/migrations (child table → its FK column). */
const CASCADE: Record<string, [string, string][]> = {
  vendors: [["bank_accounts", "vendor_id"], ["submissions", "vendor_id"], ["messages", "vendor_id"], ["risk_flags", "vendor_id"]],
  submissions: [["documents", "submission_id"], ["runs", "submission_id"]],
  runs: [["run_stages", "run_id"], ["findings", "run_id"], ["reviews", "run_id"], ["notifications", "run_id"], ["review_progress", "run_id"]],
};
/** Unique keys; "a,b" is a composite key (skipped when any part is null, as in Postgres). */
const UNIQUE: Record<string, string[]> = {
  runs: ["idempotency_key"],
  gst_registry_mock: ["gstin"],
  strategic_partners: ["gstin"],
  settings: ["key"],
  notifications: ["run_id,recipient_id,type", "recipient_id,digest_date"],
  review_progress: ["run_id"],
  config_versions: ["kind,version"],
  rules_config: ["version"],
  checklist_config: ["version"],
};

export class MemoryDb {
  readonly tables = new Map<string, Row[]>();
  readonly files = new Map<string, { bytes: Uint8Array; contentType: string }>();
  private tick = 0;

  /** Strictly increasing timestamps so "order by created_at" is deterministic. */
  stamp(): string {
    return new Date(Date.UTC(2026, 10, 28, 6, 0, 0) + this.tick++ * 10).toISOString();
  }

  /** Delete rows and cascade like Postgres would. */
  deleteWhere(table: string, match: (r: Row) => boolean): number {
    const t = this.rows(table);
    const gone = t.filter(match);
    t.splice(0, t.length, ...t.filter((r) => !match(r)));
    const ids = new Set(gone.map((r) => r.id));
    for (const [child, fk] of CASCADE[table] ?? []) if (ids.size) this.deleteWhere(child, (r) => ids.has(r[fk]));
    return gone.length;
  }

  rows(table: string): Row[] {
    let t = this.tables.get(table);
    if (!t) this.tables.set(table, (t = []));
    return t;
  }

  from(table: string) {
    return new Query(this, table);
  }

  readonly storage = {
    from: (bucket: string) => ({
      upload: async (path: string, bytes: Uint8Array, opts?: { contentType?: string }) => {
        this.files.set(`${bucket}/${path}`, { bytes: new Uint8Array(bytes), contentType: opts?.contentType ?? "application/octet-stream" });
        return { data: { path }, error: null };
      },
      download: async (path: string) => {
        const f = this.files.get(`${bucket}/${path}`);
        if (!f) return { data: null, error: { message: "Object not found" } };
        return { data: new Blob([f.bytes as BlobPart], { type: f.contentType }), error: null };
      },
      list: async (prefix: string) => ({
        data: [...this.files.keys()].filter((k) => k.startsWith(`${bucket}/${prefix}/`)).map((k) => ({ name: k.slice(`${bucket}/${prefix}/`.length) })),
        error: null,
      }),
      remove: async (paths: string[]) => {
        for (const p of paths) this.files.delete(`${bucket}/${p}`);
        return { data: null, error: null };
      },
    }),
  };
}

type Embed = { name: string; inner: boolean };

function parseEmbeds(cols: string | undefined): Embed[] {
  const out: Embed[] = [];
  for (const m of (cols ?? "").matchAll(/(\w+)(!inner)?\s*\(/g)) out.push({ name: m[1], inner: !!m[2] });
  return out;
}

class Query implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private payload: Row[] = [];
  private patch: Row = {};
  private filters: ((r: Row) => boolean)[] = [];
  private orders: { col: string; asc: boolean }[] = [];
  private max?: number;
  private returning = false;
  private cols?: string;
  private countMode = false;
  private headOnly = false;
  private mode: "many" | "single" | "maybe" = "many";
  private onConflict?: string;
  private ignoreDup = false;

  constructor(
    private readonly db: MemoryDb,
    private readonly table: string,
  ) {}

  select(cols?: string, opts?: { count?: string; head?: boolean }) {
    if (this.op === "select") this.cols = cols;
    else this.returning = true;
    if (opts?.count) this.countMode = true;
    if (opts?.head) this.headOnly = true;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.op = "insert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(rows: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.ignoreDup = !!opts?.ignoreDuplicates;
    this.op = "upsert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.onConflict = opts?.onConflict;
    return this;
  }
  update(patch: Row) {
    this.op = "update";
    this.patch = patch;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(c: string, v: unknown) {
    this.filters.push((r) => r[c] === v);
    return this;
  }
  neq(c: string, v: unknown) {
    this.filters.push((r) => r[c] !== v);
    return this;
  }
  in(c: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[c]));
    return this;
  }
  is(c: string, v: unknown) {
    this.filters.push((r) => (r[c] ?? null) === v);
    return this;
  }
  not(c: string, op: string, v: unknown) {
    if (op === "in") {
      const list = String(v).replace(/^\(|\)$/g, "").split(",").map((s) => s.trim());
      this.filters.push((r) => !list.includes(String(r[c])));
    } else if (op === "is") this.filters.push((r) => (r[c] ?? null) !== v);
    else this.filters.push((r) => r[c] !== v);
    return this;
  }
  like(c: string, pattern: string) {
    const re = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".")}$`);
    this.filters.push((r) => re.test(String(r[c] ?? "")));
    return this;
  }
  gte(c: string, v: string | number) {
    this.filters.push((r) => (r[c] as string | number) >= v);
    return this;
  }
  lte(c: string, v: string | number) {
    this.filters.push((r) => (r[c] as string | number) <= v);
    return this;
  }
  gt(c: string, v: string | number) {
    this.filters.push((r) => (r[c] as string | number) > v);
    return this;
  }
  lt(c: string, v: string | number) {
    this.filters.push((r) => (r[c] as string | number) < v);
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, asc: opts?.ascending !== false });
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  single() {
    this.mode = "single";
    return this;
  }
  maybeSingle() {
    this.mode = "maybe";
    return this;
  }

  then<A = Result, B = never>(onOk?: ((v: Result) => A | PromiseLike<A>) | null, onErr?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.run())
      .then(onOk, onErr);
  }

  private matches(r: Row) {
    return this.filters.every((f) => f(r));
  }

  private withEmbeds(rows: Row[]): Row[] {
    const embeds = parseEmbeds(this.cols);
    if (!embeds.length) return rows.map((r) => ({ ...r }));
    const out: Row[] = [];
    for (const r of rows) {
      const copy: Row = { ...r };
      let keep = true;
      for (const e of embeds) {
        const fk = `${e.name.replace(/s$/, "")}_id`;
        const target = this.db.rows(e.name).find((x) => x.id === r[fk]) ?? null;
        if (!target && e.inner) keep = false;
        copy[e.name] = target ? { ...target } : null;
      }
      if (keep) out.push(copy);
    }
    return out;
  }

  private shape(rows: Row[]): Result {
    if (this.mode === "single") {
      if (rows.length !== 1) return { data: null, error: { message: `JSON object requested, ${rows.length} rows returned`, code: "PGRST116" } };
      return { data: rows[0], error: null };
    }
    if (this.mode === "maybe") {
      if (rows.length > 1) return { data: null, error: { message: `JSON object requested, ${rows.length} rows returned`, code: "PGRST116" } };
      return { data: rows[0] ?? null, error: null };
    }
    return { data: rows, error: null };
  }

  private run(): Result {
    const table = this.db.rows(this.table);
    switch (this.op) {
      case "select": {
        let rows = this.withEmbeds(table.filter((r) => this.matches(r)));
        for (const o of [...this.orders].reverse()) {
          rows = [...rows].sort((a, b) => {
            const x = a[o.col] as string | number | null;
            const y = b[o.col] as string | number | null;
            if (x === y) return 0;
            if (x === null || x === undefined) return 1;
            if (y === null || y === undefined) return -1;
            return (x < y ? -1 : 1) * (o.asc ? 1 : -1);
          });
        }
        if (this.max !== undefined) rows = rows.slice(0, this.max);
        if (this.countMode && this.headOnly) return { data: null, error: null, count: rows.length };
        const res = this.shape(rows);
        return this.countMode ? { ...res, count: rows.length } : res;
      }
      case "insert":
      case "upsert": {
        const inserted: Row[] = [];
        for (const p of this.payload) {
          if (this.op === "upsert") {
            const key = this.onConflict ?? "id";
            const keys = key.split(",").map((k) => k.trim());
            const existing = table.find((r) => keys.every((k) => r[k] === p[k]));
            if (existing) {
              if (this.ignoreDup) continue;
              Object.assign(existing, p);
              inserted.push(existing);
              continue;
            }
          }
          for (const u of UNIQUE[this.table] ?? []) {
            const cols = u.split(",");
            if (cols.some((c) => p[c] === null || p[c] === undefined)) continue;
            if (table.some((r) => cols.every((c) => r[c] === p[c]))) {
              return { data: null, error: { message: `duplicate key value violates unique constraint on ${this.table}(${u})`, code: "23505" } };
            }
          }
          const row: Row = { id: randomUUID(), created_at: this.db.stamp(), ...(DEFAULTS[this.table]?.() ?? {}), ...p };
          table.push(row);
          inserted.push(row);
        }
        return this.returning ? this.shape(inserted.map((r) => ({ ...r }))) : { data: null, error: null };
      }
      case "update": {
        const hit = table.filter((r) => this.matches(r));
        for (const r of hit) Object.assign(r, this.patch);
        return this.returning ? this.shape(hit.map((r) => ({ ...r }))) : { data: null, error: null };
      }
      case "delete": {
        const removed = this.db.deleteWhere(this.table, (r) => this.matches(r));
        return { data: null, error: null, count: removed };
      }
    }
  }
}
