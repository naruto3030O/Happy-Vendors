import { AppShell } from "@/components/app-shell";
import { requireRole } from "@/lib/auth/session";

export default async function VendorLayout({ children }: LayoutProps<"/vendor">) {
  const profile = await requireRole(["vendor"], "/vendor");
  return <AppShell profile={profile}>{children}</AppShell>;
}
