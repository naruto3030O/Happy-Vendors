import { AppShell } from "@/components/app-shell";
import { requireRole } from "@/lib/auth/session";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const profile = await requireRole(["admin"], "/admin");
  return <AppShell profile={profile}>{children}</AppShell>;
}
