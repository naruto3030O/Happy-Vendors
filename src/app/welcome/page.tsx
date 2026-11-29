import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
import { ImageSlot } from "@/components/hv/image-slot";
import { btn, PageTitle } from "@/components/hv/ui";
import { finishWelcomeAction } from "../staff/actions";

export const metadata: Metadata = { title: "Welcome · Happy Vendors" };

const COPY: Record<"requester" | "reviewer" | "admin", { title: string; image: { file: string; description: string }; points: { title: string; text: string }[] }> = {
  requester: {
    title: "You can invite the vendors your team needs",
    image: { file: "welcome-requester.webp", description: "An employee handing an envelope (the invite) to the robot, which waves towards a supplier in the distance." },
    points: [
      { title: "Invite", text: "“Invite a vendor” sends the supplier a one-time link; their application starts with your details filled in." },
      { title: "Say when", text: "Under 3 days needs a short reason — urgent invites move up the review queue." },
      { title: "Spend", text: "Large yearly spend counts towards priority once an admin confirms it." },
      { title: "Follow", text: "You see each invite’s progress. Reviewers decide; you can’t review a vendor you invited." },
    ],
  },
  reviewer: {
    title: "You review supplier applications",
    image: { file: "welcome-reviewer.webp", description: "A reviewer with a magnifying glass looking at a document the robot holds up, both smiling." },
    points: [
      { title: "Queue", text: "Ordered by priority — that changes the order only; every vendor gets the same checks." },
      { title: "Case", text: "See the documents, what the AI read, what didn’t match and why." },
      { title: "Checklist", text: "Approve needs every required item ticked; disagreeing with the AI needs a reason." },
      { title: "Deadlines", text: "Reminders at 50 % and 80 % of each deadline. Set out of office in Notifications." },
    ],
  },
  admin: {
    title: "You run Happy Vendors",
    image: { file: "welcome-admin.webp", description: "An admin at a control panel of sliders and switches, the robot giving a thumbs-up beside a dashboard." },
    points: [
      { title: "Rules", text: "Rules, checklist, security, autonomy and partners are versioned — every save shows a diff first." },
      { title: "People", text: "Invite staff from Users; deactivating someone ends their sessions and moves their cases." },
      { title: "Spend", text: "Confirm large spend on vendor invites. The audit log records every action." },
    ],
  },
};

/** Short role-specific welcome on the first sign-in (also the staff "Help" page). */
export default async function WelcomePage() {
  const me = await requireRole(["requester", "reviewer", "admin"], "/welcome");
  const c = COPY[me.role as keyof typeof COPY];
  const first = (me.fullName ?? "").trim().split(/\s+/)[0];
  return (
    <div className="grid items-start gap-12 lg:grid-cols-[1.3fr_1fr] lg:gap-20">
      <div className="grid gap-10">
        <PageTitle green={first ? `${first}!` : "aboard!"} sub={c.title}>
          Welcome{first ? "," : ""}
        </PageTitle>
        <ol className="grid gap-8 sm:grid-cols-2">
          {c.points.map((p, i) => (
            <li key={p.title}>
              <span aria-hidden className="block text-4xl font-semibold text-brand md:text-5xl">{String(i + 1).padStart(2, "0")}</span>
              <p className="mt-2 text-xl font-medium text-ink md:text-2xl">{p.title}</p>
              <p className="mt-1 text-base text-ink md:text-lg">{p.text}</p>
            </li>
          ))}
        </ol>
        <form action={finishWelcomeAction}>
          <button type="submit" className={btn("dark", "lg", "h-14 min-w-56 text-lg")}>Get started</button>
        </form>
      </div>
      <ImageSlot file={c.image.file} description={c.image.description} className="hidden aspect-square w-full lg:grid" />
    </div>
  );
}
