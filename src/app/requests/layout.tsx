import { AppShell } from "@/components/app-shell";
import { requireRole } from "@/lib/auth/session";

export default async function RequestsLayout({ children }: LayoutProps<"/requests">) {
  const profile = await requireRole(["requester", "admin"], "/requests");
  return <AppShell profile={profile}>{children}</AppShell>;
}
