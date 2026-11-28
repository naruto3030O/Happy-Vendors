import { describe, expect, it } from "vitest";
import { authBanner } from "@/components/auth/banners";
import { parseSettings } from "@/lib/config/settings";
import { isLockedOut, jwtPayload, sessionVerdict, shouldTouch, signedInWithPassword, signInPathFor } from "./session-policy";

const jwt = (payload: object) => `x.${btoa(JSON.stringify(payload)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.sig`;

describe("session policy", () => {
  const base = { now: 10 * 60_000 * 6, idleTimeoutMinutes: 30, requireReloginEverySession: false, browserSession: true };
  it("ends a session idle for longer than the admin's timeout, not before", () => {
    expect(sessionVerdict({ ...base, seenAt: base.now - 29 * 60_000 })).toBe("ok");
    expect(sessionVerdict({ ...base, seenAt: base.now - 31 * 60_000 })).toBe("expired");
    expect(sessionVerdict({ ...base, seenAt: null })).toBe("ok"); // first request after sign-in
  });
  it("asks for a fresh sign-in when the session outlived the browser and the policy requires it", () => {
    expect(sessionVerdict({ ...base, seenAt: base.now, browserSession: false })).toBe("ok");
    expect(sessionVerdict({ ...base, seenAt: base.now, browserSession: false, requireReloginEverySession: true })).toBe("relogin");
  });
  it("refreshes the idle cookie at most once a minute", () => {
    expect(shouldTouch(100_000, 50_000)).toBe(false);
    expect(shouldTouch(200_000, 50_000)).toBe(true);
    expect(shouldTouch(1, null)).toBe(true);
  });
  it("recognises a password session from the JWT's amr claim (vendors are refused)", () => {
    expect(signedInWithPassword(jwtPayload(jwt({ amr: [{ method: "password", timestamp: 1 }] })))).toBe(true);
    expect(signedInWithPassword(jwtPayload(jwt({ amr: [{ method: "otp", timestamp: 1 }] })))).toBe(false);
    expect(signedInWithPassword(jwtPayload("garbage"))).toBe(false);
  });
  it("sends staff areas to /staff and everything else to the supplier page", () => {
    expect(signInPathFor("/reviewer/runs/1")).toBe("/staff");
    expect(signInPathFor("/admin")).toBe("/staff");
    expect(signInPathFor("/vendor/apply")).toBe("/");
  });
  it("locks staff sign-in after 5 failures", () => {
    expect(isLockedOut(4)).toBe(false);
    expect(isLockedOut(5)).toBe(true);
  });
  it("reads the admin policy and demo mode with safe defaults", () => {
    expect(parseSettings([]).session_policy.idle_timeout_minutes).toBe(30);
    const s = parseSettings([{ key: "session_policy", value: { idle_timeout_minutes: 15, require_relogin_every_session: true } }, { key: "demo_mode", value: true }]);
    expect([s.session_policy.idle_timeout_minutes, s.session_policy.require_relogin_every_session, s.demo_mode]).toEqual([15, true, true]);
  });
});

describe("sign-in banners", () => {
  it("covers every signed-out and link state in plain words", () => {
    expect(authBanner({ signed_out: "idle" }, "vendor", 15)?.text).toMatch(/after 15 minutes.*application is saved/);
    expect(authBanner({ signed_out: "expired" }, "vendor", 30)?.text).toBe("Your session expired. Your progress was saved — sign in to continue.");
    expect(authBanner({ signed_out: "relogin" }, "staff", 30)?.text).toMatch(/fresh sign-in/);
    expect(authBanner({ signed_out: "no_access" }, "staff", 30)?.tone).toBe("error");
    expect(authBanner({ error: "link_expired" }, "vendor", 30)?.text).toMatch(/expired or was already used/);
    expect(authBanner({ signed_out: "<script>" }, "vendor", 30)).toBeNull();
  });
});
