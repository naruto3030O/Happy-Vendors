/**
 * Stages 9–11: registry → bank_match → risk.
 */
import { checkBusinessEmail, matchNames, nameSimilarity, normalizeCompanyName, sanitizeId } from "@/lib/validators";
import { makeFinding } from "../findings";
import { findInjectionText } from "../files";
import { lookupGstRegistry, sameBank } from "../lookups";
import type { Finding, PipelineContext, StageDef } from "../types";
import { confident, emailDomain, evidenceOf, field, plural } from "./util";

function formatOk(ctx: PipelineContext, key: string) {
  return !!(ctx.outputs.format as { results?: Record<string, { ok: boolean }> } | undefined)?.results?.[key]?.ok;
}

// ───────────────────────────────────────────────────────────── 9. registry

export const registry: StageDef = {
  key: "registry",
  label: "Registry lookups",
  async run(ctx) {
    const findings: Finding[] = [];
    const out: Record<string, unknown> = { gstRegistry: "SIMULATED (gst_registry_mock)" };

    if (formatOk(ctx, "gstin")) {
      const gstin = sanitizeId(ctx.form.gstin);
      const r = await lookupGstRegistry(ctx.db, gstin);
      out.gst = r;
      if (r.status === "unavailable") {
        findings.push(makeFinding(ctx.rules, "registry", "LOOKUP_UNAVAILABLE", { internal: `GST registry lookup failed: ${r.error}`, field: "gstin" }));
      } else if (r.status === "not_found") {
        findings.push(
          makeFinding(ctx.rules, "registry", "GSTIN_NOT_IN_REGISTRY", {
            internal: `GSTIN ${gstin} not found in the registry (could be a very new registration).`,
            field: "gstin",
            actual: gstin,
          }),
        );
      } else {
        const rec = r.record;
        if (rec.status !== "Active") {
          findings.push(
            makeFinding(ctx.rules, "registry", "GSTIN_INACTIVE", {
              internal: `Registry status for ${gstin} is ${rec.status}.`,
              field: "gstin",
              expected: "Active",
              actual: rec.status,
            }),
          );
        }
        if (ctx.form.legal_name) {
          const m = matchNames(ctx.form.legal_name, rec.legal_name, ctx.rules.name_match);
          out.registryNameMatch = { score: m.details.score, band: m.details.band };
          if (!m.ok) {
            findings.push(
              makeFinding(ctx.rules, "registry", "REGISTRY_NAME_MISMATCH", {
                internal: `Registry legal name "${rec.legal_name}" vs form "${ctx.form.legal_name}" — similarity ${m.details.score} (${m.details.band}).`,
                field: "legal_name",
                expected: rec.legal_name,
                actual: ctx.form.legal_name,
              }),
            );
          }
        }
      }
    } else out.gst = "skipped (GSTIN missing or invalid)";

    const ifsc = ctx.bank?.ifsc ?? ctx.form.bank?.ifsc;
    if (ifsc && formatOk(ctx, "bank.ifsc")) {
      const r = await ctx.ifscLookup(ifsc);
      out.ifsc = r;
      if (r.status === "not_found") {
        findings.push(makeFinding(ctx.rules, "registry", "IFSC_NOT_FOUND", { internal: `IFSC ${ifsc} not found (Razorpay IFSC API).`, field: "bank.ifsc", actual: ifsc }));
      } else if (r.status === "unavailable") {
        findings.push(makeFinding(ctx.rules, "registry", "LOOKUP_UNAVAILABLE", { internal: `IFSC lookup unavailable and ${ifsc} not in fallback list: ${r.error}`, field: "bank.ifsc" }));
      } else {
        if (ctx.bank) {
          await ctx.db.from("bank_accounts").update({ bank_name_from_ifsc: r.info.bank, branch_from_ifsc: r.info.branch }).eq("id", ctx.bank.id);
        }
        const chequeBank = field(ctx, "cancelled_cheque", "bank_name");
        if (confident(ctx, chequeBank)) {
          const same = sameBank(chequeBank.value, r.info.bank);
          out.chequeBankVsIfsc = { cheque: chequeBank.value, ifscBank: r.info.bank, match: same };
          if (!same) {
            findings.push(
              makeFinding(ctx.rules, "registry", "CHEQUE_BANK_VS_IFSC", {
                internal: `Cheque is from "${chequeBank.value}" but IFSC ${ifsc} belongs to ${r.info.bank}.`,
                field: "bank.ifsc",
                expected: r.info.bank,
                actual: chequeBank.value,
                evidence: evidenceOf(chequeBank),
              }),
            );
          }
        }
      }
    } else out.ifsc = "IFSC not looked up (missing or invalid)";

    const gst = out.gst as { status?: string; record?: { status: string } } | string;
    const gstText =
      typeof gst === "string" ? gst : gst.status === "found" ? `GSTIN ${gst.record!.status.toLowerCase()} in the GST registry (simulated)` : gst.status === "not_found" ? "GSTIN not found in the GST registry (simulated)" : "GST registry lookup unavailable";
    const ifscRes = out.ifsc as { status?: string; info?: { bank: string; branch: string; source: string } } | string;
    const ifscText =
      typeof ifscRes === "string" ? ifscRes : ifscRes.status === "found" ? `IFSC → ${ifscRes.info!.bank}, ${ifscRes.info!.branch}` : ifscRes.status === "not_found" ? "IFSC not found in the bank directory" : "IFSC lookup unavailable";
    return { summary: `${gstText}; ${ifscText}.`, output: out, findings };
  },
};

// ───────────────────────────────────────────────────────────── 10. bank_match

export const bankMatch: StageDef = {
  key: "bank_match",
  label: "Bank holder name match",
  async run(ctx) {
    const findings: Finding[] = [];
    const legal = ctx.form.legal_name;
    const holder = ctx.bank?.holder_name ?? ctx.form.bank?.holder_name;
    if (!legal || !holder) return { status: "skipped", summary: "Legal name or account holder name missing.", findings };

    const m = matchNames(legal, holder, ctx.rules.name_match);
    const d = m.details;
    if (d.band !== "pass") {
      findings.push(
        makeFinding(ctx.rules, "bank_match", d.band === "fail" ? "BANK_NAME_FAIL" : "BANK_NAME_REVIEW", {
          internal: `Holder "${holder}" vs legal name "${legal}": normalised "${d.normalizedB}" vs "${d.normalizedA}", score ${d.score} (pass ≥ ${d.bands.pass_at_or_above}, review ≥ ${d.bands.review_at_or_above})${d.legalFormConflict ? ", different legal forms" : ""}.`,
          field: "bank.holder_name",
          expected: legal,
          actual: holder,
        }),
      );
    }

    // The name printed on the cheque should be the same account holder the vendor typed.
    const chequeHolder = field(ctx, "cancelled_cheque", "account_holder_name");
    let cheque: unknown = null;
    if (confident(ctx, chequeHolder)) {
      const c = matchNames(holder, chequeHolder.value, ctx.rules.name_match);
      cheque = { printed: chequeHolder.value, score: c.details.score, band: c.details.band };
      if (c.details.band === "fail") {
        findings.push(
          makeFinding(ctx.rules, "bank_match", "ACCOUNT_HOLDER_VS_CHEQUE", {
            internal: `Typed holder "${holder}" vs cheque "${chequeHolder.value}" — score ${c.details.score}.`,
            field: "bank.holder_name",
            expected: chequeHolder.value,
            actual: holder,
            evidence: evidenceOf(chequeHolder),
          }),
        );
      }
    }
    return {
      summary: `${d.band === "pass" ? "Account holder name matches" : d.band === "review" ? "Account holder name only partly matches" : "Account holder name doesn’t match"} (score ${d.score}; match from ${d.bands.pass_at_or_above}, a person checks from ${d.bands.review_at_or_above}).`,
      output: {
        legalName: { raw: d.rawA, normalized: d.normalizedA },
        holderName: { raw: d.rawB, normalized: d.normalizedB },
        score: d.score,
        band: d.band,
        bands: d.bands,
        legalFormConflict: d.legalFormConflict,
        cheque,
      },
      findings,
    };
  },
};

// ───────────────────────────────────────────────────────────── 11. risk

type Partner = { legal_name: string; gstin: string; verified_domain: string; tier: string };

export async function loadPartners(ctx: PipelineContext): Promise<Partner[]> {
  if (ctx.outputs.__partners) return ctx.outputs.__partners as Partner[];
  const { data } = await ctx.db.from("strategic_partners").select("legal_name, gstin, verified_domain, tier");
  ctx.outputs.__partners = data ?? [];
  return (data ?? []) as Partner[];
}

/**
 * E3: the same bank account on two different vendors → a staff-only risk flag on BOTH of them, so a
 * reviewer also re-checks the vendor that was already approved. Vendors can't read risk_flags (RLS).
 */
async function flagSharedAccount(ctx: PipelineContext, others: { id: string; legal_name: string; status: string }[], code: string) {
  const last4 = ctx.bank?.account_last4 ?? "????";
  const me = ctx.vendor.legal_name ?? "this vendor";
  const rows = others.flatMap((o) => [
    { vendor_id: ctx.vendor.id, related_vendor_id: o.id, run_id: ctx.runId, code, note: `Bank account ending ${last4} is also on ${o.legal_name} (${o.status}).` },
    { vendor_id: o.id, related_vendor_id: ctx.vendor.id, run_id: ctx.runId, code, note: `A new application from ${me} uses this vendor's bank account (ending ${last4}). Re-check before the next payment.` },
  ]);
  const { error } = await ctx.db.from("risk_flags").insert(rows);
  // The finding still routes the case to a human if the flag table is missing (migration 0400 not applied).
  if (error) console.warn(`risk_flags insert failed: ${error.message}`);
}

export const risk: StageDef = {
  key: "risk",
  label: "Risk & fraud signals",
  async run(ctx) {
    const findings: Finding[] = [];
    const signals: { signal: string; result: string }[] = [];
    const f = ctx.form;
    const gstin = sanitizeId(f.gstin);
    const domain = emailDomain(f.contact_email);

    // Duplicate bank account across vendors (E3)
    if (ctx.bank?.account_number_hash) {
      const { data: dups } = await ctx.db
        .from("bank_accounts")
        .select("vendor_id, vendors!inner(id, legal_name, status)")
        .eq("account_number_hash", ctx.bank.account_number_hash)
        .neq("vendor_id", ctx.vendor.id);
      const others = (dups ?? []).map((r) => (r as unknown as { vendors: { id: string; legal_name: string; status: string } }).vendors);
      const approved = others.filter((v) => v.status === "approved");
      const active = others.filter((v) => !["approved", "rejected", "draft"].includes(v.status));
      signals.push({ signal: "Bank account used by another vendor", result: others.length ? `${others.length} other vendor(s)` : "no" });
      if (others.length) await flagSharedAccount(ctx, others, approved.length ? "DUPLICATE_BANK_ACCOUNT" : "DUPLICATE_BANK_ACCOUNT_IN_PROGRESS");
      if (approved.length) {
        findings.push(
          makeFinding(ctx.rules, "risk", "DUPLICATE_BANK_ACCOUNT", {
            internal: `Account ending ${ctx.bank.account_last4} already belongs to approved vendor(s): ${approved.map((v) => `${v.legal_name} (${v.id})`).join(", ")}.`,
            field: "bank.account_number",
          }),
        );
      } else if (active.length) {
        findings.push(
          makeFinding(ctx.rules, "risk", "DUPLICATE_BANK_ACCOUNT_IN_PROGRESS", {
            internal: `Account ending ${ctx.bank.account_last4} is also on in-progress application(s): ${active.map((v) => `${v.legal_name} (${v.id})`).join(", ")}.`,
            field: "bank.account_number",
          }),
        );
      }
    }

    // Duplicate application for the same GSTIN (E12)
    if (gstin) {
      const { data: same } = await ctx.db
        .from("vendors")
        .select("id, legal_name, status")
        .eq("gstin", gstin)
        .neq("id", ctx.vendor.id)
        .not("status", "in", "(draft,rejected)");
      signals.push({ signal: "Another application with this GSTIN", result: same?.length ? same.map((v) => `${v.legal_name} (${v.status})`).join(", ") : "no" });
      if (same?.length) {
        findings.push(
          makeFinding(ctx.rules, "risk", "DUPLICATE_APPLICATION", {
            internal: `GSTIN ${gstin} already has application(s): ${same.map((v) => `${v.id} [${v.status}]`).join(", ")}.`,
            field: "gstin",
            // Names for the reviewer; the ids stay in the internal message (shown in Dev Mode).
            evidence: { snippet: same.map((v) => `${v.legal_name ?? "Unnamed application"} (${v.status})`).join(", ") },
          }),
        );
      }
    }

    // Impersonation of a strategic partner / well-known brand (E10). A name alone earns nothing.
    const partners = await loadPartners(ctx);
    const legal = f.legal_name ?? "";
    let isLarge = (f.expected_annual_spend_inr ?? 0) >= ctx.rules.large_vendor_spend_inr;
    for (const p of partners) {
      const sim = nameSimilarity(legal, p.legal_name);
      if (sim < ctx.rules.name_match.review_at_or_above) continue;
      isLarge = true;
      const verified = gstin === p.gstin && domain === p.verified_domain.toLowerCase();
      signals.push({ signal: `Resembles strategic partner "${p.legal_name}"`, result: verified ? "verified (GSTIN + domain match)" : "NOT verified" });
      if (!verified) {
        findings.push(
          makeFinding(ctx.rules, "risk", "IMPERSONATION", {
            internal: `Name resembles strategic partner "${p.legal_name}" (similarity ${sim}) but GSTIN ${gstin === p.gstin ? "matches" : "differs"} and email domain "${domain}" ${domain === p.verified_domain ? "matches" : `≠ "${p.verified_domain}"`}.`,
            field: "legal_name",
            expected: `${p.gstin} / @${p.verified_domain}`,
            actual: `${gstin} / @${domain ?? "?"}`,
          }),
        );
      }
    }
    const normalized = ` ${normalizeCompanyName(legal)} `;
    const brand = ctx.rules.protected_brand_names.find((b) => normalized.includes(` ${b} `));
    if (brand && !partners.some((p) => p.gstin === gstin)) {
      isLarge = true;
      const freeMail = (ctx.rules.free_mail_domains as readonly string[]).includes(domain ?? "");
      signals.push({ signal: `Uses well-known brand "${brand}"`, result: freeMail ? "with a free-mail address" : "not a verified partner" });
      findings.push(
        makeFinding(ctx.rules, "risk", freeMail ? "IMPERSONATION" : "BRAND_NAME_USE", {
          internal: `Legal name uses protected brand "${brand}" without being a verified strategic partner${freeMail ? `, contact email is free-mail (@${domain})` : ""}.`,
          field: "legal_name",
          actual: legal,
        }),
      );
    }

    // Free-mail domain on a large / strategic-looking vendor
    if (f.contact_email) {
      const r = checkBusinessEmail(f.contact_email, { isLargeOrStrategic: isLarge, freeMailDomains: ctx.rules.free_mail_domains });
      signals.push({ signal: "Free-mail domain on a large vendor", result: r.code === "EMAIL_FREE_MAIL_LARGE_VENDOR" ? "yes" : "no" });
      if (r.code === "EMAIL_FREE_MAIL_LARGE_VENDOR") {
        findings.push(makeFinding(ctx.rules, "risk", "FREE_MAIL_LARGE_VENDOR", { internal: r.message, field: "contact_email", actual: `@${domain}` }));
      }
    }

    // Prompt injection: the AI's suspicious_text + a deterministic scan of PDF text layers.
    const injected: { slot: string; text: string; docId: string; by: string }[] = [];
    for (const d of ctx.docs) {
      for (const t of d.reading?.suspicious_text ?? []) injected.push({ slot: d.row.slot, text: t, docId: d.row.id, by: "ai" });
      for (const t of d.pdfText ? findInjectionText(d.pdfText) : []) injected.push({ slot: d.row.slot, text: t, docId: d.row.id, by: "text-scan" });
    }
    signals.push({ signal: "Instructions hidden in documents", result: injected.length ? `${injected.length} snippet(s)` : "none" });
    if (injected.length) {
      const otherProblems = [...ctx.findings, ...findings].filter(
        (x) => x.severity !== "info" && !["LOW_CONFIDENCE", "AI_UNAVAILABLE"].includes(x.check_code),
      );
      const code = otherProblems.length ? "PROMPT_INJECTION_WITH_MISMATCH" : "PROMPT_INJECTION";
      findings.push(
        makeFinding(ctx.rules, "risk", code, {
          internal: `Document text tries to instruct the system (${[...new Set(injected.map((i) => i.by))].join(" + ")}): "${injected[0].text.slice(0, 200)}". It was ignored — decisions are made in code.${otherProblems.length ? ` Combined with: ${[...new Set(otherProblems.map((x) => x.check_code))].join(", ")}.` : ""}`,
          evidence: { document_id: injected[0].docId, slot: injected[0].slot, snippet: injected[0].text.slice(0, 200) },
        }),
      );
    }

    const flagged = findings.filter((x) => x.severity !== "info").length;
    return {
      summary: flagged ? `${plural(flagged, "risk signal")} raised.` : `No risk signals across ${plural(signals.length, "check")}.`,
      output: { signals },
      findings,
    };
  },
};
