"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Supabase can report an expired link in the URL fragment (#error_code=otp_expired), which the server never sees. */
export function LinkErrorFromHash() {
  const router = useRouter();
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    const code = h.get("error_code");
    if (!code) return;
    router.replace(`/?error=${code === "otp_expired" ? "link_expired" : "link_invalid"}`);
  }, [router]);
  return null;
}
