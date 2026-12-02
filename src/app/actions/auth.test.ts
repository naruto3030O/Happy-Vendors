import { afterEach, expect, it, vi } from "vitest";
import { sendMagicLink } from "./auth";

const { signInWithOtp, maybeSingle, insert } = vi.hoisted(() => ({
  signInWithOtp: vi.fn(), maybeSingle: vi.fn(), insert: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { signInWithOtp } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }), insert }) }),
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
