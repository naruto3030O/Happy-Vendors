import Link from "next/link";
import { randomUUID } from "node:crypto";
import { FIXTURES } from "../../../../fixtures/definitions";
import { ApplyForm } from "./apply-form";

// The pipeline runs after the response (next/server `after`); give it room on serverless.
export const maxDuration = 60;

export default async function ApplyPage({ searchParams }: PageProps<"/vendor/apply">) {
  const sp = await searchParams;
  const sampleId = typeof sp.sample === "string" ? sp.sample.toUpperCase() : undefined;
  const sample = sampleId ? FIXTURES.find((f) => f.id === sampleId) : undefined;
  const defaults: Record<string, string> = sample
    ? {
        ...Object.fromEntries(Object.entries(sample.form).filter(([, v]) => typeof v === "string" || typeof v === "number").map(([k, v]) => [k, String(v)])),
        holder_name: sample.form.bank.holder_name,
        ifsc: sample.form.bank.ifsc,
        account_number: sample.form.bank.account_number,
        account_number_confirm: sample.form.bank.account_number,
      }
    : {};

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Apply as a vendor (test form)</h1>
        <p className="text-sm text-muted-foreground">
          Plain Phase 3 page for running the pipeline. Test data:{" "}
          {FIXTURES.map((f) => (
            <Link key={f.id} href={`/vendor/apply?sample=${f.id}`} className="mr-2 underline">
              Fill with {f.id}
            </Link>
          ))}
          {sample && (
            <span>
              — then choose these files:{" "}
              {sample.documents.length
                ? sample.documents.map((d) => (
                    <code key={d.slot} className="mr-2">
                      {d.slot}: fixtures/{d.path}
                    </code>
                  ))
                : "none (this case is caught from the form alone)"}
            </span>
          )}
        </p>
      </div>
      <ApplyForm key={sample?.id ?? "blank"} defaults={defaults} idempotencyKey={randomUUID()} />
    </div>
  );
}
