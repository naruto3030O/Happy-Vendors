import { afterEach, expect, it, vi } from "vitest";
import { sendEmail } from "./send";

const message = { to: "supplier@example.org", subject: "Invite", text: "", html: "" };

afterEach(() => vi.unstubAllEnvs());

it("skips delivery when no key is configured", async () => {
  vi.stubEnv("RESEND_API_KEY", "");
  const fetchImpl = vi.fn();
  expect(await sendEmail(message, { fetchImpl })).toEqual({ status: "skipped", detail: "RESEND_API_KEY not set" });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it("skips reserved fixture addresses even with a key", async () => {
  vi.stubEnv("RESEND_API_KEY", "test-key");
  const fetchImpl = vi.fn();
  expect(await sendEmail({ ...message, to: "supplier@fixture.example" }, { fetchImpl })).toMatchObject({ status: "skipped" });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it("reports provider acceptance with a message ID", async () => {
  vi.stubEnv("RESEND_API_KEY", "test-key");
  const fetchImpl = vi.fn(async () => Response.json({ id: "test-message" }));
  expect(await sendEmail({ ...message, to: "supplier@fixture-resend.dev" }, { fetchImpl })).toEqual({ status: "sent", detail: "resend test-message" });
});

it("reports refusal without exposing the provider response body", async () => {
  vi.stubEnv("RESEND_API_KEY", "test-key");
  const fetchImpl = vi.fn(async () => new Response("provider payload", { status: 403 }));
  expect(await sendEmail({ ...message, to: "supplier@fixture-resend.dev" }, { fetchImpl })).toEqual({ status: "failed", detail: "Resend HTTP 403" });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
