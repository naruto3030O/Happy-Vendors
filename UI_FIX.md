# UI_FIX.md — Make the staff screens match the vendor flow

Tested on the live site (https://happy-vendors-three.vercel.app) on 30 Nov 2026, signed in through the Dev Mode demo accounts as vendor, requester, reviewer and admin.

**Goal:** the requester, reviewer and admin screens must look like the same product as the vendor flow. The vendor flow is the design reference: copy its type sizes, spacing, surfaces and components. **Change visuals and wording only.** Don't change features, data or permissions, except the bugs in Section 2.

---

## 1. Design system (measured from the vendor flow)

Put these in one shared place (Tailwind theme / CSS variables / a `ui/` components folder) and use them on **every** screen. No one-off sizes.

| Token | Value (from `/vendor`) | Use |
|---|---|---|
| Font | Poppins | Everything. **No monospace** except inside Dev Mode panels. |
| Text colour | `#1C1C1C` | Body and headings |
| Muted text | the vendor flow's grey | Hints, meta |
| Page padding | `56px 72px` top/sides, max-width as vendor | All pages (staff pages use 48px now; match it) |
| H1 | 56px / 70px line-height, weight 600, letter-spacing −1.4px, one green word | Page title (already right on staff pages) |
| H2 (section) | **30px / 40px, weight 600, sentence case** | Section titles. Staff pages now use 16–24px UPPERCASE ("INVITE A VENDOR", "TEAM OUTCOMES · LAST 30 DAYS"). Replace all of them. |
| Lead text | 18–20px | Intro line under H1, empty-state messages |
| Body | **16px minimum** | Vendor flow never goes below 16px. Staff pages use 14px for ~40 elements and 12px in places. Raise to 16px. Table meta/captions may use 14px; nothing below 14px. |
| Surface | `#FAF5FF` (light lilac), rounded | Use it like the vendor flow does: for **items/rows** (document chips, list rows), not as giant wrappers around whole forms or dashboards. |
| Item row | lilac, pill/large radius, padding `16px 24px 16px 20px`, icon on the left | Queue rows, invite rows, notification rows, document rows |
| Primary button | black `#1C1C1C`, white text, pill, padding `0 36px`, large text | One per section |
| Secondary button | white, 1px border, pill | Filters, "Save", case actions |
| Divider | dotted line (as under the header) | Between sections, instead of boxes |
| Status | icon + plain word, green/orange/red text | Never raw enums (`needs_review`, `assist`, `gst_certificate`) |

**Layout rule:** a white page with H2 sections separated by dotted dividers. Lilac is for rows and small cards. Avoid "box inside box inside box".

---

## 2. Bugs found (fix these first)

| # | Severity | Where | What happens | Expected |
|---|---|---|---|---|
| B1 | **High** | Vendor → profile menu → **Sign out** | Page crashes: black screen "This page couldn't load". Console: `Error: An unexpected response was received from the server.` (Staff sign-out works and goes to `/staff?signed_out=manual`.) | Vendor sign-out ends the session and lands on `/` with the "You've been signed out" banner, same as staff. |
| B2 | Medium | Reviewer → Notifications | Shows "Action required: **Sharma Traders** … needs your review", but that case was approved (audit log: `review.approved` by Priya). | When a case is decided, reassigned or closed, mark its "Action required" notifications as resolved/hidden. Check `demo:reset` doesn't create assignment notifications for already-decided cases. |
| B3 | Medium | Review queue → **Open case** button | Clicking didn't navigate on the first try; the page stayed on the queue. Opening the URL directly worked. | Make "Open case" a plain `<Link>` covering the button; check nothing overlays it. |
| B4 | Low | Admin → Users → Suppliers | A leftover test account is listed: `— · smoke-1795892244@vendorgate.test`. | Delete it; make `demo:reset` remove `smoke-*` accounts. |
| B5 | Low | Admin → Audit log | Demo sign-ins are logged with Who = "system". | Log the demo account that signed in (e.g. "Priya Reviewer · demo sign-in"). |
| B6 | Low | Staff sign-in via demo dropdown | Takes ~8–10 s with no visible feedback. | Show a spinner/"Signing you in…" on the dropdown while it works. |
| B7 | Low | `/forbidden` page | Unstyled: no header or logo, small text stuck at the top of a blank page. | Use the normal header + footer, an H1 "You don't have access to that page", lead text, the two buttons, and an illustration (reuse `all-caught-up.webp` or the robot). |

---

## 3. Global fixes (all staff screens)

1. **Header**
   - Admin nav wraps onto two lines ("Review / queue", "Run / history"). Make nav items single-line (`white-space: nowrap`). If it doesn't fit, move Run history into a menu.
   - Profile pill truncates names ("Rohan Request…", "Asha A…"). Give the name more width; show role underneath as now.
2. **Headings:** every section heading becomes an H2 per Section 1 (30px, 600, sentence case). "CASES (1)" → "Cases (1)", "MY INVITES (1)" → "My invites (1)" and so on.
3. **No developer text in the normal UI** (show only when Dev Mode is ON):
   - spec references: "(Section 9.6)", "(Section 10)", "(Phase 7)", "(E15)", "(E16)", "rules v1", "checklist v1"
   - raw keys/enums: `needs_review`, `assist`, `gst_certificate`, `ACCOUNT_HOLDER_VS_CHEQUE`, `run · ef63c24b`, "completed · submit · v1"
   - "email: skipped: RESEND_API_KEY not set", "link valid 5 minutes"
   Replace each with plain words (e.g. `needs_review` → "Needs review", `assist` → "A person confirms every decision", `gst_certificate` → "GST certificate", check codes → their human label).
4. **Tables:** 16px body (14px allowed for secondary lines), no monospace, column headers 14px muted, rows separated by thin lines, enough column width that text never breaks mid-word (now: "Kaveri Spices Pri / vate Limited", "29AAKCK7724H1 / Z3"). No horizontal scrollbars inside small cards.
5. **Formatted IDs everywhere** (same as the vendor flow): GSTIN `29-AAKCK7724H-1Z3`, IFSC `UTIB 0000 009`, masked account `XXXX XXXX 8123`. Now some staff screens show raw `29AAKCK7724H1Z3`.
6. **Native form controls** (checkboxes, radio buttons, `<select>`, date input) → styled to match the vendor flow: rounded, Poppins, 44px tall inputs, green check/radio when selected.
7. **Empty states:** one lead sentence (18–20px) + optional small illustration, never a chart or table full of zeros.
8. **Dev Mode panels** (gradient) are fine. Keep them visually separate and only visible when Dev Mode is on.

---

## 4. Screen-by-screen

### Requester — `/requests`
- The whole invite form sits in one big lilac box. Remove that wrapper; put the form on white under an H2 "Invite a vendor". Keep inputs as they are.
- The Demo gradient panel is fine (Dev Mode only).
- "My invites": style each invite as a vendor-style lilac row with column labels (Vendor · Needed by · Supplies · Status), status as icon + words, and a right-side action ("View" / "Copy invite link").
- "How it works": fine. Change its heading to the H2 style, and use the same size for the 01/02/03 numbers as the vendor flow.

### Reviewer — Review queue `/reviewer`
- **Stats row:** labels 14px muted, numbers 30px/600 (now they're tiny and look like a spreadsheet). Use 4 equal lilac tiles with the vendor row radius, or a clean row separated by dotted dividers.
- **Case row:** vendor name must not truncate ("Kaveri Spices Private Li…"); give that column the most width. "AI suggests: Approve" on one line. Priority number 30px.
- **"Team outcomes":** the bordered 3×2 grid with truncated labels ("Pending (vendor to …") → 6 tiles with full labels on one line and numbers on the same baseline.
- "Waiting on vendors" empty state: OK, apply rule 7.

### Reviewer — Case view `/reviewer/cases/[id]`
This is the screen interviewers will look at most. Priorities:
1. **Order:** title → **AI recommendation banner** (biggest element: "AI recommends approve — every check passed") → **Decision panel** → evidence. The decision is now at the very bottom, after a long scroll.
2. **Make the right column sticky** on desktop: Checklist + Decision stay visible while scrolling the documents on the left. That also fills the large empty left area below the documents.
3. **"Priority 71/100 · why" and "Business need" cards:** use H2/H3 styles, 16px text, no tiny 12px footnotes.
4. **Document tabs** wrap onto 3 rows. Make them one horizontal scrollable row of pills, or a vertical list beside the viewer.
5. **Document viewer:** the browser's dark PDF toolbar clashes with the design. Show the page as an image or in a light frame with your own simple controls (page x/y, zoom, open in new tab).
6. **"Fields read from this document" table:** human labels ("GSTIN", "Legal name", not `gstin`, `legal name`), Poppins not monospace, confidence as a small badge ("100%"), source snippet as a quote line.
7. **"Key fields: typed vs documents":** stop mid-word breaks; use 3 clear columns (Field · Vendor typed · Documents agree?) with a single green tick + "3 documents match" and a "show details" toggle instead of listing every document inline.
8. **Checklist:** styled checkboxes (rule 6), each item 16px, "who/when" shown after ticking.
9. **Decision panel:** styled radio cards (Approve / Reject / Request info) with the AI's choice tagged. The warning becomes a compact one-line "Tick 6 required items to approve (2 of 6 done)" with a progress indicator, instead of listing every item. The password field and Approve button stay together at the bottom of the panel.
10. "Case actions" (re-run) as secondary buttons. The E15 demo panel stays Dev Mode only.

### Reviewer — Run history `/reviewer/runs`
- Table text is ~11–12px. Raise to 16/14px (rule 4).
- **"Outcome" column is misleading:** it shows the engine decision ("Needs review") even when the case was later approved (Sharma Traders). Show the **final status** (Approved / Rejected / Pending / Needs review), with the AI recommendation as a secondary line.
- Filters: style like the queue dropdowns; put them on one row above the table.
- Replace "completed · submit · v1" with plain words (rule 3).

### Reviewer — Live run view `/reviewer/runs/[id]`
- Good overall. Replace "Decision: needs_review" with "Waiting for a reviewer". Show stage durations in Poppins 14px (not monospace), and the stage's plain-English explanation in 16px muted under each stage title.

### Reviewer — Notifications
- Much better now. Raise text to 16px titles / 14px body. Fix B2. Dev email line only in Dev Mode (already behaving that way when Dev Mode is on; confirm it's hidden when off).

### Admin — Dashboard `/admin`
- Header wrap + name truncation (global 1).
- Remove "(Phase 7)" text and the monospace `assist` (rule 3).
- Card heading "DECIDED BY RULES VS BY A PERSON" overflows its card, and "Reviewers an…" is cut off by the "Run SLA check now" button. Use H2-style headings that wrap normally; put card buttons **below** the heading, not on top of it.
- "Waiting for a reviewer" card has a horizontal scrollbar. Make it a simple list.
- Cards are uneven heights with big empty areas ("Checks that fail most"). Use a 2-column grid with equal-height rows; empty cards use rule 7.
- Chart: keep it, but use the brand green and orange, 14px axis labels, legend 14px.

### Admin — Settings pages (`/admin/rules`, `checklist`, `autonomy`, `security`, `partners`)
- Remove "(Section 9.6)", "(Section 10)" from headings.
- Severity table: show the human label for each check ("Bank holder name vs cheque") with the code only in Dev Mode; styled selects.
- "Required documents per business type" grid: styled checkboxes, 16px labels, more row height.
- Number inputs: label + help text in the vendor style; units shown ("px", "0–255").

### Admin — Users `/admin/users`
- Make the "Actions" column consistent: every staff row shows the same set (Out of office · Deactivate), disabled where not allowed (e.g. the last admin), with a tooltip explaining why.
- Inline role `<select>` + "Save" → styled select that saves on change, with a "Saved" tick.
- Fix B4 (smoke account).

### Admin — Audit log `/admin/audit`
- Actions are monospace codes (`auth.demo_sign_in`, `run.completed`). Show human text ("Signed in (demo)", "Checks finished"), with the code in Dev Mode or on hover.
- Table 16/14px; fix B5.

---

## 5. Done when

- [ ] Every staff page uses the Section 1 tokens; no text below 14px; no monospace outside Dev Mode.
- [ ] Every section heading is the 30px sentence-case H2.
- [ ] No spec/phase/edge-case codes or raw enums visible with Dev Mode OFF.
- [ ] Header never wraps; names never truncate at 1280px width.
- [ ] Case view: AI banner + sticky decision panel visible without scrolling to the bottom.
- [ ] B1–B7 fixed.
- [ ] Checked at 1280px, 1440px and 390px (phone) widths.
- [ ] All tests still pass.
