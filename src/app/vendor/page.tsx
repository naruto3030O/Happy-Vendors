import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { Button } from "@/components/ui/button";
import { isDemoVendor } from "@/lib/vendor/demo";
import { startNewDemoApplication } from "./actions";

/**
 * Supplier status page (Section 14: status tracker, "What to fix", messages).
 * Everything here is read with the vendor's own session, so RLS limits it to their application:
 * vendors, submissions, runs (status + timestamps only) and messages. Never findings or stages —
 * the fix list is the template wording already sent to the vendor (messages.items).
 */
const IST: Intl.DateTimeFormatOptions = { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true };
const ist = (iso: string | null | undefined) => (iso ? `${new Date(iso).toLocaleString("en-IN", IST)} IST` : "");

type Step = { key: string; label: string; state: "done" | "current" | "todo" | "action"; detail: string };

export default async function VendorHome({ searchParams }: PageProps<"/vendor">) {
  const sp = await searchParams;
  const profile = await getCurrentProfile();
  const supabase = await createClient();

  const { data: vendor } = await supabase.from("vendors").select("id, legal_name, status").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const { data: sub } = vendor
    ? await supabase.from("submissions").select("id, version, submitted_at").eq("vendor_id", vendor.id).not("submitted_at", "is", null).order("version", { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const { data: run } = sub
    ? await supabase.from("runs").select("id, status, started_at, finished_at, entered_review_at, due_at, created_at").eq("submission_id", sub.id).order("created_at", { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const { data: messages } = vendor
    ? await supabase.from("messages").select("id, run_id, channel, subject, body, items, sent_at, delivery_status").eq("vendor_id", vendor.id).order("sent_at", { ascending: false, nullsFirst: false }).limit(40)
    : { data: [] };

  const portal = (messages ?? []).filter((m) => m.channel === "portal");
  const emailed = new Set((messages ?? []).filter((m) => m.channel === "email" && String(m.delivery_status).startsWith("sent")).map((m) => `${m.run_id}|${m.subject}`));
  const latestForRun = run ? portal.find((m) => m.run_id === run.id) : undefined;
  const fixItems = vendor?.status === "pending" ? ((latestForRun?.items ?? []) as { field: string | null; slot: string | null; message: string }[]) : [];
  const decisionMsg = vendor && ["approved", "rejected"].includes(vendor.status) ? portal[0] : undefined;

  const status = vendor?.status ?? "none";
  const steps: Step[] = [
    { key: "submitted", label: "Submitted", state: sub ? "done" : "todo", detail: sub ? `${ist(sub.submitted_at)}${sub.version > 1 ? ` · version ${sub.version}` : ""}` : "" },
    {
      key: "checking",
      label: "Automated checks",
      state: status === "processing" ? "current" : sub ? "done" : "todo",
      detail: status === "processing" ? "Checking your documents now — usually under a minute. This page updates by itself." : run?.finished_at ? `Finished ${ist(run.finished_at)}` : "",
    },
    {
      key: "review",
      label: status === "pending" ? "Action needed" : "Under review",
      state: status === "pending" ? "action" : status === "needs_review" ? "current" : ["approved", "rejected"].includes(status) ? "done" : "todo",
      detail:
        status === "pending"
          ? `Please fix ${fixItems.length || "the"} item${fixItems.length === 1 ? "" : "s"} below and resubmit.`
          : status === "needs_review"
            ? `With our team${run?.due_at ? ` — expected by ${ist(run.due_at)}` : ""}.`
            : "",
    },
    {
      key: "decision",
      label: status === "approved" ? "Approved" : status === "rejected" ? "Decision" : "Decision",
      state: ["approved", "rejected"].includes(status) ? "done" : "todo",
      detail: decisionMsg ? `${decisionMsg.subject} · ${ist(decisionMsg.sent_at)}` : "",
    },
  ];

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Welcome{profile?.fullName ? `, ${profile.fullName}` : ""}</h1>
          <p className="text-muted-foreground">{vendor?.legal_name ?? "Your supplier application"}</p>
        </div>
        {/* Vendors hear only their own runs and messages (RLS), never stage or finding events. */}
        {vendor && (
          <div className="ml-auto">
            <RealtimeRefresh channel="vendor-home" subs={[{ table: "runs" }, { table: "messages" }]} />
          </div>
        )}
      </div>

      {(sp.submitted || sp.resubmitted) && (
        <p role="status" className="rounded border border-emerald-600/40 bg-emerald-600/10 p-3 text-sm">
          ✓ {sp.resubmitted ? "Resubmitted" : "Submitted"}. Automated checks usually take under a minute — this page updates by itself.
        </p>
      )}

      {(!vendor || status === "draft") && (
        <Card>
          <CardHeader>
            <CardTitle>{vendor ? "Continue your application" : "Start your application"}</CardTitle>
            <CardDescription>
              {vendor ? "Your draft is saved. Pick up where you left off." : "Company → Tax → Bank → Documents → Review. Upload your GST certificate and cheque first and we fill most of it in."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/vendor/apply" className={buttonVariants()}>{vendor ? "Continue" : "Start"}</Link>
          </CardContent>
        </Card>
      )}

      {sub && (
        <Card>
          <CardHeader>
            <CardTitle>Status</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="grid gap-4" aria-label="Application progress">
              {steps.map((s) => (
                <li key={s.key} className="flex gap-3" aria-current={s.state === "current" || s.state === "action" ? "step" : undefined}>
                  <span
                    aria-hidden
                    className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs ${
                      s.state === "done" ? "border-emerald-600 bg-emerald-600 text-white" : s.state === "current" ? "border-sky-600 text-sky-700" : s.state === "action" ? "border-amber-600 bg-amber-500 text-white" : "text-muted-foreground"
                    }`}
                  >
                    {s.state === "done" ? "✓" : s.state === "action" ? "!" : s.state === "current" ? "•" : ""}
                  </span>
                  <div>
                    <p className="font-medium">
                      {s.label}
                      <span className="sr-only"> — {s.state === "done" ? "done" : s.state === "current" ? "in progress" : s.state === "action" ? "needs your action" : "not yet"}</span>
                    </p>
                    {s.detail && <p className="text-sm text-muted-foreground">{s.detail}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      {status === "pending" && (
        <Card className="border-amber-600/50">
          <CardHeader>
            <CardTitle>What to fix</CardTitle>
            <CardDescription>Change only these items. Everything else is saved.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <ol className="grid gap-2">
              {fixItems.map((i, n) => {
                const target = i.slot ? `doc:${i.slot}` : i.field;
                return (
                  <li key={n} className="flex flex-wrap items-start gap-3 rounded-md border p-2 text-sm">
                    <span className="font-medium">{n + 1}.</span>
                    <span className="flex-1">{i.message}</span>
                    {target && (
                      <Link href={`/vendor/fix?open=${encodeURIComponent(target)}`} className={buttonVariants({ size: "sm" })}>
                        Fix
                      </Link>
                    )}
                  </li>
                );
              })}
            </ol>
            <Link href="/vendor/fix" className="text-sm underline">Open all fixes</Link>
          </CardContent>
        </Card>
      )}

      {vendor && status !== "draft" && (await isDemoVendor(profile?.email ?? null)) && (
        <form action={startNewDemoApplication} className="rounded-lg border border-dashed border-amber-600/60 bg-amber-500/5 p-3 text-sm">
          <p className="mb-2 text-muted-foreground">Demo mode: clear this demo account&apos;s application to try another test case.</p>
          <Button type="submit" variant="outline" size="sm">Start a new test application</Button>
        </form>
      )}

      {portal.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Messages</CardTitle>
            <CardDescription>Every email we send you also appears here.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm">
            {portal.map((m) => (
              <article key={m.id} className="grid gap-1 border-b pb-3 last:border-0">
                <p className="font-medium">
                  {m.subject}
                  <span className="font-normal text-muted-foreground"> · {ist(m.sent_at)}{emailed.has(`${m.run_id}|${m.subject}`) ? " · ✉ emailed" : ""}</span>
                </p>
                <p className="whitespace-pre-line text-muted-foreground">{m.body}</p>
              </article>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
