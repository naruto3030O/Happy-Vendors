/**
 * Deliver a vendor message: store the portal copy first (always visible, the record of truth),
 * then the email copy, then try to send it and record what happened. Used by the pipeline's notify
 * stage and by human decisions, so every status update reaches the vendor the same way.
 *
 * The content is the template-built VendorMessage (Section 10) — never free text from the AI and
 * never an internal finding message.
 */
import { siteUrl } from "@/lib/env";
import { fixRoute, fixTargetId } from "@/lib/pipeline/fix-route";
import { linkBase } from "@/lib/site-url";
import type { Db } from "@/lib/pipeline/types";
import type { VendorMessage } from "@/lib/pipeline/stages/outcome";
import { sendEmail, type EmailResult } from "./send";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function fixLink(item: VendorMessage["items"][number], base: string): string {
  // The same target as the portal's Fix button (fix-route.ts): the field for typed values.
  const p = fixRoute({ check_code: item.check_code, field: item.field, slot: item.slot }).primary;
  const target = p ? fixTargetId(p) : null;
  return `${base}/vendor/fix${target ? `?open=${encodeURIComponent(target)}` : ""}`;
}

/** Plain-text and HTML bodies. Links go to the portal (sign-in required); no data beyond the message itself. */
export function renderVendorEmail(msg: VendorMessage, base: string = siteUrl()): { text: string; html: string } {
  const portal = `${base}/vendor`;
  const intro = msg.items.length ? msg.body.split("\n\n")[0] : msg.body;
  const outro = msg.items.length ? msg.body.split("\n\n").slice(2).join("\n\n") : "";
  const text = msg.items.length
    ? `${intro}\n\n${msg.items.map((i, n) => `${n + 1}. ${i.message}\n   Fix: ${fixLink(i, base)}`).join("\n")}\n\n${outro}\n\nOpen your application: ${portal}`
    : `${msg.body}\n\nOpen your application: ${portal}`;
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:560px">
<p>${esc(intro)}</p>
${
  msg.items.length
    ? `<ol>${msg.items.map((i) => `<li style="margin-bottom:8px">${esc(i.message)} <a href="${esc(fixLink(i, base))}">Fix</a></li>`).join("")}</ol><p>${esc(outro)}</p>`
    : ""
}
<p><a href="${esc(portal)}" style="display:inline-block;background:#1a1a1a;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Open your application</a></p>
<p style="color:#666;font-size:13px">Happy Vendors · You're receiving this because you applied to become a supplier.</p>
</body></html>`;
  return { text, html };
}

export async function deliverVendorMessage(
  db: Db,
  input: { vendorId: string; runId: string | null; msg: VendorMessage; now?: Date },
): Promise<{ email: EmailResult & { to: string | null } }> {
  const now = (input.now ?? new Date()).toISOString();
  const base = { vendor_id: input.vendorId, run_id: input.runId, subject: input.msg.subject, body: input.msg.body, items: input.msg.items };
  const { error } = await db.from("messages").insert({ ...base, channel: "portal", sent_at: now, delivery_status: "delivered" });
  if (error) throw new Error(`Could not store vendor message: ${error.message}`);

  // The account that signs in is the one we write to.
  const { data: vendor } = await db.from("vendors").select("owner_profile_id").eq("id", input.vendorId).maybeSingle();
  const { data: owner } = vendor ? await db.from("profiles").select("email").eq("id", vendor.owner_profile_id).maybeSingle() : { data: null };
  const to = (owner?.email as string | undefined) ?? null;

  const { data: row } = await db.from("messages").insert({ ...base, channel: "email", sent_at: null, delivery_status: "queued" }).select("id").single();
  const result: EmailResult = to
    ? await sendEmail({ to, subject: input.msg.subject, ...renderVendorEmail(input.msg, await linkBase()), idempotencyKey: row?.id ? `message-${row.id}` : undefined })
    : { status: "skipped", detail: "no email address on the account" };
  if (row?.id) {
    await db
      .from("messages")
      .update({ sent_at: result.status === "sent" ? new Date().toISOString() : null, delivery_status: `${result.status}: ${result.detail}`.slice(0, 300) })
      .eq("id", row.id);
  }
  return { email: { ...result, to } };
}
