"use client";

import { useState } from "react";
import { DevOnly } from "@/components/hv/dev-mode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VersionedSave } from "@/components/admin/versioned-save";
import { ChecklistSchema, firstIssue } from "@/lib/config/versions";
import { ENTITY_TYPES } from "@/lib/vendor/form";
import { ENTITY_LABELS, type EntityType } from "@/lib/validators";
import type { ChecklistItem } from "@/lib/review/case";
import { saveChecklistAction } from "../actions";

const keyFrom = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 50) || "item";

/** Checklist builder (Section 11): add / remove / reorder, required, "applies when" business type. */
export function ChecklistEditor({ current, nextVersion }: { current: ChecklistItem[]; nextVersion: number }) {
  const [items, setItems] = useState<(ChecklistItem & { isNew?: boolean })[]>(current);
  const update = (i: number, patch: Partial<ChecklistItem>) => setItems((list) => list.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const move = (i: number, by: number) => setItems((list) => {
    const n = [...list];
    const [x] = n.splice(i, 1);
    n.splice(Math.max(0, Math.min(n.length, i + by)), 0, x);
    return n;
  });
  const clean = items.map(({ isNew: _n, ...rest }) => { void _n; return rest; });
  const check = ChecklistSchema.safeParse(clean);

  return (
    <div className="grid gap-4">
      <ol className="grid gap-2">
        {items.map((it, i) => (
          <li key={i} className="grid gap-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">{i + 1}.</span>
              <Input aria-label={`Item ${i + 1} label`} className="min-w-64 flex-1" value={it.label} onChange={(e) => update(i, { label: e.target.value, ...(it.isNew ? { key: keyFrom(e.target.value) } : {}) })} />
              <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={it.required} onChange={(e) => update(i, { required: e.target.checked })} /> Required</label>
              <Button type="button" size="sm" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
              <Button type="button" size="sm" variant="ghost" aria-label="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)}>↓</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setItems((l) => l.filter((_, j) => j !== i))}>Remove</Button>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <DevOnly><span className="text-sm text-soft">{it.key}</span></DevOnly>
              <span className="text-muted-foreground">Applies to:</span>
              <label className="flex items-center gap-1"><input type="radio" checked={!it.applies_when} onChange={() => update(i, { applies_when: null })} /> every business</label>
              <label className="flex items-center gap-1"><input type="radio" checked={!!it.applies_when} onChange={() => update(i, { applies_when: { entity_types: ["private_limited", "public_limited"] } })} /> only:</label>
              {it.applies_when &&
                ENTITY_TYPES.map((e) => (
                  <label key={e} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={it.applies_when!.entity_types?.includes(e) ?? false}
                      onChange={(ev) => update(i, { applies_when: { entity_types: ev.target.checked ? [...(it.applies_when!.entity_types ?? []), e] : (it.applies_when!.entity_types ?? []).filter((x) => x !== e) } })}
                    />
                    {ENTITY_LABELS[e as EntityType]}
                  </label>
                ))}
            </div>
          </li>
        ))}
      </ol>
      <Button type="button" variant="outline" className="justify-self-start" onClick={() => setItems((l) => [...l, { key: `item_${l.length + 1}`, label: "", required: true, applies_when: null, isNew: true }])}>
        + Add item
      </Button>
      <VersionedSave before={current} after={clean} nextVersion={nextVersion} note="Applies to every case reviewed from now on. Approve stays blocked until every required item that applies is ticked." save={(d) => saveChecklistAction(d)} invalid={check.success ? null : firstIssue(check.error)} />
    </div>
  );
}
