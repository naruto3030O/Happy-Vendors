import { AppShell } from "@/components/app-shell";
import { requireRole } from "@/lib/auth/session";

export default async function WelcomeLayout({ children }: LayoutProps<"/welcome">) {
  const profile = await requireRole(["requester", "reviewer", "admin"], "/welcome");
  return <AppShell profile={profile}>{children}</AppShell>;
}
