"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth/session";
import { setAvailability } from "@/lib/review/case";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export async function markAllReadAction() {
  const me = await requireRole(["reviewer", "admin"], "/reviewer/notifications");
  const supabase = await createClient(); // RLS: only your own notifications
  await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("recipient_id", me.id).is("read_at", null);
  revalidatePath("/reviewer/notifications");
}

export async function availabilityAction(formData: FormData) {
  const me = await requireRole(["reviewer", "admin"], "/reviewer/notifications");
  const { moved } = await setAvailability(createAdminClient(), {
    profileId: me.id,
    actorId: me.id,
    outOfOffice: formData.get("out_of_office") === "on",
    muteNonUrgent: formData.get("mute_non_urgent") === "on",
  });
  revalidatePath("/reviewer/notifications");
  revalidatePath("/reviewer");
  return moved;
}
