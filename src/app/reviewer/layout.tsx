import { AppShell } from "@/components/app-shell";
import { requireRole } from "@/lib/auth/session";

export default async function ReviewerLayout({ children }: LayoutProps<"/reviewer">) {
  const profile = await requireRole(["reviewer", "admin"], "/reviewer");
  return <AppShell profile={profile}>{children}</AppShell>;
}
