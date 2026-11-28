import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { finishWelcomeAction } from "../staff/actions";

export const metadata: Metadata = { title: "Welcome · Happy Vendors" };

const COPY: Record<"requester" | "reviewer" | "admin", { title: string; points: string[] }> = {
  requester: {
    title: "You can invite the vendors your team needs",
    points: [
      "“Invite vendor” sends the supplier a one-time link; their application starts with your details filled in.",
      "Say when you need them by. Under 3 days needs a short reason — urgent invites move up the review queue.",
      "Large yearly spend counts towards priority once an admin confirms it.",
      "You'll see each invite's progress. Reviewers decide; you can't review or approve a vendor you invited.",
    ],
  },
  reviewer: {
    title: "You review supplier applications",
    points: [
      "The queue is ordered by priority — it changes the order only; every vendor gets the same checks.",
      "Open a case to see the documents, what the AI read, the findings and the checklist.",
      "Approve needs every required checklist item; overriding the AI needs a reason.",
      "You'll be reminded at 50 % and 80 % of each deadline. Mark yourself out of office in Notifications.",
    ],
  },
  admin: {
    title: "You run Happy Vendors",
    points: [
      "Rules, checklist, security, autonomy and strategic partners are versioned — every save shows a diff first.",
      "Invite staff from Users; deactivating someone ends their sessions and reassigns their cases.",
      "Confirm large spend on vendor invites; the audit log records every action.",
    ],
  },
};

/** Short role-specific welcome on the first sign-in (Phase 7.5). */
export default async function WelcomePage() {
  const me = await requireRole(["requester", "reviewer", "admin"], "/welcome");
  const c = COPY[me.role as keyof typeof COPY];
  return (
    <div className="mx-auto grid max-w-2xl gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Welcome{me.fullName ? `, ${me.fullName}` : ""}</h1>
      <Card>
        <CardHeader>
          <CardTitle>{c.title}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <ul className="grid list-disc gap-2 pl-5 text-sm">
            {c.points.map((p) => <li key={p}>{p}</li>)}
          </ul>
          <form action={finishWelcomeAction}>
            <Button type="submit">Get started</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
