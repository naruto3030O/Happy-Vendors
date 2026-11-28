/**
 * Email through Resend's HTTP API (Section 4). No SDK: one POST, with retries on 429/5xx and
 * dropped connections (Section 8 stage 14: "Email failure → retry, message still visible in portal").
 *
 * Never throws: it returns a delivery status that is stored on the messages row.
 *  - No RESEND_API_KEY → not sent (the portal copy is the record).
 *  - Reserved test domains (.test, .example, .invalid, .localhost, example.com…) are never sent to,
 *    so fixture runs and seeded demo accounts can't generate bounces.
 */
export type Email = { to: string; subject: string; text: string; html: string; idempotencyKey?: string };
export type EmailResult = { status: "sent" | "skipped" | "failed"; detail: string };

const RESERVED = /\.(test|example|invalid|localhost)$|(^|\.)example\.(com|net|org)$/i;

export function isReservedAddress(email: string): boolean {
  const domain = email.split("@")[1] ?? "";
  return !domain || RESERVED.test(domain);
}

export function emailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY;
}

export async function sendEmail(e: Email, opts: { fetchImpl?: typeof fetch; attempts?: number; baseDelayMs?: number } = {}): Promise<EmailResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { status: "skipped", detail: "RESEND_API_KEY not set" };
  if (isReservedAddress(e.to)) return { status: "skipped", detail: `test address (${e.to.split("@")[1]})` };
  const from = process.env.EMAIL_FROM || "Happy Vendors <onboarding@resend.dev>";
  const f = opts.fetchImpl ?? fetch;
  const attempts = opts.attempts ?? 3;
  let last = "";
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await f("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          ...(e.idempotencyKey ? { "Idempotency-Key": e.idempotencyKey } : {}),
        },
        body: JSON.stringify({ from, to: [e.to], subject: e.subject, text: e.text, html: e.html }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { id?: string };
        return { status: "sent", detail: body.id ? `resend ${body.id}` : "resend" };
      }
      const text = await res.text().catch(() => "");
      last = `HTTP ${res.status} ${text.slice(0, 200)}`;
      if (res.status !== 429 && res.status < 500) break; // a real refusal (bad key, unverified domain…): don't retry
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
    }
    if (i < attempts) await new Promise((r) => setTimeout(r, (opts.baseDelayMs ?? 800) * 2 ** (i - 1)));
  }
  return { status: "failed", detail: last.slice(0, 300) };
}
