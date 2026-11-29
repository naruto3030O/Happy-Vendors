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

/** Saved the moment a switch changes (no Save button). Out of office moves open cases at once. */
export async function saveAvailabilityAction(input: { outOfOffice: boolean; muteNonUrgent: boolean }): Promise<{ ok: true; moved: number } | { ok: false; error: string }> {
  const me = await requireRole(["reviewer", "admin"], "/reviewer/notifications");
  try {
    const { moved } = await setAvailability(createAdminClient(), {
      profileId: me.id,
      actorId: me.id,
      outOfOffice: input.outOfOffice === true,
      muteNonUrgent: input.muteNonUrgent === true,
    });
    revalidatePath("/reviewer");
    return { ok: true, moved };
  } catch {
    return { ok: false, error: "Couldn't save just now. Please try again." };
  }
}
