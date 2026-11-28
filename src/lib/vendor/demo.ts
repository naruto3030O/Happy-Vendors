import "server-only";
import { getAppSettings } from "@/lib/config/settings-cache";

/** The seeded demo supplier, while the admin's demo mode is on. */
export async function isDemoVendor(email: string | null): Promise<boolean> {
  return (await getAppSettings()).demo_mode && !!email && email.toLowerCase() === (process.env.SEED_VENDOR_EMAIL ?? "vendor@vendorgate.test").toLowerCase();
}
