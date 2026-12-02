import "server-only";
import { getAppSettings } from "@/lib/config/settings-cache";

/** The seeded demo suppliers (Vikram, and the second empty one, Neha). */
export function demoVendorEmails(): string[] {
  return [process.env.SEED_VENDOR_EMAIL ?? "vendor@vendorgate.test", process.env.SEED_VENDOR2_EMAIL ?? "vendor2@vendorgate.test"].map((e) => e.toLowerCase());
}

/** One of the seeded demo suppliers, while the admin's demo mode is on. */
export async function isDemoVendor(email: string | null): Promise<boolean> {
  return (await getAppSettings()).demo_mode && !!email && demoVendorEmails().includes(email.toLowerCase());
}
