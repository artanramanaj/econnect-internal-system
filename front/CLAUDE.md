# eConnect — frontend

Angular 22, standalone components, zoneless. Tailwind v4; theme tokens live in the
`@theme` block in `src/styles.css`. Run tests with `ng test` (Vitest via
`@angular/build:unit-test`) — not `vitest` directly, which misses the globals setup
and fails every spec with `describe is not defined`.

## Folder conventions

- `core/` — app-wide singletons: guards, interceptors, services, models.
- `features/` — one folder per routed screen (`features/projects/`). Nest only when a
  feature has real siblings (`features/auth/login`, `features/auth/register`).
- `layouts/` — chrome assembled around `<router-outlet>`: `main-layout/`, `sidebar/`.
- `shared/` — reusable, app-agnostic UI. Nothing here may inject `AuthService` or
  hardcode a route name; if it does, it belongs in `layouts/` or `features/`.

A screen's own child components live in folders beside its files
(`features/auth/login/sign-in-form/`), so the whole screen reads as one unit. The
moment a second screen imports one, it moves to `shared/components/` — that is why
`brand-panel/` sits there and `sign-in-form/` does not.

Routes are declared in `src/app/app.routes.ts`, all lazy via `loadComponent`. Adding a
screen means a folder in `features/` plus a child route there — a sidebar link alone
does nothing.

## Naming

Modern CLI style: `sidebar.ts` exporting `class Sidebar`, not `sidebar.component.ts`.
Services keep the suffix (`auth.service.ts` → `AuthService`). Selector prefix `app-`.
Signal inputs (`input()`, `input.required()`), not `@Input()`. Control flow is `@if` /
`@for`, not `*ngIf` / `*ngFor`.

## i18n — Albanian (`sq`, default) and English (`en`)

The UI is bilingual and switches at runtime (ngx-translate). **Never hardcode
user-facing text** in a template or a TS file; every new string is a key added to
**both** `public/i18n/en.json` and `public/i18n/sq.json` (same key set — the pair is
compared by hand, so add to both in the same change). Keys are namespaced dot paths:
`fields.*` for form labels shared across screens, `common.*` for buttons, then one
namespace per screen (`login.*`, `users.table.*`, …).

- Templates: `{{ 'users.table.heading' | translate }}`; attributes as bindings,
  `[placeholder]="'login.usernamePlaceholder' | translate"`; params as
  `'users.requests.groupFor' | translate: { username }`. Import `TranslatePipe` in the
  component's `imports`.
- TS: `inject(TranslateService).instant('register.failed')`. A list built in TS (chips,
  steps, rules) holds keys and the template translates them; if it must hold text, read
  `LanguageService.current()` inside the `computed` so a switch recomputes it.
- Group names: `{{ role | roleName }}` (`shared/pipes/role-name.pipe.ts`), never
  `role.name` directly — the server sends English names, the pipe renders `roles.<code>`.
- Dates and numbers: pass `LanguageService.locale()` to `toLocaleDateString` and co.
- `LanguageService` (`core/services/`) owns the choice: localStorage, the account's
  `locale` (PATCH `/api/auth/me/locale`), `<html lang>`, and — through
  `core/interceptors/language.interceptor.ts` — the `Accept-Language` header on every
  `/api` call. API messages therefore arrive already translated: show `res.message`
  and `issues[].message` as they are. The switcher is
  `shared/components/language-switcher`.
- Data the server returns as translation keys (the permission matrix rows) is rendered
  with the pipe on the client, so a switch never needs a refetch.

## Testing

Specs are zoneless: mutating a plain field will not re-render. When a spec rebinds an
input, put signals on the host component — see
`src/app/shared/components/nav-link/nav-link.spec.ts`.

Specs that render `routerLink` need `provideRouter([])`. Anything that reaches
`AuthService` also needs `provideHttpClient()` + `provideHttpClientTesting()`, because
the service calls `inject(HttpClient)` in a field initializer — so the provider is
required at construction, not just when a request fires. `LanguageService` injects
`AuthService`, so the same applies to anything that reads the language (the switcher,
the user table, the edit drawer).

Any component whose template uses the `translate` or `roleName` pipe needs
`provideTranslateTesting()` from `src/app/core/i18n/translate.testing.ts` in its
providers. It serves the real `public/i18n/en.json` synchronously, so assert on the
English text.

jsdom has no `EventSource`, so the notification stream never opens in a spec by itself.
`core/services/notification.service.spec.ts` plays the server with a stand-in
`EventSource`; a spec that only needs the unread count or an arrival gives the component a
stub (`layouts/sidebar/sidebar.spec.ts`) or replaces `arrivals` / `resyncs` on the real
service (`features/notifications/notifications.spec.ts`).

jsdom has no `IntersectionObserver` either, so `app-scroll-pagination` never loads by itself
in a spec: click its "Load more" button to reach the end of a list
(`features/notifications/notifications.spec.ts`), or give it a stand-in observer
(`shared/components/scroll-pagination/scroll-pagination.spec.ts`).

## Lists: pages or scroll

- A table gets `app-pagination` (`shared/components/pagination`): page numbers, `?page=`.
- A feed that loads as it is scrolled gets `app-scroll-pagination`
  (`shared/components/scroll-pagination`) right after its rows. The caller keeps the rows
  and tells it `hasMore`, `loading` and `error`; it emits `loadMore` when its foot is within
  `ahead` of the visible part (by default one screen of the scrolling area, at least 800 px,
  so the batch is there before the person reaches the end instead of the list stopping at
  its last row).
  Such a list needs a cursor from the API (`before=<id>`), not a page number, if rows can be
  added or leave while it is read. The notifications inbox is the one user so far.
- Give such a list its own scrolling area with a bounded height (`overflow-y-auto` on the
  element around the rows and the foot), as the inbox does: the screen is `h-screen` and the
  card takes what is left. `app-scroll-pagination` measures against the nearest ancestor that
  scrolls. Do not let the whole page grow instead: the sidebar is as tall as the page and
  scrolls away with it, and the browser's scroll anchoring then holds the window to the
  sidebar's bottom, so each batch drags the view to the new end and loads the next one.

## Scrollbars

Every element that scrolls inside a page — `overflow-x-auto` around a table, `overflow-y-auto`
on a drawer, a dropdown or a list — also gets `scrollbar-primary` (a utility in
`src/styles.css`): a thin scrollbar in the brand colour on a light grey track. The window's
own scrollbar is left as the browser draws it.

## Toasts

`ToastService` (`core/services/`) shows plain text. The library draws a string as HTML, so
`shared/components/toast` escapes it first: never build markup into a toast, and never
escape the text yourself (it would show twice-escaped).
