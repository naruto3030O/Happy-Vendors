import type { SupabaseClient } from "@supabase/supabase-js";
import type { DocumentAIProvider, DocumentReading, Extraction } from "@/lib/ai";
import type { IfscLookup } from "./lookups";
import type { DEFAULT_RULES } from "@/lib/config/defaults";

export type Severity = "info" | "fixable" | "review" | "blocker";
export const SEVERITY_RANK: Record<Severity, number> = { info: 0, fixable: 1, review: 2, blocker: 3 };

export type StageStatus = "waiting" | "running" | "passed" | "warning" | "failed" | "skipped";

export type Evidence = {
  document_id?: string;
  slot?: string;
  page?: number | null;
  snippet?: string | null;
  bbox?: number[];
};

/** A finding as stored in `findings` (CLAUDE.md principle 2: every finding carries evidence). */
export type Finding = {
  stage_key: string;
  check_code: string;
  severity: Severity;
  field?: string | null;
  expected?: string | null;
  actual?: string | null;
  evidence?: Evidence | null;
  internal_message: string;
  vendor_message: string;
};

export type StageResult = {
  /** Omit to derive from findings: blocker/fixable → failed, review → warning, else passed. */
  status?: StageStatus;
  summary: string;
  output?: unknown;
  findings?: Finding[];
};

/** Active config snapshot: code defaults overlaid with the admin's rules_config (values may differ). */
export type Rules = Omit<typeof DEFAULT_RULES, "severity" | "name_match"> & {
  severity: Record<string, Severity>;
  name_match: { pass_at_or_above: number; review_at_or_above: number };
} & Record<string, unknown>;

export type Settings = {
  autonomy_level: "assist" | "auto_clean";
  sla_hours: { tier1: number; high: number; standard: number };
};

export type FormData = {
  legal_name?: string;
  trade_name?: string;
  entity_type?: "private_limited" | "public_limited" | "llp" | "partnership" | "proprietorship";
  gstin?: string;
  pan?: string;
  cin_or_llpin?: string;
  address_line?: string;
  city?: string;
  state?: string;
  pincode?: string;
  contact_name?: string;
  contact_email?: string;
  contact_phone?: string;
  website?: string;
  expected_annual_spend_inr?: number | null;
  category?: string;
  udyam_number?: string | null;
  msme_class_claimed?: "micro" | "small" | "medium" | null;
  bank?: { holder_name?: string; ifsc?: string; account_last4?: string };
};

export type DocumentRow = {
  id: string;
  submission_id: string;
  slot: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  /** Reading taken at upload time (smart upload); reused by classify only for the same sha256. */
  ai_reading?: unknown;
};

/** Per-document working state shared across stages. */
export type DocCtx = {
  row: DocumentRow;
  bytes?: Uint8Array;
  sniffedMime?: string;
  sha256?: string;
  /** Bytes sent to the AI (upright, size-capped JPEG for photos; original PDF otherwise). */
  aiBytes?: Uint8Array;
  /** Text layer of a digital PDF: sent to the AI instead of the bytes (fast, cheap, same values). */
  aiText?: string;
  aiMime?: string;
  pageCount?: number;
  hasTextLayer?: boolean;
  pdfText?: string;
  blurScore?: number;
  legible?: boolean;
  /** Set when intake/quality rejected the file; AI stages skip it. */
  rejected?: boolean;
  reading?: DocumentReading;
  extraction?: Extraction | null;
  aiModel?: string;
  aiFallbacks?: string[];
  aiError?: string;
};

export type PipelineContext = {
  db: SupabaseClient;
  ai: DocumentAIProvider;
  now: () => Date;
  runId: string;
  run: { id: string; submission_id: string; trigger: string; created_at: string };
  submission: { id: string; vendor_id: string; version: number; form_data: FormData; submitted_at: string | null };
  vendor: Record<string, unknown> & {
    id: string;
    owner_profile_id: string;
    legal_name: string | null;
    gstin: string | null;
    status: string;
    created_at: string;
  };
  bank: {
    id: string;
    holder_name: string | null;
    account_number_hash: string | null;
    account_last4: string | null;
    ifsc: string | null;
  } | null;
  form: FormData;
  docs: DocCtx[];
  rules: Rules;
  rulesVersion: number | null;
  settings: Settings;
  /** All findings so far (later stages, e.g. risk/decision, read earlier ones). */
  findings: Finding[];
  /** Outputs of finished stages, by stage key. */
  outputs: Record<string, unknown>;
  /** Optional hook for CLIs to print progress. */
  onEvent?: (e: PipelineEvent) => void;
  /** IFSC lookup (Razorpay with offline fallback); tests inject an offline one. */
  ifscLookup: (ifsc: string) => Promise<IfscLookup>;
};

export type PipelineEvent =
  | { type: "stage_start"; key: string; label: string; order: number }
  | { type: "stage_end"; key: string; label: string; order: number; status: StageStatus; summary: string; durationMs: number; findings: Finding[] }
  | { type: "run_end"; decision: string; recommendation: string; durationMs: number };

export type StageDef = {
  key: string;
  label: string;
  run: (ctx: PipelineContext) => Promise<StageResult>;
};

export type Db = SupabaseClient;
