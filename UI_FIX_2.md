# UI_FIX_2.md — Final fixes before recording

Source: Claude's live-site checks plus an external QA re-test (2 Dec 2026).
Work in the order below. **The vendor flow is the design reference.** Don't restyle the vendor screens beyond what's listed. Commit after each section.

---

## Part A — Bugs (do first)

### A1. Magic-link emails open localhost (High)
- The sign-in link emailed to vendors opens `localhost` instead of `https://happy-vendors-three.vercel.app`.
- Find how `emailRedirectTo` / `redirectTo` is built for: vendor magic link, staff invite, password reset, and vendor invite links.
- In production these must use the live origin, never a hard-coded value or an env var that says localhost. Prefer the request origin (server) / `window.location.origin` (client), with an env fallback.
- Tell the user exactly which setting to change, if any:
  - the Vercel env var (e.g. `NEXT_PUBLIC_SITE_URL`) → `https://happy-vendors-three.vercel.app`, then redeploy
  - Supabase → Authentication → URL Configuration → Site URL saved as the vercel.app URL; Redirect URLs include `https://happy-vendors-three.vercel.app/**` and `http://localhost:3000/**`
- Add a test that the redirect origin is the request's origin.

### A2. Raw codes visible with Dev Mode OFF (Medium)
- Reviewer → Run history → Open (run detail): the run summary shows `GSTIN_FORM_VS_CERT`, and stage messages show `not_found` and `PENDING`.
- Use the same plain-language finding text as the vendor screen ("The GSTIN entered differs from the GST certificate.").
- Translate stage status words (Pending → "Waiting", Not found → "Not found in the registry", and so on).
- Search **every** staff page (run detail, case view, run history, notifications, dashboard, audit log, settings) for remaining raw rule codes, enum values, snake_case keys and IDs when Dev Mode is OFF. Add a test that renders those views with Dev Mode off and fails if any `UPPER_SNAKE` or `lower_snake` token appears in visible text.

### A3. Checklist changes can be lost on reload (Medium)
- Rapidly toggling items and reloading while any item shows "Saving…" can lose changes (1 of 6 survived in the test).
- Add a section-level line under the Checklist title: "Saving changes…" → "All changes saved".
- While any save is pending: warn on reload/close (`beforeunload`) and on in-app navigation ("Your checklist is still saving. Leave anyway?").
- Keep per-item "Couldn't save — Retry".

### A4. Correction page heading (Low, accessibility)
- The heading reads "Action needed: 1 item to fix on your application1 item · version 1".
- The heading becomes only "Action needed: 1 item to fix on your application". Move "Version 1" to a separate muted metadata line below it, and drop the repeated item count.

---

## Part B — Spacing and information hierarchy (all screens)

Use the vendor flow's pattern everywhere: **page title → short explanation (12 px gap) → task section → action**. Section title → its supporting line: 8 px. Supporting line → content: 16–20 px. Between sections: the existing dotted divider with the current spacing. Primary actions sit consistently at the bottom of their section.

### Vendor screens
| Screen | Change |
|---|---|
| Landing + How it works | Step 02 "AI checks": only "Automated checks usually take under a minute." Step 03 "Get verified": "Our team confirms the result, and you're ready to work with us." No repeated wording. |
| Sign-in popup | Explanation directly above the email field; "Not a vendor? Staff sign in" below the primary button as a secondary row. |
| Vendor home (with applications) | Add an H2 "Your applications" with a one-line explanation ("Each row shows the application's current status."). Keep status and the next action ("Fix now" / "View") next to each other. |
| Vendor status | Company name + application reference together; then status + next action as their own group; then Progress / What to fix / Messages. In each fix row: issue title → one-sentence explanation → action button, grouped tightly, with larger gaps between rows. |
| Vendor correction | Item heading (e.g. "Correct GSTIN") → explanation → field → "Or replace the GST certificate" directly under the field help; larger gap before the next item. |
| Upload, details, review steps | Labels and hints close to their field; more space between field groups / document cards; primary action always bottom-right in the same place. |

### Staff screens
| Screen | Change |
|---|---|
| Staff sign-in | Employee-only explanation above the form; "Applying to become a supplier? Use the supplier sign-in" on its own secondary row below the form. |
| Requester invite + list | 8 px from each section title to a one-line purpose; 16–20 px before fields/list. In invite rows group vendor identity (name, email) separately from needed-by, spend and reason. |
| Review queue | "Cases" uses the same H2 as other sections (not 16 px), with 8–12 px before the filters; filters grouped on one row, a clear gap before the table. |
| Reviewer case header | Company name → AI recommendation + reason directly below → a quieter metadata row (deadline · owner · priority · version). In the evidence column, a short "What the checks found" summary before documents and comparisons. |
| Sticky decision panel | Checklist + its save state together; the password field and "Re-enter your password to enable Approve" directly above the Approve button. |
| Run history | Keep the two-line cell: run outcome in stronger weight, "Application now: …" quieter beneath. |
| Run detail | Before the stage list, group: outcome → plain-language reason → next action. Give each stage title space above its explanation. |
| Reviewer notifications | "My availability" and "Inbox": 8 px to a supporting line, then 16 px before switches / first notification. Each notification: title → reason → timestamp, in that order. |
| Admin dashboard | Reading order: outcome totals → "Where work is waiting" (waiting for a reviewer / on vendors) → recent runs → then timing and diagnostics. Under each chart title, one line saying what it counts and the time window. |
| Admin settings (Rules, Checklist, Autonomy, Security, Partners) | 12 px gap after the page title, then a one-sentence description of what the page controls. "Version history" visibly secondary. On Rules, add a small section index at the top (Thresholds · Required documents · Severity / failure handling) with jump links. |
| Admin Users, Invites, Audit | Record counts beside section headings; filters on their own row; on Audit, "Export CSV" sits with the filters and the result count; on Users, separate headings for "Invite staff" and the account lists. |

---

## Part C — Checks before finishing

- [ ] A1: request a magic link **from the live site** — the email link opens the live site.
- [ ] A2: with Dev Mode OFF, no raw codes/enums/IDs on any staff page (the automated test passes).
- [ ] A3: toggle quickly and try to reload while saving — a warning appears; after saving, reload keeps every change.
- [ ] A4: the correction page heading reads cleanly.
- [ ] Part B applied to every listed screen; vendor screens unchanged except the listed items.
- [ ] Phone width (390 px): no horizontal scrolling on vendor screens, review queue, case view and dashboard (use the browser's responsive mode).
- [ ] All tests pass, `next build` passes; push; update Progress.
