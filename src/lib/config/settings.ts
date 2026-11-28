/**
 * Admin settings that the proxy and sign-in pages need (session policy, demo mode). Pure and light:
 * the proxy imports this, so it must not pull in the pipeline.
 */
import { DEFAULT_SETTINGS } from "./defaults";

export type SessionPolicy = {
  idle_timeout_minutes: number;
  require_relogin_every_session: boolean;
  step_up_before_decision: boolean;
  allowed_staff_email_domain: string | null;
};

export type AppSettings = { session_policy: SessionPolicy; demo_mode: boolean };

const DEFAULT_POLICY = DEFAULT_SETTINGS.session_policy as SessionPolicy;

export function parseSettings(rows: { key: string; value: unknown }[] | null | undefined): AppSettings {
  const map = Object.fromEntries((rows ?? []).map((r) => [r.key, r.value]));
  const p = { ...DEFAULT_POLICY, ...((map.session_policy as Partial<SessionPolicy>) ?? {}) };
  const idle = Number(p.idle_timeout_minutes);
  return {
    session_policy: { ...p, idle_timeout_minutes: Number.isFinite(idle) && idle >= 1 ? idle : 30 },
    // Env override for local testing; the admin setting is the normal switch.
    demo_mode: process.env.DEMO_MODE === "true" ? true : process.env.DEMO_MODE === "false" ? false : map.demo_mode === true,
  };
}
