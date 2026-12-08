# eConnect — backend

Express 5 + TypeScript (ESM: imports end in `.js`), Prisma 7 on PostgreSQL, zod 4.
`npm run dev` serves on port 3000 (tsx watch). Run `npm run typecheck` before calling a
change done. `npm test` runs the only unit tests there are (Node's built-in runner): the
quote pricing, VAT, approval-threshold and status-transition rules
(`services/quotePricing.test.ts`), the quote PDF's content (`services/quotePdf.test.ts`),
what a setting accepts and how a stored one is read (`services/settingsRules.test.ts`), what a
project takes from an accepted quote (`services/projectFigures.test.ts`), the sales
dashboard's periods and sums (`services/dashboardFigures.test.ts`), and notifications: who is
told (`services/notificationRules.test.ts`), the live stream's registry
(`services/notificationHub.test.ts`), the stream endpoint over real HTTP
(`controllers/notificationStream.test.ts`) and the after-commit queue
(`lib/afterCommit.test.ts`); keep them passing when touching `services/quotePricing.ts`,
`services/quoteStatus.ts`, `services/quotePdf.ts`, `services/projectFigures.ts`,
`services/dashboardFigures.ts` or the files those notification tests name. None of them needs
a database. A new test file has to be added to the `test` script in `package.json`, which
lists them one by one.

A transaction that calls `notify(tx, …)` — directly or through `createProjectForQuote` — is
opened with `transaction()` from `lib/afterCommit.ts`, never `prisma.$transaction`: see
"Notifications" in the root `CLAUDE.md`.

`npm run setting` lists the `app_settings` values (every key in
`constants/settings.constants.ts`: approval threshold, company details for the quote PDF,
quote defaults); `npm run setting -- <key> "<value>"` sets one, checked as the System Settings
screen checks it. Quote PDFs are stored under `uploads/quotes` (next to `uploads/brochures`;
`UPLOADS_DIR` moves both), and `assets/eConnect.png` is the logo printed on them.

## i18n — Albanian (`sq`) and English (`en`)

Every message a response carries is translated by i18next from `i18n/locales/en.json`
and `i18n/locales/sq.json` (same key set; **add every new key to both**). The language
comes from the request's `Accept-Language` header (`?lang=sq` for curl), picked up by
`i18nMiddleware` in `server.ts`. **Never put English text in a response.**

- Errors: `throw new customError("auth.invalidCredentials", StatusCodes.UNAUTHORIZED)`.
  The first argument is a `MessageKey`, typed from `en.json`, so a typo fails
  `typecheck`. Placeholders go in options:
  `new customError("positions.nameTaken", StatusCodes.CONFLICT, { params: { name } })`.
  `errorHandler` translates the key, which is why services never need `req`.
- Success messages in controllers: `message: t(req, "auth.signedOut")` or
  `t(req, "people.added", { firstName, lastName })`, from `i18n/index.ts`.
- zod schemas use keys as messages: `.min(8, "validation.passwordMin")`. A rule with no
  custom message falls back to a generic key by issue code (`validation.tooLong` with
  `{{max}}`) in `middlewares/validate.ts`, so zod's own English never reaches a client.
- Plurals: `stillHeld_one` / `stillHeld_other` in the JSON, addressed as
  `positions.stillHeld` with a `count` param.
- Labels the UI shows as data — permission-matrix rows, group names — are **not**
  translated here. Send keys (`matrix.rows.quoteManage`) or codes (`technician`) and let
  the client translate, so a runtime language switch re-renders without a refetch.
- Prefer one key per message; reuse it (`auth.usernameTaken` is thrown from two places)
  rather than minting near-duplicates.
