"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createStaffAction } from "../actions";

export function CreateStaffForm() {
  const [state, action, pending] = useActionState(createStaffAction, { ok: true } as Awaited<ReturnType<typeof createStaffAction>>);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      <div className="grid gap-1">
        <Label htmlFor="cs-name">Full name</Label>
        <Input id="cs-name" name="full_name" required />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="cs-email">Work email</Label>
        <Input id="cs-email" name="email" type="email" required />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="cs-role">Role</Label>
        <select id="cs-role" name="role" className="h-9 rounded-md border bg-transparent px-2 text-sm">
          <option value="reviewer">Reviewer</option>
          <option value="admin">Admin</option>
        </select>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="cs-pw">Temporary password (at least 12 characters)</Label>
        <Input id="cs-pw" name="password" type="password" autoComplete="new-password" required />
      </div>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={pending}>{pending ? "Creating…" : "Create staff account"}</Button>
        {!state.ok && <p className="text-sm text-destructive">✖ {state.error}</p>}
      </div>
    </form>
  );
}
