/**
 * How the supplier sees their application status. Vendor-facing words only: a blocker that is
 * waiting for human confirmation is stored as needs_review and reads "Under review", exactly like
 * any other review (Assumption 17/19), so nothing here hints at fraud reasoning.
 */
export type VendorStatusKey = "draft" | "processing" | "needs_review" | "pending" | "approved" | "rejected";

export const VENDOR_STATUS: Record<VendorStatusKey, { label: string; tone: "muted" | "progress" | "action" | "ok" | "bad" }> = {
  draft: { label: "Draft — not submitted", tone: "muted" },
  processing: { label: "Checking", tone: "progress" },
  needs_review: { label: "Under review", tone: "progress" },
  pending: { label: "Action needed", tone: "action" },
  approved: { label: "Approved", tone: "ok" },
  rejected: { label: "Not approved", tone: "bad" },
};

export function vendorStatus(s: string | null | undefined) {
  return VENDOR_STATUS[(s ?? "draft") as VendorStatusKey] ?? VENDOR_STATUS.draft;
}

/** A short, stable reference the supplier can quote: HV- + the first 8 characters of the application id. */
export function applicationNo(vendorId: string) {
  return `HV-${vendorId.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

const IST: Intl.DateTimeFormatOptions = { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" };
const IST_TIME: Intl.DateTimeFormatOptions = { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true };
export const istDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-IN", IST) : "");
export const istDateTime = (iso: string | null | undefined) => (iso ? `${new Date(iso).toLocaleString("en-IN", IST_TIME)} IST` : "");

export function vendorRunOutcome(run: { status: string; decision: string | null }) {
  if (run.status === "failed") return "Checks could not finish";
  if (run.status !== "completed") return "Checking";
  if (run.decision === "approved") return "Approved";
  if (run.decision === "pending") return "Sent back for fixes";
  return "Sent to our team for review";
}
