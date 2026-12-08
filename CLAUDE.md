# eConnectSystem

Two apps, each with its own `CLAUDE.md`:

- `back/` — Express API on port 3000.
- `front/` — Angular app on port 4200; `/api` is proxied to the backend.

The product is bilingual: Albanian (`sq`, the default) and English (`en`), switchable at
runtime. Every user-facing string — UI text in the frontend, response messages in the
backend — must be added to **both** language files of the side it belongs to. See the
i18n section of `front/CLAUDE.md` and `back/CLAUDE.md` before adding any text.

## Business flow — catalogue → quote → project

EMS (eConnect Management System) is an internal tool on a private server. **Clients never
log in.** A quote reaches them as a PDF outside EMS, and their answer comes back by email,
phone or a signed order, which a person records.

1. **Catalogue.** Products and services (`items`) come from the nightly ProData sync or are
   added locally. A ProData item's synced fields are read-only in EMS.
2. **Quote.** A project manager builds the quote from catalogue items and free lines, priced
   per line (Algorithm 6.1): type a markup and the price follows, or type a price and the
   markup follows.
3. **Approval** (Algorithm 6.3). The threshold is 10%, stored in `app_settings` and never
   hardcoded (System Settings changes it). What happens below it depends on who saves the
   revision:
   - **Someone without `quote.approve`** (a project manager, a sales user): the quote becomes
     `PENDING_APPROVAL` and cannot be sent until an admin approves or rejects it.
   - **An approver** (admin, super admin): the save is not held. They get a warning, and the
     revision is recorded as approved by them at save time.

   The rule follows whoever saved the figures last (the revision's last in-place editor, else
   its creator), not the quote's author. Any edit after approval clears it and re-runs the
   check.
4. **PDF.** The PDF is generated, stored with its SHA-256, and the revision is locked. Built
   (`back/services/quotePdf.ts`, pdfmake): a PDF button renders the current version on
   demand, in Albanian or English, with a PREVIEW mark until the quote is sent. Marking it
   Sent renders it once more without the mark, in the language picked, stores it under
   `uploads/quotes` with its SHA-256 on the revision (`pdf_file`, `pdf_sha256`), and locks
   the revision; from then on that stored file is served, never regenerated. The PDF never
   shows cost or markup. eConnect's own details on it come from `app_settings`
   (`company.*`), set on the System Settings screen (or `npm run setting -- company.iban "…"`
   in `back/`), and so do the standard terms it prints in its own language.
5. **Outside EMS.** The PDF goes to the client by email or on paper; the client replies
   however clients reply.
6. **Acceptance.** A person marks the revision accepted, types the client's order reference
   and attaches whatever the client sent. Built, except the attachment: Accepted (status
   menu, `quote.accept`) asks for the order reference, the project manager and the contract
   deadline.
7. **Project.** EMS creates the project automatically, in that same transaction. Built
   (`back/services/projectService.ts`): the acceptance and its project succeed or fail
   together. The project gets a gap-free number (`PRJ-YYYY-NNNN`), a manager (an active user
   holding `project.manage`), the deadline, two **cost** budgets (equipment = the cost of the
   accepted revision's product lines, services = the cost of its service lines; see
   `projectFigures.ts`) and a bill of materials that copies the product lines. One project
   per quote. The Projects list and project page are read-only so far; a user holding
   `project.manage` only as OWN sees only the projects they manage, and budgets and unit
   costs need `project.view_cost`.

Steps 1–7 are built, except attaching the client's document on acceptance. Planning, team
members and change orders on a project are not built yet.

### Rules that hold everywhere in quoting

- **Partners, not clients.** One `partners` table with `is_customer` / `is_supplier` flags:
  a client can also be a supplier. The UI says "client" where it means a customer.
- **Lines belong to a revision, never to a quote.** A quote always has at least revision 1.0,
  created in the same transaction as the quote.
- **Edit in place until sent; a new version after.** "Save changes" edits the current
  revision in place while the quote is `DRAFT`, `PENDING_APPROVAL` or `READY_TO_SEND`. Marking
  it `SENT` locks the revision: the client holds those figures. From `SENT`, `DECLINED` or
  `EXPIRED` a change is a new version (1.0 → 1.1), which goes back to `DRAFT` (or
  `PENDING_APPROVAL`). Earlier revisions are never modified; exactly one has
  `is_current = true`.
- **The quote date is chosen, not stamped.** `quotes.quote_date` is the day the quote is
  dated: any day, earlier or later than today (a quote written before someone's holiday),
  today by default and again when a new version is started. The PDF prints it, and the
  Quotes list shows, sorts and filters by it. `created_at` stays the moment it was typed in;
  the dashboard's "Quotes created" counts by that. "Valid until" may not come before the
  quote date, nor be a day already gone unless it was saved that way.
- **Lines copy, they do not reference.** `sku`, `description`, `unit_cost` and `vat_rate` are
  copied onto the line when it is created, so later catalogue or VAT changes cannot alter a
  saved quote. `item_id` is nullable: free lines have no catalogue item.
- **Money is Decimal, never a float.** `decimal.js` end to end, strings at the API boundary.
  Unit prices keep 4 decimals, totals 2, rounded half-up. VAT is summed per rate and rounded
  once per rate.
- **The server is authoritative.** The client recalculates for instant feedback
  (`front/.../quotes/quote-pricing.ts` mirrors `back/services/quotePricing.ts` — change both
  together), but every save is recalculated on the server.
- **Quote numbers are gap-free** (`EC-YYYY-NNNN`, a legal requirement): reserved from
  `document_sequences` with `SELECT … FOR UPDATE` inside the creating transaction. Never a
  Postgres sequence — those skip numbers on rollback.
- **Status changes go through `back/services/quoteStatus.ts`**, the one transition map. No
  controller compares statuses on its own. The status menu offers only `MANUAL_TRANSITIONS`,
  and never lets a quote become ready or sent while its approval is pending or rejected.
  Every status change is written to `quote_status_changes` (who, when, from, to, note).

## Clients

`/partners` (sidebar "Clients") lists the customers in `partners`, active or not.

- `partner.manage` (super admin, admin, project manager) adds, edits, deactivates and deletes.
  `partner.view` (sales) only looks.
- The quote editor's dropdown and quick-create stay open to `quote.manage` / `catalog.*`, as
  before (`back/routes/partnersRoutes.ts`).
- **Delete only when unused.** A client on any quote or project cannot be deleted: the
  foreign keys are `RESTRICT`, and the server answers 409 `partners.stillUsed`. The way out
  is to **deactivate** (`isActive = false`), which can be undone.
- An inactive client cannot be picked for a new quote. Its existing quotes still save,
  because only quote creation checks `isActive`.
- Edits carry the row's `version`: a save over someone else's is refused with
  `partners.stale`.

Not built: managing a client's sites, the supplier flag, the ProData partner sync.

## Sales dashboard

`/dashboard` is where everyone lands after signing in, so the route has no guard. Its figures
come from one read, `GET /api/dashboard` (`back/controllers/dashboardController.ts`; the
arithmetic is in `back/services/dashboardFigures.ts`), and each widget is its own component
under `front/src/app/features/dashboard/`.

**Who sees what** — decided by the server:

- `report.sales` at ALL counts every quote; at OWN (a sales user) only the quotes that person
  created. Without it the page shows no figures and makes no request.
- The average markup is sent only with `quote.view_cost`; the list of quotes waiting for a
  project manager only with `quote.accept`.

**What the figures mean.** Amounts are net (`subtotal`, excl. VAT). A month or a quarter is a
calendar one in Kosovo time (`Europe/Belgrade`), not in UTC.

| Widget | Counts |
|---|---|
| Quotes created | Quotes with `created_at` this month, against last month |
| Sent, awaiting answer | Quotes whose status is `SENT` now, whenever they were sent; the oldest by `sent_at` |
| Accepted this month | Revisions with `accepted_at` this month. Win rate = accepted ÷ (accepted + declined + expired) this month, the last two from `quote_status_changes` |
| Average markup (accepted) | (Σ subtotal − Σ cost) ÷ Σ cost over this month's accepted revisions: weighted, never a mean of percentages |
| Quoted vs accepted | Last 6 months. Quoted = versions marked Sent in the month, a quote counted once per month at its last version sent in it. Accepted = versions accepted in the month |
| Quotes by status | This month's quotes by their status now |
| Accepted — waiting for a PM | Status `ACCEPTED` with no project. Normally empty: accepting creates the project. Only a quote accepted before projects existed lands here |
| Top products | Catalogue product lines on versions accepted this quarter, per item and unit, ranked by net value |

Not built: a Month / Quarter / Year switcher (the periods above are fixed), the catalogue-sync
banner and the Reports screen the design links to.

## Notifications

In-app only: no email. A person's own are at `/notifications` (no guard: everyone has some),
and the sidebar link carries the unread count. `back/services/notificationService.ts` writes
and reads them; who is told is in `back/services/notificationRules.ts`.

**Two tables.** `notifications` is one row per event or message; `notification_recipients`
is one row per person who received it, with their own `read_at`. An automatic notification
stores a **type and the params of its text**, never the text: the client renders
`notifications.types.<TYPE>.title|text` from `front/public/i18n`, so it follows the language
switch. A manual one stores the text as typed. A new type is an enum value, a
`NotificationParams` entry and those two keys in both languages.

| Type | Written when | Who is told |
|---|---|---|
| `QUOTE_PENDING_APPROVAL` | A save puts the quote into `PENDING_APPROVAL` (on entering it, not on every save while it waits) | Active holders of `quote.approve` |
| `QUOTE_APPROVED`, `QUOTE_REJECTED` | An approver decides; a rejection carries its reason | Whoever saved the figures (the last in-place editor, else the creator) |
| `QUOTE_ACCEPTED` | The project is created: on accepting, or by "create missing project" | Active holders of `project.manage`: admins and every project manager |
| `USER_REGISTERED` | Someone registers | Active holders of `admin.users` / `admin.users.non_admin` |
| `MANUAL` | An admin or super admin sends one from `/notifications/send` (`notification.send`) | Every active account, or the chosen ones |

- **Recipients are resolved by permission**, never by role name, and **never include the
  person who caused the event**.
- **The sender shown.** Every automatic notification, and a manual one sent by a super admin,
  shows "System" (`from_system`, decided when it is written); an admin's manual one shows the
  admin's name. `created_by_id` always records the real person, but the API sends no sender
  for a System message, except in a super admin's sent list (`notification.send` at ALL sees
  everything that was sent; at OWN, an admin sees only their own).
- **Written in the event's transaction, pushed after its commit.** `notify(tx, …)` runs
  inside the transaction that makes the event, so the notification exists exactly when the
  event committed. That transaction must be opened with `transaction()` from
  `back/lib/afterCommit.ts`, not `prisma.$transaction`: it is what pushes the row to open
  browsers once the commit is done, and never for a rollback. `notify` throws on any other
  transaction.
- **Live over Server-Sent Events, no polling.** `GET /api/notifications/stream` stays open,
  and `back/services/notificationHub.ts` keeps the open streams per user in memory (one Node
  process; several would need Postgres `LISTEN/NOTIFY` behind `publish`). The client is
  `front/src/app/core/services/notification.service.ts`, opened by the sidebar:
  - a stream lives as long as the access token that opened it; when the server then refuses
    the reconnect, one ordinary request lets `authInterceptor` renew the session first;
  - only a visible tab holds a stream (a browser allows six connections per site);
  - the unread count is always read from the server, on every open and on every arrival:
    the stream announces, the database counts.

- **The inbox loads as it is scrolled, by cursor.** `GET /api/notifications?before=<id>&limit=`
  returns the batch older than `before` and `hasMore`; there are no page numbers. The list
  moves while it is read (one arrives on top, one is read out of the Unread view), which
  would shift every page and repeat or skip rows. When the stream comes back, the newest
  batch is read again and joined to the rows already on screen. The sent list on
  `/notifications/send` is a table and keeps its pager.

Not built: email, deleting a notification, sending to a whole group, per-user preferences.

## System settings

`/settings`: a super admin (`admin.settings`) edits, an admin (`admin.settings.view`) sees the
same screen read-only; nobody else gets the link or the route. Values live in `app_settings`
(key → text, with who last changed it on the screen). `back/constants/settings.constants.ts`
is the one list of keys, with each one's type, limits and default: the readers in
`settingsService.ts`, the seed, `npm run setting` and `PATCH /api/settings` all go through it,
and `services/settingsRules.ts` checks a value (a stored one that no longer parses reads as
its default, so a hand-typed value cannot take quoting down). **Every default is what EMS did
before the setting existed.** A new setting is a registry entry, its reader, a field in the
layout in `front/.../system-settings/system-settings.ts` and its label in both languages.

| Section | Key (default) | What it does |
|---|---|---|
| Company details | `company.*`: legal name (required), address … IBAN, SWIFT | The quote PDF's header, footer and payment block; an empty one is not printed |
| Approval | `quote.min_markup_pct` (10) | The threshold of step 3 |
| Quote defaults | `quote.default_markup_pct` (20) | The markup a catalogue line starts with |
| | `quote.default_validity_days` (0: none) | "Valid until" = quote date + N on a new quote and a new version; it follows the quote date until someone changes it |
| | `quote.pdf_language` (sq) | The preview PDF and the Sent dialog start in it; the server uses it when no `lang` is given |
| | `quote.terms_sq`, `quote.terms_en` (empty) | Standard terms printed on every PDF in its language. A sent PDF is frozen, so it keeps the terms it was sent with |

The quote defaults reach the editor with `GET /api/quotes/options`.

Not built: VAT rates and units, sign-up and password rules, document-number prefixes (a
prefix changed in `document_sequences` lasts only until the next year's row is created).
