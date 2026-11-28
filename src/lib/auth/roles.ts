// Shared by the proxy (edge of the request) and server code. No server-only imports here.

export const ROLES = ["vendor", "requester", "reviewer", "admin"] as const;
export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** Where each role lands after sign-in. */
export const ROLE_HOME: Record<Role, string> = {
  vendor: "/vendor",
  requester: "/requests",
  reviewer: "/reviewer",
  admin: "/admin",
};

/**
 * Route-area access rules (CLAUDE.md Section 3):
 *  - Vendor portal: vendors only (staff never act as a vendor).
 *  - Reviewer workspace: reviewers and admins ("admin can do everything a reviewer can").
 *  - Admin console: admins only.
 */
export const AREA_ACCESS: { prefix: string; roles: readonly Role[] }[] = [
  { prefix: "/vendor", roles: ["vendor"] },
  { prefix: "/reviewer", roles: ["reviewer", "admin"] },
  { prefix: "/admin", roles: ["admin"] },
  // Requesters (employees who need a vendor) and admins. Requesters never see the review workspace.
  { prefix: "/requests", roles: ["requester", "admin"] },
  // First-login welcome, any staff role.
  { prefix: "/welcome", roles: ["requester", "reviewer", "admin"] },
];

export function requiredRolesFor(pathname: string): readonly Role[] | null {
  const area = AREA_ACCESS.find(
    (a) => pathname === a.prefix || pathname.startsWith(a.prefix + "/"),
  );
  return area ? area.roles : null;
}

/** Only allow same-site relative redirects after login (prevents open redirects). */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  return next;
}
