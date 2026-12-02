import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { exchangeCodeForSession } = vi.hoisted(() => ({ exchangeCodeForSession: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { exchangeCodeForSession } }),
}));

const request = (query: string) => new NextRequest(`https://app.example/auth/callback?${query}`);

afterEach(() => vi.resetAllMocks());

describe("vendor email callback", () => {
  it.each([
    [{ name: "AuthPKCECodeVerifierMissingError" }, "link_browser"],
    [{ code: "bad_code_verifier" }, "link_browser"],
    [{ code: "flow_state_expired" }, "link_expired"],
    [{ code: "flow_state_not_found" }, "link_invalid"],
    [{ code: "unexpected_failure" }, "link_invalid"],
  ])("distinguishes exchange failures", async (error, expected) => {
    exchangeCodeForSession.mockResolvedValue({ error });
    const response = await GET(request("code=fixture"));
    expect(new URL(response.headers.get("location")!).searchParams.get("error")).toBe(expected);
  });

  it("reports provider expiry without attempting another exchange", async () => {
    const response = await GET(request("error_code=otp_expired"));
    expect(new URL(response.headers.get("location")!).searchParams.get("error")).toBe("link_expired");
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("returns to the application destination after a successful exchange", async () => {
    exchangeCodeForSession.mockResolvedValue({ error: null });
    const response = await GET(request("code=fixture&next=%2Fvendor%2Fapply"));
    expect(response.headers.get("location")).toBe("https://app.example/vendor/apply");
    expect(response.cookies.getAll()).toHaveLength(2);
  });
});
