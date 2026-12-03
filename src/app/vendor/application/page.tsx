import type { Metadata } from "next";
import { fixActionLabel, fixRoute, fixTargetId } from "@/lib/pipeline/fix-route";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Check, CircleAlert, Mail } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { applicationNo, istDateTime } from "@/lib/vendor/status";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { SiteFooter } from "@/components/hv/brand";
import { StatusText } from "@/components/hv/status-badge";
import { btn, linkText, Note, PageTitle, SectionHeading } from "@/components/hv/ui";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Application status · Happy Vendors" };

type Step = { key: string; label: string; state: "done" | "current" | "todo" | "action"; detail: string };

/**
 * Status tracker (Section 14): Submitted → Automated checks → Under review / Action needed → Decision,
 * the fix list and the messages. Everything is read with the supplier's own session (RLS): vendors,
 * submissions, runs (status + timestamps) and messages — never findings or stages. The fix list is
 * the wording already sent to the supplier (messages.items).
 */
export default async function ApplicationStatus({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: vendor } = await supabase.from("vendors").select("id, legal_name, status").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!vendor) redirect("/vendor");
  if (vendor.status === "draft") redirect("/vendor/apply");
  const { data: sub } = await supabase.from("submissions").select("id, version, submitted_at").eq("vendor_id", vendor.id).not("submitted_at", "is", null).order("version", { ascending: false }).limit(1).maybeSingle();
  const { data: run } = sub
    ? await supabase.from("runs").select("id, status, finished_at, due_at, created_at").eq("submission_id", sub.id).order("created_at", { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const { data: messages } = await supabase.from("messages").select("id, run_id, channel, subject, body, items, sent_at, delivery_status").eq("vendor_id", vendor.id).order("sent_at", { ascending: false, nullsFirst: false }).limit(40);

  const portal = (messages ?? []).filter((m) => m.channel === "portal");
  const emailed = new Set((messages ?? []).filter((m) => m.channel === "email" && String(m.delivery_status).startsWith("sent")).map((m) => `${m.run_id}|${m.subject}`));
  const latestForRun = run ? portal.find((m) => m.run_id === run.id) : undefined;
  const status = vendor.status;
  const fixItems = status === "pending" ? ((latestForRun?.items ?? []) as { check_code?: string; field: string | null; slot: string | null; message: string }[]) : [];
  const decided = status === "approved" || status === "rejected";
  const decisionMsg = decided ? portal[0] : undefined;

  const steps: Step[] = [
    { key: "submitted", label: "Submitted", state: sub ? "done" : "todo", detail: sub ? `${istDateTime(sub.submitted_at)}${sub.version > 1 ? ` · version ${sub.version}` : ""}` : "" },
    {
      key: "checking",
      label: "Automated checks",
      state: status === "processing" ? "current" : sub ? "done" : "todo",
      detail: status === "processing" ? "Checking your documents now — usually under a minute. This page updates by itself." : run?.finished_at ? `Finished ${istDateTime(run.finished_at)}` : "",
    },
    {
      key: "review",
      label: status === "pending" ? "Your fixes" : "Under review",
      state: status === "pending" ? "action" : status === "needs_review" ? "current" : decided ? "done" : "todo",
      detail:
        status === "pending"
          ? `Please fix ${fixItems.length || "the"} item${fixItems.length === 1 ? "" : "s"} below and resubmit.`
          : status === "needs_review"
            ? `With our team${run?.due_at ? ` — expected by ${istDateTime(run.due_at)}` : ""}.`
            : "",
    },
    { key: "decision", label: status === "approved" ? "Approved" : "Decision", state: decided ? "done" : "todo", detail: decisionMsg ? `${decisionMsg.subject} · ${istDateTime(decisionMsg.sent_at)}` : "" },
  ];

  return (
    <div className="grid gap-12 md:gap-16">
      <div className="grid gap-6">
        <PageTitle green="status" sub={<>{vendor.legal_name ?? "Your application"} · <span className="font-mono">{applicationNo(vendor.id)}</span></>}>
          Application
        </PageTitle>
        {/* Status and the next action, as their own group. */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <StatusText status={status} className="text-lg md:text-xl" />
          {status === "pending" && (
            <Link href="/vendor/fix" className={btn("dark", "md", "px-8 text-base md:text-lg")}>Fix and resubmit</Link>
          )}
          {run && (
            <Link href={`/vendor/runs/${run.id}`} className={btn("outline", "md")}>
              {run.status === "queued" || run.status === "running" ? "Watch live checks" : "Open run"}
            </Link>
          )}
          <Link href="/vendor/runs" className={linkText}>View run history</Link>
          <span className="ml-auto">
            <RealtimeRefresh channel="vendor-status" subs={[{ table: "runs" }, { table: "messages" }]} poll={status === "processing"} />
          </span>
        </div>
      </div>

      {(sp.submitted || sp.resubmitted) && (
        <Note tone="ok" role="status" icon={<Check />} className="text-lg">
          {sp.resubmitted ? "Resubmitted" : "Submitted"}. Automated checks usually take under a minute — this page updates by itself.
        </Note>
      )}

      <section aria-labelledby="progress-h" className="grid gap-8">
        <SectionHeading id="progress-h">Progress</SectionHeading>
        <ol className="grid gap-0">
          {steps.map((s, i) => (
            <li key={s.key} className="relative flex gap-5 pb-8 last:pb-0" aria-current={s.state === "current" || s.state === "action" ? "step" : undefined}>
              {i < steps.length - 1 && <span aria-hidden className={cn("absolute top-10 bottom-0 left-[1.1875rem] w-0.5", s.state === "done" ? "bg-brand" : "bg-track")} />}
              <span
                aria-hidden
                className={cn(
                  "relative grid size-10 shrink-0 place-items-center rounded-full border-2 bg-white text-base font-semibold",
                  s.state === "done" && "border-brand bg-brand text-white",
                  s.state === "current" && "border-brand text-brand",
                  s.state === "action" && "border-[#E08A00] bg-[#E08A00] text-white",
                  s.state === "todo" && "border-track text-soft",
                )}
              >
                {s.state === "done" ? <Check className="size-5" strokeWidth={2.5} /> : s.state === "action" ? "!" : s.state === "current" ? <span className="size-3 rounded-full bg-brand motion-safe:animate-pulse" /> : i + 1}
              </span>
              <div className="pt-1.5">
                <p className="text-lg font-medium text-ink md:text-xl">
                  {s.label}
                  <span className="sr-only"> — {s.state === "done" ? "done" : s.state === "current" ? "in progress" : s.state === "action" ? "waiting for you" : "not yet"}</span>
                </p>
                {s.detail && <p className="mt-1 text-base text-soft md:text-lg">{s.detail}</p>}
              </div>
            </li>
          ))}
        </ol>
      </section>

      {status === "pending" && (
        <section aria-labelledby="fix-h" className="grid gap-6">
          <SectionHeading id="fix-h">What to fix</SectionHeading>
          <p className="text-base text-ink md:text-lg">Change only these items — everything else is saved and stays as it is.</p>
          <ol className="grid gap-6">
            {fixItems.map((item, n) => {
              const route = fixRoute({ check_code: item.check_code ?? "", field: item.field, slot: item.slot });
              const target = route.primary ? fixTargetId(route.primary) : null;
              const label = fixActionLabel(item.check_code ?? "", route);
              // Issue title → one-sentence explanation → action, grouped tightly.
              return (
                <li key={n} className="grid gap-2 rounded-3xl bg-lilac px-6 py-5 text-base md:text-lg">
                  <p className="font-medium text-ink">
                    <span className="mr-2 font-semibold">{n + 1}.</span>
                    {label}
                  </p>
                  <p className="text-ink/85">{item.message}</p>
                  {(target || item.check_code === "DUPLICATE_APPLICATION") && (
                    <p className="mt-1 flex flex-wrap gap-x-6 gap-y-2">
                      {target && (
                        <Link href={`/vendor/fix?open=${encodeURIComponent(target)}`} className={linkText}>
                          Fix<span className="sr-only">: {label}</span>
                        </Link>
                      )}
                      {item.check_code === "DUPLICATE_APPLICATION" && <Link href="/vendor/help" className={linkText}>Get help</Link>}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {status === "rejected" && (
        <Note tone="muted" icon={<CircleAlert />}>We couldn’t approve this application. The message below explains what happens next.</Note>
      )}

      {portal.length > 0 && (
        <section aria-labelledby="msg-h" className="grid gap-6">
          <SectionHeading id="msg-h">Messages</SectionHeading>
          <p className="text-base text-soft md:text-lg">Every email we send you also appears here.</p>
          <ul className="grid gap-8">
            {portal.map((m) => (
              <li key={m.id} className="grid gap-2 border-b border-dashed border-[#D5D5D5] pb-8 last:border-0">
                <p className="text-lg font-medium text-ink md:text-xl">{m.subject}</p>
                <p className="flex flex-wrap items-center gap-x-3 text-sm text-soft md:text-base">
                  {istDateTime(m.sent_at)}
                  {emailed.has(`${m.run_id}|${m.subject}`) && (
                    <span className="inline-flex items-center gap-1"><Mail aria-hidden className="size-4" /> also emailed</span>
                  )}
                </p>
                <p className="max-w-4xl text-base whitespace-pre-line text-ink/90 md:text-lg">{m.body}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <SiteFooter />
    </div>
  );
}
