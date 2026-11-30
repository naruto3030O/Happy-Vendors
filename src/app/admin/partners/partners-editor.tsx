"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VersionedSave } from "@/components/admin/versioned-save";
import { firstIssue, PartnersSchema, type Partner } from "@/lib/config/versions";
import { savePartnersAction } from "../actions";

/** Strategic partners (Section 12): priority comes only from a GSTIN AND email-domain match. */
export function PartnersEditor({ current, nextVersion }: { current: Partner[]; nextVersion: number }) {
  const [list, setList] = useState<Partner[]>(current);
  const set = (i: number, patch: Partial<Partner>) => setList((l) => l.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const check = PartnersSchema.safeParse(list);
  return (
    <div className="grid gap-4">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-1 pr-2 font-medium">Legal name</th>
              <th className="py-1 pr-2 font-medium">GSTIN</th>
              <th className="py-1 pr-2 font-medium">Verified email domain</th>
              <th className="py-1 pr-2 font-medium">Tier</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((p, i) => (
              <tr key={i} className="border-t">
                <td className="py-1 pr-2"><Input aria-label="Legal name" value={p.legal_name} onChange={(e) => set(i, { legal_name: e.target.value })} /></td>
                <td className="py-1 pr-2"><Input aria-label="GSTIN" className="tracking-wider" value={p.gstin} onChange={(e) => set(i, { gstin: e.target.value.toUpperCase().replace(/\s/g, "") })} /></td>
                <td className="py-1 pr-2"><Input aria-label="Verified email domain" value={p.verified_domain} onChange={(e) => set(i, { verified_domain: e.target.value.toLowerCase().trim() })} /></td>
                <td className="py-1 pr-2">
                  <select aria-label="Tier" className="h-9 rounded-md border bg-transparent px-2" value={p.tier} onChange={(e) => set(i, { tier: e.target.value as Partner["tier"] })}>
                    <option value="tier1">Tier 1</option>
                    <option value="tier2">Tier 2</option>
                  </select>
                </td>
                <td className="py-1"><Button type="button" variant="ghost" size="sm" onClick={() => setList((l) => l.filter((_, j) => j !== i))}>Remove</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button type="button" variant="outline" className="justify-self-start" onClick={() => setList((l) => [...l, { legal_name: "", gstin: "", verified_domain: "", tier: "tier1" }])}>
        + Add partner
      </Button>
      <VersionedSave
        before={current}
        after={[...list].sort((a, b) => a.legal_name.localeCompare(b.legal_name))}
        nextVersion={nextVersion}
        note="Applies to new runs. A brand name alone never earns priority; it must match both GSTIN and email domain."
        save={(x) => savePartnersAction(x)}
        invalid={check.success ? null : firstIssue(check.error)}
      />
    </div>
  );
}
