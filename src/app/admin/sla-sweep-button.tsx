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
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = await runSlaSweepAction();
          setBusy(false);
          if (!r.ok) return setMsg(r.error);
          const x = r.report;
          setMsg(`Done: ${x.openCases} open case${x.openCases === 1 ? "" : "s"} checked · ${x.reminders + x.urgent + x.breaches} reminder${x.reminders + x.urgent + x.breaches === 1 ? "" : "s"} sent · ${x.assigned + x.reassigned} assigned`);
          router.refresh();
        }}
      >
        {busy ? "Checking…" : "Check deadlines now"}
      </Button>
      {msg && <span role="status" className="text-sm text-soft">{msg}</span>}
    </div>
  );
}
