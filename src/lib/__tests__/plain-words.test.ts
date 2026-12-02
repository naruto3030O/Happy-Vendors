/**
 * A2: with Dev Mode off, staff screens show no raw rule codes, enum values, snake_case keys or ids.
 *
 * Every fixture runs through the real pipeline (in-memory database, recorded AI). Then:
 *  - the run detail view is rendered to HTML exactly as a reviewer opens it (Dev Mode off), and
 *  - every stored text a staff screen shows (stage summaries, decision reasons, finding messages)
 *    goes through the same plain-words functions the screens use.
 * Any UPPER_SNAKE / lower_snake token or UUID in the visible text fails the test.
 */
import { randomBytes } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { LiveRunView, type FindingRow, type RunRow, type StageRow } from "@/app/reviewer/runs/[id]/live-run-view";
import { checkLabel, plainFinding, plainText } from "@/lib/labels";
import type { Db } from "@/lib/pipeline/types";
import { MemoryDb } from "@/lib/testing/memory-db";
import { FIXTURES } from "../../../fixtures/definitions";
import { offlineIfscLookup, runFixture } from "../../../fixtures/runner";
import { seedReferenceData } from "../../../fixtures/seed-reference";

const OWNER = "00000000-0000-4000-8000-0000000000d1";
const REVIEWER = "00000000-0000-4000-8000-0000000000d2";
const REQUESTER = "00000000-0000-4000-8000-0000000000d3";

const RAW = [
  { name: "UPPER_SNAKE", re: /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g },
  { name: "lower_snake", re: /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g },
  { name: "id", re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g },
];
function rawTokens(text: string): string[] {
  return RAW.flatMap(({ name, re }) => [...text.matchAll(re)].map((m) => `${name}: ${m[0]}`));
}
/** Visible text of server-rendered HTML (no tags, scripts, attributes or styles). */
function visibleText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
}

let mem: MemoryDb;
beforeAll(async () => {
  process.env.BANK_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
  delete process.env.RESEND_API_KEY;
  mem = new MemoryDb();
  mem.rows("profiles").push(
    { id: OWNER, role: "vendor", full_name: "Vikram Vendor", email: "vendor@test", is_out_of_office: false },
    { id: REVIEWER, role: "reviewer", full_name: "Priya Reviewer", email: "priya@test", is_out_of_office: false },
    { id: REQUESTER, role: "requester", full_name: "Rohan Requester", email: "rohan@test", is_out_of_office: false },
  );
  await seedReferenceData(mem as unknown as Parameters<typeof seedReferenceData>[0]);
  const db = mem as unknown as Db;
  for (const fx of FIXTURES) await runFixture(fx, { db, ownerId: OWNER, reviewerId: REVIEWER, requesterId: REQUESTER, ai: "recorded", ifscLookup: offlineIfscLookup });
}, 240_000);

describe("staff screens with Dev Mode off show plain words only (A2)", () => {
  it("the run detail view, for every fixture's run", () => {
    const runs = mem.rows("runs") as unknown as RunRow[];
    expect(runs.length).toBeGreaterThan(10); // fixture families replace each other's earlier runs
    const problems: string[] = [];
    for (const run of runs) {
      const stages = (mem.rows("run_stages") as unknown as (StageRow & { run_id: string })[]).filter((s) => s.run_id === run.id);
      const findings = (mem.rows("findings") as unknown as (FindingRow & { run_id: string })[]).filter((f) => f.run_id === run.id);
      const html = renderToStaticMarkup(createElement(LiveRunView, { runId: run.id, initialRun: run, initialStages: stages, initialFindings: findings }));
      const text = visibleText(html).replace(/\s+/g, " ");
      for (const t of rawTokens(text)) {
        const at = text.indexOf(t.split(": ")[1]);
        problems.push(`run ${run.id.slice(0, 8)}: ${t} in "…${text.slice(Math.max(0, at - 80), at + 50)}…"`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("every stored sentence a staff screen shows", () => {
    const problems: string[] = [];
    const check = (where: string, text: string) => rawTokens(text).forEach((t) => problems.push(`${where}: ${t} in "${text.slice(0, 90)}"`));
    for (const s of mem.rows("run_stages") as { key: string; summary: string | null; output: { reasons?: string[] } | null }[]) {
      if (s.summary) check(`stage ${s.key}`, plainText(s.summary));
      if (s.key === "decision") for (const r of s.output?.reasons ?? []) check("decision reason", plainText(r));
    }
    for (const f of mem.rows("findings") as { check_code: string; internal_message: string }[]) {
      check(`finding ${f.check_code}`, plainFinding(f.internal_message));
      check(`check name ${f.check_code}`, checkLabel(f.check_code));
    }
    expect(problems).toEqual([]);
  });
});
