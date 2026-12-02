import { afterEach, expect, it, vi } from "vitest";
import { demoSignIn, sendMagicLink } from "./auth";

const { getUser, generateLink, verifyOtp, lookupInvite, startInvitedApplication, getAppSettings } = vi.hoisted(() => ({
  getUser: vi.fn(), generateLink: vi.fn(), verifyOtp: vi.fn(), lookupInvite: vi.fn(), startInvitedApplication: vi.fn(), getAppSettings: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: vi.fn() }) }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(path); } }));
vi.mock("@/lib/config/settings-cache", () => ({ getAppSettings }));
vi.mock("@/lib/invites/service", () => ({ lookupInvite, startInvitedApplication }));
const { signInWithOtp, maybeSingle, insert } = vi.hoisted(() => ({
  signInWithOtp: vi.fn(), maybeSingle: vi.fn(), insert: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { signInWithOtp, getUser, verifyOtp } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ auth: { admin: { generateLink } }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }), insert }) }),
}));
vi.mock("@/lib/site-url", () => ({ linkBase: async () => "https://app.example" }));

afterEach(() => vi.resetAllMocks());

function requestLink() {
  const data = new FormData();
  data.set("email", "supplier@example.com");
  return sendMagicLink({ status: "idle" }, data);
}

it.each(["over_email_send_rate_limit", "over_request_rate_limit"])("uses the provider limit without promising a retry time", async (code) => {
  maybeSingle.mockResolvedValue({ data: null });
  signInWithOtp.mockResolvedValue({ error: { status: 429, code } });
  expect(await requestLink()).toMatchObject({
    status: "error", kind: "rate_limited", message: "The sign-in email service is limiting requests. Try again later.",
  });
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ after: { status: 429, code } }));
});

it("reports a provider send error and omits the provider message from the audit", async () => {
  maybeSingle.mockResolvedValue({ data: null });
  signInWithOtp.mockResolvedValue({ error: { status: 500, code: "unexpected_failure", message: "SMTP failure" } });
  expect(await requestLink()).toMatchObject({ status: "error", kind: "failed" });
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ after: { status: 500, code: "unexpected_failure" } }));
});

it("uses the configured callback for accepted requests without claiming delivery", async () => {
  maybeSingle.mockResolvedValue({ data: null });
  signInWithOtp.mockResolvedValue({ error: null });
  expect(await requestLink()).toMatchObject({ status: "requested" });
  expect(signInWithOtp).toHaveBeenCalledWith(expect.objectContaining({
    options: { emailRedirectTo: "https://app.example/auth/callback", shouldCreateUser: true },
  }));
});

it("keeps the same response for employees and does not call OTP", async () => {
  maybeSingle.mockResolvedValue({ data: { role: "requester" } });
  expect(await requestLink()).toMatchObject({ status: "requested" });
  expect(signInWithOtp).not.toHaveBeenCalled();
});

function demoInvite() {
  // Fixture value exercises the token format check without using a real invite.
  const data = new FormData();
  data.set("demo_invite", "fixture_token_placeholder");
  data.set("role", "vendor");
  return demoSignIn(data);
}

it("blocks demo invite sign-in when the global demo setting is off", async () => {
  getAppSettings.mockResolvedValue({ demo_mode: false });
  await expect(demoInvite()).rejects.toThrow("/?error=demo_off");
  expect(generateLink).not.toHaveBeenCalled();
});

it("preserves another account's browser session", async () => {
  getAppSettings.mockResolvedValue({ demo_mode: true });
  maybeSingle.mockResolvedValue({ data: { id: "vendor-profile", role: "vendor" } });
  getUser.mockResolvedValue({ data: { user: { id: "requester-profile" } } });
  const result = await demoInvite().catch((error: Error) => error.message.startsWith("/invite/"));
  expect(result).toBe(true);
  expect(generateLink).not.toHaveBeenCalled();
});

it("signs in the seeded vendor and starts the invited application in one action", async () => {
  getAppSettings.mockResolvedValue({ demo_mode: true });
  maybeSingle.mockResolvedValue({ data: { id: "vendor-profile", role: "vendor" } });
  getUser.mockResolvedValue({ data: { user: null } });
  lookupInvite.mockResolvedValue({ status: "valid" });
  generateLink.mockResolvedValue({ data: { properties: { hashed_token: "fixture" } }, error: null });
  verifyOtp.mockResolvedValue({ error: null });
  await expect(demoInvite()).rejects.toThrow("/vendor/apply?invited=1");
  expect(verifyOtp).toHaveBeenCalledTimes(1);
  expect(startInvitedApplication).toHaveBeenCalledTimes(1);
});
