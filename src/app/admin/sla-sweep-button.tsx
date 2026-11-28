"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { runSlaSweepAction } from "./actions";

/** Run the 15-minute SLA job now (Section 7.1) — for demos and after changing availability. */
export function SlaSweepButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-2">
      {msg && <span role="status" className="text-xs text-muted-foreground">{msg}</span>}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = await runSlaSweepAction();
          setBusy(false);
          if (!r.ok) return setMsg(`✖ ${r.error}`);
          const x = r.report;
          setMsg(`${x.openCases} open · ${x.assigned + x.reassigned} (re)assigned · ${x.reminders} reminders · ${x.urgent} urgent · ${x.breaches} escalations · ${x.digests} digests · ${x.duplicatesSkipped} already sent`);
          router.refresh();
        }}
      >
        {busy ? "Running…" : "Run SLA check now"}
      </Button>
    </div>
  );
}
