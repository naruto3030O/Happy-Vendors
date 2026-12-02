/**
 * Staff notifications (Section 7.1): every row is an in-app notification; most are also emailed.
 *
 *  - Never twice: `notifications` is unique on (run, recipient, type) and, for the daily digest, on
 *    (recipient, IST day). A duplicate insert means "already sent", so nothing is emailed again.
 *  - Urgent (80 %) and breach escalation can't be muted; everything else respects "mute non-urgent".
 */
import { sendEmail } from "@/lib/email/send";
import { linkBase } from "@/lib/site-url";
import type { Db } from "@/lib/pipeline/types";

export type NoticeType = "assigned" | "reassigned" | "reminder_50" | "urgent_80" | "breach_escalation" | "daily_digest";
export const URGENT: ReadonlySet<NoticeType> = new Set(["urgent_80", "breach_escalation"]);

export type Notice = {
  recipientId: string;
  runId: string | null;
  type: NoticeType;
  title: string;
  body: string;
  /** Path inside the app, e.g. /reviewer/cases/<run id>. */
  link: string;
  digestDate?: string;
};

export type NoticeResult = "emailed" | "in_app" | "duplicate";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function notifyStaff(db: Db, n: Notice, now = new Date(), opts: { email?: boolean } = {}): Promise<NoticeResult> {
  const { data: who } = await db.from("profiles").select("email, mute_non_urgent").eq("id", n.recipientId).maybeSingle();
  const wantsEmail = opts.email !== false && !!who?.email && (URGENT.has(n.type) || !who.mute_non_urgent);
  const { data: row, error } = await db
    .from("notifications")
    .insert({
      recipient_id: n.recipientId,
      run_id: n.runId,
      type: n.type,
      channel: wantsEmail ? "email" : "in_app",
      title: n.title,
      body: n.body,
      link: n.link,
      digest_date: n.digestDate ?? null,
      sent_at: now.toISOString(),
      email_status: wantsEmail ? "queued" : who?.mute_non_urgent ? "muted (in-app only)" : null,
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return "duplicate";
    throw new Error(`Could not store notification: ${error.message}`);
  }
  if (!wantsEmail) return "in_app";
  const url = `${await linkBase()}${n.link}`;
  const r = await sendEmail({
    to: who!.email as string,
    subject: n.title,
    text: `${n.body}\n\nOpen: ${url}\n(Sign-in required.)`,
    html: `<p style="font-family:Arial,sans-serif;white-space:pre-line">${esc(n.body)}</p><p><a href="${esc(url)}">Open in Happy Vendors</a> (sign-in required)</p>`,
    idempotencyKey: `notification-${row.id}`,
  });
  await db.from("notifications").update({ email_status: `${r.status}: ${r.detail}`.slice(0, 300) }).eq("id", row.id);
  return "emailed";
}

/** "5:00 PM IST" style deadline text used in every reviewer message. */
export function istDeadline(iso: string | null | undefined): string {
  if (!iso) return "no deadline";
  return `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })} IST`;
}
