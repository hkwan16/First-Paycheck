# web/: First Paycheck frontend

Next.js 16 (App Router, typed routes, Cache Components) with React 19, Tailwind v4, TanStack Query
over a generated OpenAPI client, and Supabase Auth. The visual target is Mockup B
(`docs/mockup/*.dc.html`); `/dev/kit` shows every component next to it.

## Rules

- **No money math in the client.** Every number on screen comes from the API. Money arrives as
  integer cents and is only formatted (`lib/money.ts`, `<Money>`); never add, split, round for
  logic, or compare amounts here. Arithmetic belongs in `api/calc/`. The one exception is the
  Confirm screen's consistency check (`mathGate`, below): a display-side gate over the person's
  own entries, with the server's 422 as the authority. The one comparison a form makes is a typed
  value against an entry limit the API publishes in `openapi.json` (`lib/entry-limits.ts`, read
  back by its test; spec 018 rule 5e): never one amount against another, and never a limit that
  depends on the tax year. Those are the API's, shown from its `details.errors`.
- **Tokens only.** Colors, radii, shadows, type sizes and durations are the `@theme` tokens in
  `src/app/globals.css`. No raw hex anywhere else in `src/`; `src/lib/design/tokens.test.ts` and
  ESLint both enforce it.
- **Color means something.** Components take a `Tone`, not a color (`lib/design/tone.ts`): a
  `Hue` (`blue | coral | teal | plum | neutral`) marks a kind of thing, a `Status`
  (`confirmed | warning | off`) marks a state. Green is reachable only as `confirmed`, amber as
  `warning`, red as `off`. ESLint rejects `bg-|text-|border-|fill-|stroke-|ring-` plus
  `green|amber|red` outside `components/ui/**` and `lib/design/**`. The cash-flow diagram and
  legend swatches take a `FlowColor` (token names, mapped to classes by `flowBg`, `flowFill`,
  `flowRing`), never a status.
- **Tests first.** Every component, hook, reducer and lib function gets a failing `*.test.ts(x)`
  before the implementation. Config files are exempt.
- **No em dash** in any text, code, comment or commit. ESLint flags it in strings and JSX.
- Accessibility is part of done: labeled controls, keyboard paths, 44px targets, reduced motion
  (durations go to zero, press scale is dropped), reduced transparency (the header turns solid).

## Commands

pnpm comes from Corepack (`"packageManager"` in `package.json`). If `pnpm` is not on your PATH,
run `corepack enable` once, or prefix commands with `corepack pnpm`. The Node version is
pinned once, in `web/.nvmrc` (`nvm use` reads it); every workflow's `setup-node` step reads it
through `node-version-file`, and `engines` in `package.json` holds the range jsdom 31 requires
(22.22.2+, 24.15.0+ or 26+), which the pin must satisfy. Vercel's project setting for Node
(the Vercel dashboard, the project's Node.js version) is not in the repo and must match the
pin's major; hkwan16 has that dashboard.

| Command                                 | What it does                                                             |
| --------------------------------------- | ------------------------------------------------------------------------ |
| `pnpm dev`                              | Next dev server on :3000                                                 |
| `pnpm build`                            | Production build (also typechecks)                                       |
| `pnpm lint`                             | ESLint, zero warnings allowed                                            |
| `pnpm format` / `pnpm format:check`     | Prettier with Tailwind class sorting                                     |
| `pnpm typecheck`                        | `next typegen` (route types) then `tsc --noEmit`                         |
| `pnpm test` / `pnpm test:watch`         | Vitest (jsdom, Testing Library, MSW) over `src/**/*.test.ts(x)`          |
| `pnpm e2e`                              | Playwright: smoke (axe, screenshots, a Tab walk at 1280x820), auth flows |
| `pnpm exec playwright install chromium` | One-time browser install for `pnpm e2e`                                  |
| `pnpm gen:api`                          | Regenerate `src/lib/api/schema.d.ts` from `../api/openapi.json`          |
| `pnpm check:api`                        | Regenerate and fail if the committed schema drifted (CI)                 |

`pnpm e2e` starts `next dev` on :3100 (`/dev/kit` is a 404 in production builds) with
`NEXT_PUBLIC_FEATURES=e2e,sankey`. `playwright.config.ts` loads `web/.env.local` (variables
already in the environment win), so local runs use your Supabase project; see "End-to-end auth
tests" below.
Screenshot baselines live in `e2e/__screenshots__/` per platform: `*-darwin.png` for local macOS
runs, `*-linux.png` for CI.
CI runs Playwright inside `mcr.microsoft.com/playwright:v1.64.1-noble`; regenerate Linux
baselines in that same image (mount `web/` read-only, copy it without `node_modules`, run
`pnpm install --frozen-lockfile && pnpm exec playwright test --update-snapshots`, copy the
`*-linux.png` files back). Update baselines only in their own commit, after looking at the diff.

## Layout

```
src/app/            routes. page.tsx (`/`, home: sign in when signed out, else the home screen,
                    see "Home"); (auth)/sign-in; (app)/setup/{link,confirm,confirm/[documentId],spending},
                    (app)/setup/decisions/{emergency-fund,401k,health-plan,w4} (one step each;
                    /setup/decisions itself is the proxy's redirect to the first live step),
                    (app)/why (index of saved decisions), (app)/why/[decisionId], (app)/plan,
                    (app)/check-in (list of check-ins), (app)/check-in/[checkInId]; (app)/error.tsx
                    (the segment's error boundary); not-found.tsx (any address with no page, in
                    the app header, issue 237); dev/kit
src/app/auth/callback/route.ts  exchanges the email-link code for a session
src/app/auth/sign-out/route.ts  POST: ends this browser's session (see "Auth")
src/proxy.ts        Next 16 proxy (formerly middleware): refreshes the Supabase session, sends
                    signed-out requests for (app) screens to /sign-in, forwards the requested path,
                    and redirects /setup/decisions to the first live decision step; it leaves
                    /auth/sign-out alone
src/components/ui/  design system (below)
src/components/chrome/  app frame (below)
src/components/screens/<screen>/  one 'use client' screen component per page; home/HomeScreen is
                    the root's (see "Home")
src/components/sankey/  the cash-flow diagram: layout.ts, popover.ts, keyboard.ts, useFlowPopover,
                    useContainerWidth, CashFlowSankey, FlowStack (see "Cash flow diagram")
src/components/icons.tsx  the mockup's SVG glyphs, decorative, drawn in currentColor
src/lib/            api/ (schema.d.ts, types.ts, base-url.ts, auth-middleware.ts, client.ts,
                    upload.ts, download.ts, keys.ts, errors.ts, hooks/), auth/ (next-path, protected,
                    validation, errors, account, sign-out), supabase/ (env, client, server, proxy),
                    design/ (tone.ts, tokens.ts), money.ts, dates.ts, accounts.ts, categories.ts,
                    entry-limits.ts,
                    documents.ts, decisions.ts, decision-steps.ts, deep-equal.ts, explanations.ts,
                    escape-cancel.ts, features.ts, focus-handoff.ts, land-at-top.ts,
                    findings.ts, periods.ts,
                    setup-progress.ts, home.ts, routes.ts, navigation.ts, query-client.ts, cn.ts,
                    page-hydration.ts, page-title.ts, log-error.ts, timeout.ts, unsaved-guard.ts
src/app/dev/screens/{home,link,link/documents,account,spending,spending/load-more-failed,confirm,
                    confirm/manual,confirm/unread,confirm/benefits,confirm/extracting,
                    confirm/failed,confirm/confirmed,confirm-index,confirm-index/empty,
                    decisions/{emergency-fund,401k,401k/refused,health-plan,w4,
                    after-alpha},why,why/fallback,why/stale,why/emergency-fund,why/replaced,
                    why/not-loaded,why-index,check-in,check-in/complete,check-in/overdue,
                    check-in-index,plan,plan/empty,plan/waking,plan/unanswered,plan/refresh-failed}
                    a screen on the sample data, no API (development only); `account` is Link
                    with the header's account menu; `home` is the loading card in the root's frame
src/test/           setup.ts (jest-dom, MSW lifecycle, db reset, Recharts' batched updates settled
                    before jsdom closes: animation-frames.ts; Testing Library's async wrapper
                    taught Vitest's fake timers: async-wrapper.ts), render.tsx, fake-xhr.ts,
                    fake-download.ts (object URLs and anchor clicks recorded, no navigation),
                    fixtures/sample.ts (the Acme / J. Rivera dataset), fixtures/documents.ts (the
                    Acme pay stub as the API proposes it), fixtures/decisions.ts (profile, 401(k)
                    decision, explanations, calendar event), fixtures/k401-results.json (calculator
                    results made by api/calc, with make-k401-results.py), fixtures/planning.ts (the
                    emergency fund, health plans, goal, benefits plans and benefits proposal; results
                    from emergency-fund-results.json and health-plans-results.json, made by
                    make-emergency-fund-results.py and make-health-plans-results.py),
                    fixtures/w4.ts (the W-4 sample and decision; results from w4-results.json,
                    made by make-w4-results.py),
                    fixtures/cashflow.ts (the sample period's cash flow, spending summary and
                    recurring charges; `sandboxCashflow`, the Plaid sandbox's October with an
                    income-labeled outflow; `dynamicCashflow`, `user_transactions_dynamic`'s
                    October: loan ledgers left out, 12 cents of income, null shares), msw/db.ts (in-memory API state), msw/handlers.ts (every
                    route, stateful), msw/spending-handlers.ts (cash flow, summary, recurring;
                    `spendingDb`), msw/planning-handlers.ts (M6 and M7 calculators, goals,
                    benefits plans, benefits confirm; `planningDb`),
                    fixtures/checkins.ts (spec 015's November user: check-ins, findings, plan
                    lines, calendar, net worth, holdings), msw/checkin-handlers.ts (`checkinDb`),
                    fixtures/plan.ts (`GET /plan` built from the decision, goal, calendar and pay
                    stub fixtures; export jobs), msw/plan-handlers.ts (`planDb`)
e2e/                Playwright specs (smoke, auth.setup, auth, link, confirm, spending, decisions,
                    plan, import, check-in, why, alpha, persons-day; capture-setup, capture-screens,
                    capture-demo for the alpha document), support/auth.ts, support/api.ts,
                    support/spending.ts (a period with transactions), support/days.ts (a zone
                    whose date is not UTC's, and calendar dates in it), support/capture.ts (the
                    capture's upload, confirm and screenshots), support/demo.ts (the demo's
                    captions, pointer and MP4), support/a11y.ts (axe at every impact,
                    `blockingViolations`), support/settled.ts (an element's animations finished),
                    fixtures/ (synthetic acme-paystub.pdf and the script that makes it,
                    bank-export.csv), baselines
../docs/user-test/  the 5-to-8-person user test kit (script, quiz, consent, observation sheet)
```

## Component map

Each `components/ui` component is derived from a mockup class; the class is named in its doc
comment.

| Component                                       | Mockup                                            | Notes                                                                                                                                                                                                                                                                |
| ----------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`                                        | `.btn`, `-primary`, `-confirmed`, `-sm`, `-block` | `variant` default, primary, confirmed (requires `pressed`), destructive (deletes something); `size` md 44px, sm 36px; `href` renders a Next `Link`; `loading` keeps the label and width, sets `aria-busy`, ignores clicks; press scale 0.97 off under reduced motion |
| `Badge`                                         | `.badge`, `badge-*`                               | `tone`, `solid`, `icon`, `href`                                                                                                                                                                                                                                      |
| `Chip`                                          | `.chip`                                           | header context                                                                                                                                                                                                                                                       |
| `Card`                                          | `.card`, `.fallback`                              | `as`, `padding` 20 or 24, `gap`, `tint` confirmed or warning, `inset`                                                                                                                                                                                                |
| `Tile`                                          | `.result`, `.tile`                                | recessed panel, `tone` washes it in a hue                                                                                                                                                                                                                            |
| `StatTile`                                      | `.tile .k .v`, `.stat`                            | `label`, `value`, `sub`, `tone`, `size` md or sm; `loading` shows skeletons and sets `aria-busy`                                                                                                                                                                     |
| `IconTile`                                      | `.ico`, `.sev`                                    | `tone`, `label` (initials), `muted`                                                                                                                                                                                                                                  |
| `Bar`                                           | `.bar`, `.track`                                  | progressbar; `value` clamped 0-100; `tone` required; `height` 8 or 6; `indeterminate` slides a segment and drops `aria-valuenow`                                                                                                                                     |
| `JobProgress`                                   | `.bar` with a label row                           | a background job from `useJob`: label, status words in a polite live region, percent, blue bar (indeterminate until the job reports progress); dead or unreadable becomes a warning with Try again                                                                   |
| `Skeleton`                                      | none                                              | decorative placeholder for a value on its way; pulses, still under reduced motion; the region around it carries `aria-busy`                                                                                                                                          |
| `RelativeTime`                                  | none                                              | "4 minutes ago" in a `<time>`, kept current; server and hydration render the plain date, so the HTML never depends on the clock                                                                                                                                      |
| `KV`, `KVList`                                  | `.kv`                                             | a `<dl>`; `spacing` compact, comfortable, panel; `rules`                                                                                                                                                                                                             |
| `Seg`                                           | `.seg`                                            | generic options; role group of `aria-pressed` buttons; one tab stop; arrows, Home, End; `value` may be `null` (nothing chosen yet)                                                                                                                                   |
| `Input`, `Select`, `Label`, `Range`, `Checkbox` | `.input`, `.label`, `.range`, `.check`            | `Range` shows the two-sided label row and speaks `valueLabel`                                                                                                                                                                                                        |
| `FieldError`                                    | none (follows the input's invalid border)         | inline message under an invalid field; `id` for `aria-describedby`; renders nothing when empty                                                                                                                                                                       |
| `Notice`                                        | `.notice` and inline result rows                  | `tone` blue, confirmed, warning; `compact`; forwards `ref` (focus a notice that replaced the control pressed)                                                                                                                                                        |
| `CardErrorBoundary`                             | `.card` (fallback only)                           | class component; `title`, `className` (the card's layout classes, kept by the fallback); see "Error boundaries"                                                                                                                                                      |
| `RefreshFailedNotice`                           | `.notice` (compact)                               | `error`, `onRetry`, `retrying`; a polite `role="status"` "Could not refresh. Showing what loaded before." with the API's sentence and Try again, under a page or card that keeps the data a failed refetch left (issue 325); see "Cold starts"                       |
| `CardErrorNotice`                               | `.notice` (warning)                               | `error`, `fallback`, `onRetry`, `retrying`, `compact`; a `role="alert"` with the API's sentence (else the card's `fallback`, "Could not load your dates.") and Try again, in the data's place when a card's first read failed (issue 281); see "Cold starts"         |
| `Swatch`                                        | `.sw`                                             | token `color` or `dashed` (a $0 node)                                                                                                                                                                                                                                |
| `ListRows`                                      | `.list`                                           | hairline-separated rows                                                                                                                                                                                                                                              |
| `DropZone`                                      | `.drop`                                           | a real file input, keyboard operable; filters by `accept` (drops too)                                                                                                                                                                                                |
| `Money`, `Num`                                  | `.num`                                            | format only: cents in, tabular numerals, `decimals` 0 or 2, `signed`, `tone`                                                                                                                                                                                         |

A `destructive` Button (Yes, unlink; Delete account) sits beside a safe choice that is primary
(Keep), so the safe choice is never the weaker one (issue 205).

Chrome (`components/chrome`): `Wordmark`, `Header` (`chips`, `account` slot, `minimal`),
`TimeZoneSync` (renders nothing: saves the browser's time zone on the profile, see "The
person's day"), `SessionProblemNotice` and `LoadStatusNotice` (in the `(app)` layout above every
screen: why nothing loads, see "Auth" and "Cold starts"), `HeaderAccount` (server: "Sample data" chip, `UserMenu` and `RestoredPageGuard` from the Supabase
user), `UserMenu` (the user chip as an APG menu button: a `role="menu"` with "Sign out" and, below
a rule, a quieter "Account" `menuitem` that unfolds a nested menu holding "Delete account"; one Tab
stop, arrows, Home, End, ArrowRight or Enter unfolds Account and ArrowLeft folds it, Escape back to
the chip, Tab or a click elsewhere closes it; see "Auth" and "Deleting the account"),
`DeleteAccountConfirm` (a native modal `<dialog>`), `RestoredPageGuard` (see "Auth"), `NavStep` (`size` md 22px, sm 18px for a decision step), `SideNav`
(`current`, `done` from `lib/setup-progress.ts`, `hrefs` for id-bound screens, `calculators`;
"Decisions" nests its four steps, see "Decisions screen"; one list, stacked at every width),
`AppSideNav` (current item from the URL), `Shell` (header, nav column `1 1 200px` up to 240px,
full width above the page under 780px, and from 780px up stuck in view while the page scrolls at
`--spacing-nav-top`, the header's height `--spacing-header` plus the row's padding, no taller than
the window below it so a short window scrolls the nav on its own, issue 262; main `999 1 560px`,
skip link), `PageTitle` (`title`, `lead`, `aside`,
`eyebrow`), `StepFooter` (`back`, `next` with `primary`, `disabled` and `loading`; a disabled
next is a real disabled button, never a dead link; its links land the next page at the top with
focus on its title, with Next's scroll off and `onNavigate={requestLandAtTop}` (`STEP_LINK`),
which the new page's `HydrationMarker` carries out: `lib/land-at-top.ts`, spec 018 rule 6a,
issues 172 and 329).

### Desktop only

First Paycheck targets the desktop website only (November 1, 2026). The Playwright smoke runs at
1280x820 and there is no phone project or phone baseline. Spec 018 rules 11-17 (the side nav's
phone disclosure, issue 155) were removed with it: the side nav is the plain list at every width.
Narrow-window CSS that is cheap to keep stays (`max-nav:` and `max-sm:` grids, `Shell`'s nav column
stacking under 780px, the Sankey's `FlowStack` under a 640px container), but nothing is designed
or checked for a phone.

## Data layer

- **Hooks** live in `src/lib/api/hooks/` (one file per area, re-exported from `hooks/index.ts`);
  screens import them from `@/lib/api/hooks`. Reads use `$api.useQuery` (its `error` is the API's
  `{ error: { code, message } }` body); paginated reads and mutations use TanStack directly over
  `fetchClient`, through `unwrap()`, which throws an `ApiError` (`lib/api/errors.ts`): `status`,
  `code`, `error` (the body's error, so it reads like a bare body) and `retryAfterSeconds` from
  Retry-After. A mutation that throws its own class (`ResultMismatch`, `PayStubUnbalanced`) extends
  `ApiError`, and so do `UploadError` and `DownloadError`. A non-2xx answer the API did not write
  (a bare 502 with no body, a host's page) rejects from the client itself as `NoApiAnswer`
  (`answer-middleware.ts`: an `ApiError` with the status and no code, registered before the auth
  middleware so openapi-fetch runs it last, after a 401's refresh and retry), so a screen shows
  its error and never an empty state (issue 289). Turn errors into sentences with
  `apiErrorMessage(error, fallback)`, never by printing the object. It shows the API's message
  only when it reads as a sentence for people (`isPersonMessage`: no word with an underscore,
  such as `emergency_fund` or a field path), else the caller's fallback (spec 008 rule 22a,
  issue 162), so write a fallback that stands on its own. A 422 `validation_error` also carries
  `details.errors`, each `{ path, message }` at its place in the body (spec 007 rule 2a):
  `fieldProblems(error)` reads them, so a form shows each beside its field (`planRefusal` in
  `health-plan-format.ts` maps `['plans', i, field]` onto the plan table). `isUnanswered(error)`
  is true when the API never answered at all (no code: fetch threw, `status` 0, or the host's own
  page in place of the API's body), which the chrome offers to try again (see "Cold starts").
- **Limits** (M10): every write route can answer 429 `rate_limited` (with Retry-After, which the
  API exposes through CORS) and 413 `body_too_large`. `apiErrorMessage` turns any 429 into the one
  sentence `rateLimitMessage` makes, "You have reached the limit for now. Try again in about 20
  minutes." (`formatWait`, from `parseRetryAfter`; "later" without the header), and a 413 into the
  API's message, so a surface only adds its own lead ("Could not sync Chase."). Never special-case
  429 on a screen. `components/screens/limits.test.tsx` refuses every mutation surface with both and
  checks what it says; add a row for a new one.
- **Keys** (`lib/api/keys.ts`): `$api` caches under `[method, path, init?]`, so `['get', path]` is a
  prefix of every read of a route. Invalidate through the helpers there (`invalidateAccounts`,
  `invalidateSpending`, `invalidateLinkedData`, `invalidateRecurring`, `invalidateForJob`), not
  with keys spelled at call sites. `useTransactions` is an infinite query under
  `queryKeys.transactionPages(filters)`; the trailing `'pages'` keeps its `InfiniteData` apart
  from plain reads under the same prefix, so every invalidation of `queryKeys.transactions()`
  reaches every period's list too. `null` filters read nothing (the Spending screen before it
  knows its period); when the filters change the last rows stay on screen (`isPlaceholderData`)
  and `hasNextPage` is false until the new rows arrive, since the kept cursor is the old filters'.
  Its `isError` means the list itself could not be read; a failed Load more is
  `isFetchNextPageError`, and the card keeps the loaded rows, with an inline Try again that calls
  `fetchNextPage` for that page alone (issue 326). After an unlink, `invalidateAfterUnlink` reads again
  everything the institution's rows fed (spec 017 rules 12-14): accounts, transactions, summary,
  cash flow, check-ins (their cash flow), net worth, holdings, goals and the plan.
  `DELETE /sync/items/{id}` answers `{ recurring_job_id }`, the `recurring.detect` job it queued
  (or the one already waiting); `useUnlinkItem` follows it with `useJob` (`unlink.recurringJob`),
  and its `JOB_INVALIDATES` row reads recurring charges and check-ins again when it ends. The
  detection then queues a `checkin.monthly` refresh of an open check-in, whose id the client never
  sees: findings it retracts show on the check-in's next read.
  An imported CSV account (`provider: 'csv'`) has no Sync now (the API answers 422
  `not_plaid_item`), and its institution is removed, not unlinked (`removalWords` in
  `components/screens/link/account-format.ts`). An institution is named by `institutionName`
  (`lib/accounts.ts`: its name, else "Imported CSV" or "Linked bank") everywhere: the Link
  group heading, the account's initials tile and the Spending summary (issue 183).
  An account's role select (`roleOptions`; `roleSelectName` names it "Role for Plaid Checking ··0000", issue 242)
  offers "No role (counted in spending and net worth)", only the roles its kind takes
  (`account.allowed_roles`, spec 002 rule 31a; the API refuses any other with 422
  `role_not_allowed`) and "Not used (left out of spending and net worth)" (issue 241); an
  investment or retirement account's two say "net worth" alone, since Spending never reads it
  (spec 002 rule 31b, issue 265). A kind with no roles (a loan) gets no select but one `Checkbox`
  named for it ("Count Plaid Mortgage in net worth", `is_active`; unchecked sends what "Not used"
  sends) with `roleText` beside it ("Money owed, counted against net worth" or "Left out of net
  worth", spec 002 rule 31d). Its
  transaction count is `account.transaction_count` and `first_posted_at`
  (`transactionCountText`), never a page of transactions read to count them.
  Documents: `invalidateDocuments` after an upload or extraction, `invalidateAfterConfirm`
  (documents, pay stubs, benefits plans, the profile, the Spending months, the plan and the
  decisions, whose `review` a new stub can change) after a confirm. Decisions: `invalidateDecisions` (the list and every
  `GET /decisions/{id}`) and `invalidateAfterDecision` (also calendar, plan and goals) after a save.
  `useUpdateProfile` writes the saved profile into its cache and then `invalidateAfterProfile`
  (the decisions and the plan): a decision's `review` reads the profile.
- **The person's day** (spec 019, issue 232): the API dates everything by the person's day in
  the profile's `time_zone` (America/New_York until the browser reports one). `useToday()`
  (`hooks/profile.ts`) is `GET /profile`'s `today`, null until it answers; never date anything
  with `new Date()` (a timestamp's display in the viewer's zone, `formatDate`, is fine). No
  request sends a "today". `TimeZoneSync` (chrome, in the `(app)` layout, after the page
  hydrates) sends `Intl.DateTimeFormat().resolvedOptions().timeZone` with `useSaveTimeZone()`
  (`PUT /profile/time-zone`) when it differs from the saved zone, each zone at most once per
  page load (a refused one is logged once); the saved profile goes into its cache and
  `invalidateAfterTimeZone` reads everything else again. A sample screen that shows a date
  from today seeds `queryKeys.profile()` (`sampleProfile`, October 17). Every "Saved" date is
  the person's day: `savedDateText(decision, profile.time_zone)` (`lib/decisions.ts`) reads
  `saved_on` where the API gives it (`GET /plan`), else `created_at` in the profile's zone
  (`DEFAULT_TIME_ZONE`, New York, until one is saved), never the browser's (issue 328).
  `GET /plan` repeats decisions, goals, the calendar, explanation statuses and the newest pay stub,
  so whatever changes one of those invalidates `queryKeys.plan()` too (a goal change, a new
  explanation, a confirm, a sync's balances).
- **Calculators**: `useCalc(path, inputs)` (`hooks/calc.ts`) runs a `POST /calc/*` route as a
  query keyed by its body (`queryKeys.calc(path, body)`), so the same inputs never ask twice. It
  waits `CALC_DEBOUNCE_MS` (150 ms) after the inputs stop changing, keeps the previous result on
  screen while the next one loads (`placeholderData: keepPreviousData`), and returns `isBusy`
  for the result panel's `aria-busy` and `isCurrent` (the result is for the inputs on screen; only
  then can it be saved). Each query caches `{ inputs, result }` (`Calculated`), so `calc.inputs`
  is always the inputs `calc.data` was calculated from, also while a kept result waits for the
  next: label a result from `calc.inputs`, never from the inputs on screen. Seed a calculator
  query (`SampleScreen`) with that shape. Pass `null` inputs while the form is incomplete. Its `staleTime` is
  `'static'` when the client default is (the sample QueryClient), so it never reads the clock
  while rendering; otherwise `Infinity`, which still lets a 422 refetch it.
  `useCalcCheck(path)` asks a calculator once, as a mutation, whether it takes inputs before
  they go on screen (the health plan table's Compare, spec 012 rule 18b); it rejects with the
  `ApiError` and on success seeds the `useCalc` cache for the same body, so showing them asks
  nothing again. Build the check's body exactly as the card's `useCalc` inputs will be.
- **Decisions**: `useDecisions`, `useDecision(id)`, `useCalendar`, and
  `useSaveDecision(calculator)`, which posts `{ calculator, inputs, result, supersedes_id }` with
  `supersedes_id` set to the current version's id. A 409 `decision_conflict` (someone saved first)
  reloads the decisions; a 422 `result_mismatch` throws `ResultMismatch` (`fields` from the
  details) and invalidates that calculator's results so the card recalculates and asks to save
  again. `decisionSaveState(current, inputs, { ignore })` (`lib/decisions.ts`) drives the save
  button and badge in words with no version number (spec 018 rule 5a): unsaved ("Save", "Not
  saved"), `dirty` ("Save changes", "Changes not saved"), `review` ("Save again", "Needs review",
  whatever is on screen, while the current version's `review` from the API is not empty; spec 018
  rule 5c) or `saved` ("Saved", "Saved Oct 17"),
  comparing inputs structurally (`lib/deep-equal.ts`, so key order and object identity do not
  matter) and leaving out the `ignore` keys, inputs that are not what the person decided (the
  W-4's `W4_CONTEXT_INPUTS`, the health plan's `HEALTH_WHAT_IF_INPUTS`). The save is a step's one
  primary button: `stepFooter` gives every next link `primary: false` (rule 5b). The API
  names calculators `k401_match` and `health_plans`; the feature flags say `401k_match` and
  `health_plan`: convert with `calculatorIdOf`.
- **Goals and plans**: `useGoals()` reads `GET /goals` (a saved emergency fund decision makes or
  updates one); `useUpdateGoal()` PATCHes `{ goalId, patch }` (status `active`, `paused`,
  `reached`, or a new `monthly_contribution_cents`), writes the returned goal into the cache, then
  reads the list and the plan again. `useBenefitsPlans()` reads the confirmed plans (`GET /benefits-plans`,
  newest summary first) that the health plan card compares.
- **Explanations**: `useExplanation(decisionId)` reads `GET /decisions/{id}/explanation` (a 404
  means none yet); `useExplain()` posts `{ decisionId, force }` to `POST /explain` and writes the
  row it returns into that cache. `POST /explain` answers only once the explanation is final
  (verified or fallback), so there is nothing to poll; `force` makes a new attempt after a
  fallback. A 503 `llm_unavailable` means the API has no model configured.
- **Optimistic writes** cancel the affected reads, patch every cached copy (`setQueriesData` over
  the prefix, paged or not), keep a snapshot for rollback in `onError`, and invalidate in
  `onSettled`. Mirror what the server will write: `useFixCategory` also relabels the merchant's
  other rows as `rule` and sets `confidence: null`, as the API does. Destructive writes (unlink,
  delete the account) are not optimistic: the rows leave when the server says they are gone. A
  write whose control leaves with the rows (an institution's Unlink) is owned by the component that
  stays (`AccountsCard`), which reads the outcome from the mutation's state: a `mutate` callback is
  dropped once its component unmounts.
- **Job polling**: a route that queues work returns a `job_id`; pass it to `useJob(jobId)`, which
  polls `GET /jobs/{id}` every 1.5 s (`JOB_POLL_MS`), stops at `succeeded`, `dead` or a read error,
  and on finishing invalidates what its kind changes (`JOB_INVALIDATES` in keys.ts; add a row when
  a job kind starts mattering to a screen). Show it with
  `<JobProgress job={job.data} failed={job.isFailed} onRetry={...} />`. Sync jobs report no
  percent, so the bar stays indeterminate until they end.
- **A route the API does not have yet**: a screen that needs one gets a hook with the signature
  it will keep, returning `undefined`, next to a shape with a `TODO(<route>)` (the pattern
  `lib/api/pending.ts` held until every route landed). Screens render `undefined` as a skeleton
  (totals) or an empty state (lists), never a client-side substitute. To wire one: `make types`,
  delete its shape, return `$api.useQuery(...).data` under the key reserved in `keys.ts`, and add
  the MSW handler.
- **Spending reads** (`hooks/spending.ts`, `hooks/recurring.ts`): `useCashflow(period)` is
  `GET /cashflow`, the withholding lines beside the period's spending summary; the Spending screen
  reads its tiles and its diagram from that one response, and keeps the last period on screen
  while another loads (`keepPreviousData`). `useSpendingSummary(period?)` is the summary alone
  (setup progress reads it). A `Period` is `{ start, end }`; `null` sends no dates and the API
  reads the person's last complete month. `lib/periods.ts` builds the picker's options from
  `useToday()` (the person's today from `GET /profile`, null until it answers), keeping only the
  months `useSpendingMonths()` (`GET /spending/months`: a posted row on a counted account or a
  confirmed pay stub) lists (`optionsWithin`, spec 010 rule 5d). The picker is disabled until the
  months arrive, offers all six if they cannot be read, and always offers the period shown.
  The Transactions card and the diagram's category popovers list the period the summary shows
  (spec 003 rule 17a): `useTransactions(periodFilters(period))`, the chosen period or the dates
  `GET /cashflow` answered its default with (nothing until then; `NEWEST_SPENDING`, no dates,
  if the cash flow fails). Both ask `cash_accounts_only=true`, so the list holds only rows on the
  accounts the totals read (issue 200: loan ledgers sat unmarked under totals that left them out). `SpendingScreen` picks the filters and hands them to the card, whose
  `null` means not known yet, as the hook's does. Both build the same filters, so they share one
  cached list; setup progress reads `NEWEST_TRANSACTIONS`.
  Which bucket a category is in is the summary's `category_buckets` (spec 007 rule 20, issue
  305), never a table of the client's: `bucketOf(category, map)` in `lib/categories.ts`, which
  keeps only the words (`CATEGORY_LABELS`, `BUCKET_LABELS`, the bucket swatches) and groups the
  category select by the map it is given (`categoryGroups(map)`); a category the map does not
  name is `other`. `SpendingScreen` hands `GET /cashflow`'s `spending.category_buckets` to the
  Transactions card (no second request), and the Sankey layout reads it from the flow it draws.
  With no summary to read (the totals failed) the select lists every category ungrouped and the
  row's swatch is dashed. The MSW fixtures' `CATEGORY_BUCKETS` (`fixtures/cashflow.ts`) copies
  `api/sync/categories.py`; `categories.test.ts` holds it and the labels to the enum in
  `api/openapi.json`.
  `useRecurring()` lists recurring charges; `useUpdateRecurring()` PATCHes `user_status` or
  `name` optimistically, with rollback.
  The summary reads only the account kinds in `account_kinds_counted` (checking, savings,
  credit; spec 007 rule 21a): the summary card names only those accounts, the list and a
  category's popover hold only their rows (the API filters them), and `ledgerNote` says how many loan, investment and retirement rows
  `ledger_rows_skipped` left out (on Spending and the check-in's cash flow). A share of income the
  API sends as null (no income, or one over 1,000%: rule 25) reads `NO_SHARE`, "n/a, income too
  small to compare", through `shareText` (`spending-format.ts`); never work one out.
- **Check-ins and net worth** (`hooks/checkins.ts`, `hooks/net-worth.ts`): `useCheckIns()`,
  `useCheckIn(id)` (a 404 is not retried), `useUpdateFinding(checkInId, { onError })`,
  `useNetWorth(months)` and `useHoldings()`. `useUpdateFinding` takes `{ findingId, type }` with
  `type` `done`, `dismiss` or `undo` (sent as `user_action` `done`, `dismissed`, `null`). It is
  optimistic through the pure `findingsReducer` (`lib/findings.ts`), which mirrors the server
  (spec 015 rules 13 and 18: the action and its time, `handled_count`, `status` and
  `completed_at`); a refusal runs its `restore` action on that one finding only, so another
  finding changed meanwhile keeps its change, and the hook-level `onError` fires for every refused
  change (a `mutate` callback would miss an earlier one). The check-in and the list are read
  again (`invalidateCheckIn`) once no other finding write is in flight. `useCalendar({ from, to })`
  bounds `due_at`; with no bounds it is the plain read under `queryKeys.calendar()`. A finished
  `checkin.monthly` job refreshes the list and every check-in; a sync refreshes net worth and
  holdings. `useCheckInNow()` posts `POST /check-ins` (`start()`; 202 `{ job_id, check_in_id }`,
  the waiting job again while one is queued), follows the job with `useJob`, and gives `outcome`
  (`created`, `refreshed`, `skipped`) and `checkInId` from the succeeded job's `result`
  (`checkInRunOf`; before that, the 202's id, null for a month with no check-in yet), as `run`:
  `{ outcome, checkInId, inserted, retracted }`. A dead job is
  `job.isFailed`; `start()` again queues a new run.
- **The plan** (`hooks/plan.ts`, spec 016): `usePlan()` is `GET /plan`. `useExportPlan()` posts
  `POST /plan/export` (`start()`; the API returns the queued job again while one waits), follows
  the `plan.export` job with `useJob`, and gives `pdfUrl` once it succeeded; a dead job is
  `job.isFailed` and `start()` queues a new one. `useDownloadPlanPdf()` (by job id) and
  `useDownloadCalendar()` wrap the downloads below and resolve with the saved file's name.
- **Downloads** (`lib/api/download.ts`): a link cannot carry the bearer token, so
  `downloadPlanPdf(jobId)` and `downloadCalendar()` fetch through `fetchClient` with
  `parseAs: 'blob'` (the token, one refresh and one resend on a 401, like every request), name
  the file from Content-Disposition (`filenameFrom`, `filename*=` first, no directory part) and
  hand it over with `saveFile` (an object URL on a hidden anchor in the document, clicked, revoked
  after `REVOKE_AFTER_MS`). The API exposes Content-Disposition through CORS; without it (an older
  API) the names fall back to `first-paycheck-calendar.ics` and `first-paycheck-plan.pdf`. Failures
  are `DownloadError`, an `ApiError` (`status` 0 for no answer).
- **Uploads** (`lib/api/upload.ts`): `POST /docs` and `POST /accounts/import` (`importCsv`,
  wrapped by `useImportCsv`) go over XMLHttpRequest, because fetch cannot report upload progress.
  They share `sessionTokens` with the fetch middleware (one refresh and one resend on a 401; a
  401 `account_deleted` signs out at once), and fail with `UploadError`, an `ApiError`. `useUploadDocument` wraps the document upload; the Link documents card then calls
  `useExtractDocument` and follows the job with `useJob`. A row's Replace sends `replaces` (the
  row's document id) with the upload, and the API retires that document in the same request (spec
  004 rules 24-31): it leaves `GET /docs`, so the refreshed list shows the new row in its place.
  Nothing is removed on the client first; a refused replacement keeps the row and says why. In
  tests, `replaceDocument(id)` (msw/handlers.ts) does to `db` what the API does. A CSV import refused with 422
  `csv_invalid` carries its row errors: `csvProblems(error)` reads `{ errors, total }` (the first
  50 and how many in all); the Link screen's `CsvImport` lists them, offers Try again on 409
  `import_conflict`, and follows the two job ids the import returns. It reports an import, and
  keeps an account as the one to import into, only while the account list has that account
  (`useImportCsv` adds the imported account to the list at once), so removing the account clears
  both (issue 173). "Import into" lists only CSV accounts (`csvImportTargets`), and the result
  says what was new and what was already there (`importResultText` over `added` and
  `already_present`, spec 010 rule 15a, issue 231); a new file drops the last file's problems.
  The documents card's upload warnings are superseded by the next upload or Read (issue 240).
  `lib/documents.ts` maps a
  document's status to its badge and reason text (`documentBadge`: a confirmed pay stub that a
  newer confirm of the same paycheck superseded, `superseded` from the API, reads "Replaced by a
  newer copy" and offers no Replace, issue 199); `isReviewable`/`newestReviewable` pick what
  Confirm opens: a pay stub first, else a benefits summary that was read.
  A row the API marks `can_remove` (a failed upload, a superseded copy, or a benefits
  summary a newer confirmed summary superseded; spec 005 rule 22j, issue 264; spec 013 rule
  14a, issue 311) offers Remove, named for its row by `removeLabel` ("Remove failed pay
  stub", "Remove earlier copy of pay stub: Acme Corp, paid Oct 15, 2026", "Remove earlier
  benefits summary: Bronze HSA and Gold PPO"), through
  `useRemoveDocument` (`DELETE /docs/{id}`, not optimistic, owned by `DocumentsCard` since
  the row leaves with it). It asks nothing first: nothing the person confirmed is deleted
  (a superseded copy's stub stays). The notice that takes the row's place (`removedText`)
  gets focus, as an unlink's does. The superseded copies are folded under one control at
  the end of the list, "Show 2 earlier copies" (`earlierCopiesText`, `aria-expanded`),
  closed by default (rule 22k), with View and Remove on each once opened.
- **Money** is formatted only. Transactions keep Plaid's sign (positive is money out):
  `formatTransactionAmount` and `transactionFlow` in `lib/money.ts` turn that into "-$84.12" and
  "+$1,996.04". Counting rows (the source badges) is fine; summing amounts is not.
  `formatMoney(cents, { compact: true })` is the one compact form ("$450", "$6K", "$1.25M"), for
  the net worth chart's axis.
- **Dates, months and lists** have one home each (issue 397). `formatDate(value, style)` in
  `lib/dates.ts` is the only date formatter; its styles are `medium` "Oct 20, 2026", `short`
  "Oct 20", `month-year` "Oct 2026", `full` "October 20, 2026", `month-day` "October 20",
  `long-month-year` "October 2026", `month` "October" and `month-short` "Oct". A screen's own
  words (`monthName`, `periodText`, `checkInMonth`, the period picker's labels) are built from
  those styles, never from a local `Intl.DateTimeFormat`. A list of names is `joinList`
  (`lib/text.ts`): "Chase ··4821 and ··7730", "Taxes, other deductions and other spending",
  with no comma before "and", as the mockup's sentences read (spec 010 rule 5c); never an
  `Intl.ListFormat` or a hand-rolled join.

## Screen tests

- MSW handlers in `src/test/msw/handlers.ts` read and write `db` (`src/test/msw/db.ts`), seeded
  from `src/test/fixtures/sample.ts` and reset after every test, so a refetch after a PATCH reads
  the new value. `emptyDb()` gives a new user; assign `db.transactions` for pagination cases;
  `server.use(...)` overrides one route for an error or a delay.
- Spending routes (`GET /cashflow`, `GET /spending/summary`, `GET /spending/months`,
  `GET /recurring`, `PATCH /recurring/{id}`) live in `src/test/msw/spending-handlers.ts` over
  `spendingDb`, seeded from `fixtures/cashflow.ts` (`spendingDb.months` defaults to
  `sampleSpendingMonths`, the six months the picker can offer) and reset after every test. Wait
  for a period's option before picking it: the months can answer after the rows.
- Check-in routes (`GET /check-ins`, `GET /check-ins/{id}`, `PATCH .../findings/{fid}`,
  `POST /check-ins`, `GET /net-worth`, `GET /holdings`) live in `src/test/msw/checkin-handlers.ts`
  over `checkinDb`, seeded from `fixtures/checkins.ts` (November open with seven findings, October
  completed) and reset after every test. `GET /calendar` filters `from`/`to` over `db.calendar`.
  `POST /check-ins` works on the month of `checkinDb.now` (November); its n-th job is
  `checkInJobId(n)` in `db.jobs`, and one nothing scripted has already succeeded, having created
  the month's check-in (November's findings), refreshed an open one or skipped a completed one.
  `scriptJob(checkInJobStates(checkInJobId(1), { outcome, check_in_id }), onSucceeded)` before the
  click shows queued, running and succeeded instead (`onSucceeded` writes what the run would).
  A succeeded job's result carries `inserted` and `retracted` (by default all of November's
  findings for a created check-in, none otherwise), which the status line reads.
- Plan routes (`GET /plan`, `GET /plan/calendar.ics`, `POST /plan/export`,
  `GET /plan/export/{job_id}`) live in `src/test/msw/plan-handlers.ts` over `planDb` (`plan`,
  the export job ids handed out), reset after every test. `samplePlan()` (every decision saved;
  the 401(k) explanation verified, the health plan's a fallback, the W-4's not written),
  `partialPlan()` (the 401(k) only) and `emptyPlan()`; each figure is copied from its decision
  by the key the API names, never written by hand. The n-th export is `exportJobId(n)`; one
  nothing scripted has already succeeded, so `scriptJob(exportJobStates(exportJobId(1)))` before
  the click shows queued, running and succeeded. The PDF streams only for a succeeded export.
  Downloads in jsdom: `watchDownloads()` (`src/test/fake-download.ts`) records each saved file;
  call `restore()` and `vi.restoreAllMocks()` in `afterEach`.
- `scriptJob(states, onSucceeded)` scripts what `GET /jobs/{id}` returns poll by poll;
  `syncJobStates(id)` is queued, running at 40%, succeeded. `DELETE /sync/items/{id}` hands out
  `recurringJobId(n)` for the n-th unlink (the same id again while that job is still queued); one
  nothing scripted has already succeeded, and `scriptJob(recurringJobStates(recurringJobId(1)))`
  before the click shows queued, running and succeeded. `POST /sync/items/{id}/sync` on a CSV
  account's item is 422 `not_plaid_item`; `sampleCsvAccount` (fixtures/sample.ts) is one to push
  onto `db.accounts`. Drive polling with
  `vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) })` and
  `await act(() => vi.advanceTimersByTimeAsync(JOB_POLL_MS))`, and render with
  `renderWithProviders(ui, { advanceTimers: vi.advanceTimersByTime })` so userEvent keeps up.
  A user-event call, `waitFor` or `findBy*` returns as soon as it is done, without waiting for
  the fake clock (`src/test/async-wrapper.ts`), so wait with `findBy*` or `waitFor` for anything
  a request still has to bring, never `getBy*` right after another query.
- Uploads use XMLHttpRequest, which MSW does not see in jsdom: `installFakeXhr()`
  (`src/test/fake-xhr.ts`) records each request so a test can report progress and respond;
  restore with `vi.unstubAllGlobals()`. `extractJobStates(jobId, documentId)` scripts an extraction
  that writes `db.nextProposal` when it succeeds; `emptyDocuments()` clears the documents.
- Assert requests with `server.events.on('request:start', ...)` and remove the listeners in
  `afterEach`. For hooks, `renderHookWithClient(hook)` returns the `queryClient` for cache checks.
- `DELETE /me` empties `db` (`emptyDb()`) and answers 204. A test of the sign-out paths mocks
  `@/lib/supabase/client` and `@/lib/navigation` (see `UserMenu.test.tsx`, `account.test.tsx`).
  jsdom cannot submit a form as a navigation: catch the Sign out form's `submit` and prevent it.
- jsdom has no `showModal()`: `src/test/dialog.ts` (installed by `setup.ts`) opens, closes and
  cancels on Escape like a browser; the top layer, the inert page and the focus trap are checked
  in the Playwright smoke spec.
- `components/screens/card-boundaries.test.tsx` mocks one card per screen to throw and checks the
  rest of the screen still works; `limits.test.tsx` is the 429 and 413 table (see "Limits").
- Third-party widgets are mocked at the module (`vi.mock('react-plaid-link', ...)`, see
  `LinkScreen.test.tsx`), and the test calls the callbacks the widget would.
- Screen tests cannot name status colors (ESLint): test a tone through a pure helper
  (`sourceBadge`, `saveBadgeTone`) or in the `components/ui` tests.
- Ids the handlers make (`nextId`) use the `9000` group, fixture ids the `8000` group, so a save
  never makes a row with a fixture row's id, whichever test in a file runs first.
- A decision that needs review: set `review` on its `db.decisions` row (`SCHEDULE_CHANGED`,
  `SALARY_UNCONFIRMED` in `fixtures/decisions.ts`); a saved version has none. A plan's: set
  `review` on its decisions and rebuild `completeness` with `completenessOf`.
  `salaryQuestionOpen()` is `decisionsReady()` with the newest stub paid at a raise
  (`raisedPayStub()`, $2,916.67 twice a month) and `sampleSalaryReview()` on the profile ($70,000 to
  the dollar against the saved $65,000.00; the sample stub's own $64,999.92 is $65,000 to the
  dollar and asks nothing, spec 005 rule 24c); `PUT /profile` answers it when the body names its
  stub or takes its figure.
- Decisions: `decisionsReady()` seeds a confirmed pay stub (with `SAMPLE_ANNUAL_SALARY_CENTS` and
  `SAMPLE_RETIREMENT_CONTRIBUTION_PCT`, the API's figures for it; the confirm handler keeps them
  only for the sample's gross with its frequency or its retirement line, else null) and a profile
  with match tiers; `savedDecision()` adds v1 at 4%. `stub01Ready()` is issue 132's user instead:
  `stub01PayStub()` (stub-01, $109.62 of $3,653.85, `"3.00"`) and `stub01Profile`, with
  `stub01K401(pct)` results. `POST /calc/401k-match` answers from
  `fixtures/k401-results.json`, results the API's own calculator produced; a case not in it is a
  500 `test_fixture_missing`, never a result worked out in the test. To add cases, edit
  `make-k401-results.py`, run it from the repo root with
  `uv run --project api python web/src/test/fixtures/make-k401-results.py`, then `pnpm format`.
  `db.llmConfigured = false` makes `POST /explain` a 503; `db.explainOutcomes` scripts whether
  each attempt comes back verified or fallback. A stored row with `stale: true` is run again
  without `force`, as the API does.
- M6 routes live in `src/test/msw/planning-handlers.ts` over `planningDb` (goals, benefits plans),
  reset after every test: `POST /calc/emergency-fund` and `POST /calc/health-plans` answer from
  `emergency-fund-results.json` and `health-plans-results.json` (made by
  `make-emergency-fund-results.py` and `make-health-plans-results.py`, run like the 401(k) one; a
  missing case is a 500), saving either decision applies its effects (the goal and its
  contribution and review events; the enrollment deadline event), and a benefits confirm writes
  plans and the profile's match. Helpers: `savedEmergencyFund()`, `savedHealthPlan()`,
  `benefitsConfirmed()` (the three sample plans), `benefitsWaiting()` (the sample summary proposed).
  `POST /calc/w4` answers from `w4-results.json` (`make-w4-results.py`, which also writes the
  case each suggestion leads to once applied); a saved W-4 adds the `w4_submit` reminder, and
  `savedW4()` seeds v1 (the sample reading the saved 401(k) and Gold PPO decisions). Every case
  carries the stub's `current_withholding_per_paycheck_cents` (the sample's $297.76; null for a
  stub on another schedule); `stub01W4Inputs()` is issue 153's e2e account (stub-01's $272.44,
  the 401(k) at 5% and `stub01HealthDecision()`'s $4.00 Value HMO).
- Debounces: measure them on the fake clock instead of asserting "nothing yet at 149 ms", which
  races `shouldAdvanceTime`. Record `Date.now()` when the input stops and when the request starts
  (`request:start`), and assert the difference is at least the debounce. Set inputs with
  `fireEvent.change` so typing does not spread over the window being measured.

## Error boundaries

- **Per card**: `CardErrorBoundary` (`components/ui`, a class component because React has no hook
  for one) wraps every calculator card, the Sankey, the spending summary, recurring and
  transactions cards, the check-in's findings, plan lines and dates, net worth (on both check-in
  screens), every plan card and the Link cards. Wrap at the screen, around the card, with the
  card's title and its layout classes (`className`, so a flex basis survives the fallback). A
  render error shows the card's frame, its title and a calm blue `role="status"` notice ("This card
  could not be shown. The rest of the page still works, and nothing you saved has changed.") with
  Try again, which remounts the card (a new key). A new card on a screen gets a boundary.
- **Per segment**: `app/(app)/error.tsx` (Next's convention, which lets `redirect()` and
  `notFound()` through) catches what no card boundary did, inside the header and side nav: "This
  page could not be shown", Try again (Next's `retry`) and a plain "Reload the page" link to the
  same address.
- Both log once with `console.error` through `logErrorOnce` (`lib/log-error.ts`, which remembers
  error objects, so Strict Mode's second effect run does not log again). React logs a caught error
  too; there is no web Sentry.

## Cold starts

The API sleeps when idle (Render's free tier, after 15 minutes) and its first answer then takes
20 to 60 s, during which every screen shows skeletons and a disabled Continue (issue 258).
`LoadStatusNotice` (chrome, in the `(app)` layout under `SessionProblemNotice`) reads
`lib/api/load-status.ts`, which watches the query cache for the screen's first loads (active
queries with `status: 'pending'`, so a background refresh or a kept placeholder never counts):
once one has waited `SLOW_LOAD_MS` (4 s) without a break it shows a polite blue `role="status"`
notice, "The app is waking up. This can take up to a minute.", and drops it as soon as nothing
waits. A first load that failed because the API never answered (`isUnanswered` in
`lib/api/errors.ts`: fetch threw, `status` 0, or a body not in the API's shape, such as the host's
502 page) gets "Something on this page did not load." with Try again, which
`retryUnansweredLoads` turns into one `refetchQueries` over exactly those; TanStack puts a
data-less query back to `pending` while it refetches, so the waking notice takes over if the
retry is slow too. A refusal the API did answer (a 404, a 422, a 500 `internal_error`) carries a
code and is the screen's to show, so the notice says nothing about it; a session read that timed
out is `SessionProblemNotice`'s. A local stack answers well under the threshold, so the smoke
spec sees both states only on their samples (issue 286): `/dev/screens/plan/waking` seeds the
plan's read as still waiting (`seed.waiting`: a fetch in flight that never settles, which the
hook's own read joins) and its smoke row waits `SLOW_LOAD_MS` for the notice;
`/dev/screens/plan/unanswered` seeds it as failed with a `NoApiAnswer` (`seed.failed`). Tests
shorten nothing: they drive `SLOW_LOAD_MS` on the fake clock with a delayed MSW handler.

- **A refresh that fails is not a first load** (issue 325). TanStack keeps the data when a refetch
  fails, and refetches happen while a page is open (`TimeZoneSync` invalidates everything after
  hydration; every save calls `invalidateAfterDecision`), so `PlanScreen`, `CheckInScreen` and
  `NetWorthCard` (its holdings too) test `data` before `isError`: with data, the page stays and a
  compact `RefreshFailedNotice` (`components/ui`: "Could not refresh. Showing what loaded before.",
  the API's sentence or the waking words above when it never answered, Try again calls `refetch`)
  sits above it; only a first read that fails shows the error in the data's place. Test it by
  answering the first read and refusing the next, then `invalidateQueries` on the read's key.
  Sample: `/dev/screens/plan/refresh-failed` (the plan's read seeded failed, its data kept).
- **A first read that fails offers Try again** (issue 281). A refusal the API answered (a 500
  `internal_error`) is the card's to show, and the chrome says nothing about it, so a card that
  showed a sentence alone left nothing to click. `CheckInIndexScreen`, `CheckInScreen` (any
  failure but `not_found`), `DeadlinesCard` and `NetWorthCard` (its holdings too) show a
  `CardErrorNotice` (`components/ui`: a warning `role="alert"` with the API's sentence, else the
  card's own, such as "Could not load your net worth.", and Try again, which calls the read's
  `refetch`) in the data's place. No sentence asks the person to reload the page. Test it with an
  MSW handler that refuses `{ once: true }`, then click Try again and wait for the data.

## Deleting the account

The header's account menu (`UserMenu`) keeps Delete account a step away from Sign out (issues 205
and 267): under Sign out and a hairline sits a quieter "Account" item (`aria-haspopup="menu"`,
`aria-expanded`), and only once it is unfolded does the nested menu show Delete account, small
(`size="sm"`) and in the `destructive` Button style, so one stray click on the open menu can at most
unfold the section. Unfolding it (a click, Enter or ArrowRight) focuses Delete account, ArrowLeft
folds it back onto Account, and it is folded again whenever the menu reopens. Delete account closes
the menu and opens `DeleteAccountConfirm`, a native `<dialog>` opened with `showModal()` (issue 242: the dialog role, named by its heading, the
page behind inert so Tab stays inside, Escape closes it except while the deletion runs): what goes,
a field labeled "Type delete to confirm" (focused; capitals and spaces around the word do not
matter; Enter submits only once it says delete), Delete my account and Keep my account. Keep and
Escape give focus back to the account chip (the menu item that opened it closed with the menu), and
its content mounts only while open, so it never reopens half typed. `useDeleteAccount` calls
`DELETE /me`, then
`sessionTokens.accountDeleted()`: the local session is cleared through the Supabase client and the
browser goes to `/sign-in?deleted=1`. Success means the page is unloading, so the button stays busy.
A failure says "Your account was not deleted." with the reason and keeps the person signed in.

## Accessibility audit (M10)

Every sample screen runs in the smoke spec at 1280x820: axe, the visual baseline, and a Tab
walk (`tabWalk`): every control a person can Tab to (tabindex 0; a roving group's one stop) is
reached, each shows a focus ring (an outline on it, or on the ancestor that draws one for a
visually hidden input, as `DropZone` does), none lands under the sticky header, and Tab leaves the
page (a date field takes one Tab per part and is not a trap). Each screen also checks that its
h1 ends within the first screenful. M10 added the sample screens that
were missing: sign-in after a deletion (`/sign-in?deleted=1`), Confirm while reading, failed and
confirmed, and `account` (the account menu); the unlink and account deletion confirmations are
checked in place. The axe helper is `blockingViolations` in `e2e/support/a11y.ts` and the
animation wait before it is `settled` in `e2e/support/settled.ts`; `alpha.spec.ts` runs the same
audit on every screen the real API reaches (issue 396), the states the samples never show. The
e2e specs wait on conditions, never a fixed time; the one `waitForTimeout` is the demo recording's
`viewerPause` (`support/capture.ts`), a hold for a person watching.

What the audit found and fixed:

- axe at serious or critical: nothing on any screen. At every impact, one minor
  `aria-allowed-role`: the account deletion confirmation put `role="group"` on its `<form>`; the
  group is now a `<div>` around the form. With that, no screen has a violation at any impact, so
  the smoke spec's gate is now every impact, not only serious and critical.
- Keyboard: every control on every screen was reachable with a visible ring and no trap; the walk
  stays in the smoke spec so it stays true. Focus after an action that removes its control now
  moves somewhere useful: an unlink focuses its done notice, Keep my account returns to Delete
  account. The decision cards (issue 167) do it with one hook, `useFocusHandoff`
  (`lib/focus-handoff.ts`): `moveTo(key)` in the handler or the mutation's `onSuccess`,
  `ref={target(key)}` on what takes focus, focused once it is on the page and enabled (a container
  focuses its first Tab stop). The rule: an editor that opens in place of its button focuses its
  first field; closing it returns to the button that opens it again (or, when nothing opened it,
  the first control of what replaced it: the 401(k) slider, the health plan usage); a swapped pair
  (Mark reached, Not reached yet) focuses the counterpart; a removed plan or tier focuses the one
  in its place, an added one its first field; Apply suggestion focuses the W-4 entry it filled.
  Use it for any new control that removes itself. Escape cancels every inline editor that has a
  Cancel (the goal's contribution, the 401(k) plan details, the health plan table, the recurring
  Rename, a Confirm field) through one handler, `cancelOnEscape(cancel)` (`lib/escape-cancel.ts`,
  issue 184), on the editor's `<form>` and given the function Cancel calls, so focus returns the
  same way. It leaves Escape to a control that called `preventDefault()` on it first and to an
  input method that is composing; an editor with no Cancel (the first plan details) gets none.
- Live regions (issue 398): a polite region (`role="status"`) is rendered before it has anything
  to say and filled when the state arrives, `sr-only` while empty so it moves no pixels
  (`ExportCard`, `CheckInNow`, the Why screen's writing progress, the Transactions card's saved
  fix, Confirm's `ProgressNotSaved`), because a region that mounts already holding its text may
  never be announced.
- Motion: every `animate-` and `transition` was checked (`Bar`, `Button`, `Seg`, `Skeleton`,
  `DropZone`, `FieldRow`, `UserMenu`, the Sankey's popover and bands; Recharts runs with no
  animation). Durations are tokens that reduced motion sets to zero; the indeterminate bar and the
  button spinner pulse in place; the popover fades instead of growing. One bug: `Seg` transitioned
  `transform` while Tailwind v4's `scale-*` sets `scale`, so its press feedback never animated; it
  now transitions `scale`, like `Button`. The smoke spec's reduced-motion test emulates the setting
  and fails on any running movement animation or a movement transition with a duration.

## Confirm screen

`/setup/confirm` opens the newest pay stub waiting for review (else a benefits summary); `/setup/confirm/[documentId]`
reviews one (`ConfirmScreen`, which also covers the extracting, failed, confirmed, benefits and
offer letter states).

- **Tab title** names the document's type (`tabTitleFor`, from `documentTypeLabel`): "Confirm
  pay stub", "Confirm benefits summary" or "Confirm offer letter". The page's `metadata` cannot know the type, so it names the
  step until the document loads; then the screen renders React's `<title>` (`pageTitle` from
  `lib/page-title.ts`, the root layout's template), which React places ahead of the metadata's.
  The side nav keeps the mockup's "Confirm pay stub": step 2 is the pay stub's.

- **State** is `confirmReducer` (`screens/confirm/confirmReducer.ts`), ported from the mockup's
  script: `select`, `toggle`, `edit`/`draft`/`save`/`cancel`, `confirmAll`. Every value is a
  proposal until confirmed, and `payStubValues` sends only confirmed values. `parseDraft` reads
  money with `parseMoney` (cents), dates as ISO, choices (pay frequency) from `FIELD_CHOICES`.
- **Math gate**: `mathGate` checks gross minus deductions equals net over the confirmed or drafted
  values (`ok`, `off` with the difference, `unknown` when a value is missing or invalid). Which
  fields take part comes from each field's `role` (`gross`, `deduction`, `net`) in the API
  response, never a list of keys. Continue needs every field confirmed and the gate `ok`. The
  server checks again: a 422 `pay_stub_unbalanced` becomes `PayStubUnbalanced` from
  `useConfirmDocument`, and the screen renders its diff (`MathNotice`).
- **Manual entry**: a proposal with `manual_entry_required` starts every field empty and in edit;
  the source pane shows the lines to type from, Confirm all is off, and each row saves on
  its own. The notice says why in the past tense (`statusReasonText`: what happened when it was
  read, never "right now"), and when the API says `can_read_again` (the AI was unavailable: no
  model, a spent budget, failed attempts; spec 004 rules 32-37) it offers Read again (`ReadAgain`,
  also under a benefits summary nothing was read from; the Link row has its own Read again).
- **Source pane**: the document's lines with private numbers hidden, drawn as labeled bars
  (`role="img"`, "Hidden number"), and the selected field's line marked `aria-current`. It is titled
  after the document ("Your pay stub", "Your benefits summary"), never with how it was read, so it
  is true whether or not the lines were sent to the model (spec 004 rule 37). The badge counts
  hidden numbers (`hiddenText`). Screen words never name internals (the AI, a pipeline, a
  confidence score): each row's badge says where its value came from (`valueBadge` in
  `field-format.ts`, spec 005 rule 23a): "Read clearly", "Check this" (read below 0.9, or
  nothing read), "Added up" or "Your entry" once the value differs from the one read
  (`isEntered`); manual entry shows none (issues 209, 230).
- **Confirm none** (rule 23b): a deduction with no value read (`canBeNone`) offers "Confirm
  none", which confirms $0.00 (`confirmNone`); saving its editor empty does the same. Gross,
  net and the dates still need a value, and Confirm all never fills one in.
- **Progress survives a reload** (rules 23c-23e, issue 229): the reducer's fields go to the
  API as a draft (`reviewDraft`, `PUT /docs/{id}/review`) after every change to a value or
  a confirmed state, never per keystroke, through `useSaveReview` (one request at a time,
  the newest draft wins, the state worked out during render). The screen starts from the
  proposal and applies `document.review` (`withReviewDraft`). The count line adds
  "Saving your progress" or "Progress saved" (`SaveStatus`), and a failed save shows
  `ProgressNotSaved`. The draft is not confirmed data; only Confirm stores values.
- **Confirmed values** (rule 22h, issue 243): a confirmed stub (superseded too) or summary
  lists what was stored from it read-only under its title (`ConfirmedValues.tsx`, a
  region named "What you confirmed"), from `document.pay_stub` or `document.plans`.
  Link names a confirmed row by `documentSubject` ("Pay stub · Acme Corp, paid Oct 15,
  2026") and offers View.
- **Nothing to check**: a confirmed pay stub, a confirmed benefits summary, an offer letter and
  `/setup/confirm` with every stub confirmed are titled by their state ("Your pay stub is
  confirmed"), with the next step, never as a review (issue 209). A field opened to type starts
  without an error; what to fix shows once it is saved (issue 195).
- **The stub the plan uses** (rule 22i, issue 263): `planPayStub` (`hooks/profile.ts`) is the
  first of `GET /pay-stubs`, the API's order (spec 016 rule 7); the client never orders stubs.
  `/setup/confirm` with every stub confirmed names it (`payStubSubject`), shows its values in
  `ConfirmedPayStub` titled "The pay stub your plan uses" and links to Link to add a newer one.
  A confirmed document's page says the plan uses what was checked only for that stub; an older
  paycheck's (and a superseded copy's) names the plan's stub with a link to its page
  (`PayStubConfirmed`). Until the list answers it says only that the amounts were stored.
- **Benefits summary** (`BenefitsReview`, spec 013): `initBenefitsState` (`benefits-fields.ts`)
  lays the proposal's plans, match tiers and vesting out as reducer fields keyed
  `plans.1.deductible_cents`, `match_tiers.0.employer_pct`, `vesting_years`, each with a `group`
  ("Plan 2", which accessible names include), `required` (an HSA amount, a deadline and vesting
  may be empty) and choices (plan type, vesting years). There is no math gate. `benefitsValues`
  sends `{ plans, retirement }`, with `retirement: null` when the summary shows no match so the
  profile keeps its own. The screen then shows what was stored (`profile_updated` says the match
  and vesting changed) and links to Decisions. A benefits summary nothing could be read from is
  not typed in here: Confirm and Link point to the decision cards. Its lines are not linked to
  fields, so the source pane highlights nothing (`linked={false}`).
- **Not found**: any 404 `not_found` (an unknown id, another person's, or one that is not an id)
  is the one "Document not found" state with Back to documents, whatever the API's message.
- **Replaced**: a document with `replaced_by_id` (open in an old tab, or reached by Back) says it
  was replaced and links to the replacement (`confirmRoute(replaced_by_id)`) and back to the
  documents; the API refuses to confirm it (409 `document_replaced`, one of the state conflicts
  that re-read the document).

## Decisions screen

Spec 018. Decisions is four steps, one page per calculator, in the mockup's order: emergency
fund (`/setup/decisions/emergency-fund`), 401(k) (`/401k`), health plan (`/health-plan`), W-4
(`/w4`, last because it reads the saved 401(k) and health plan). Each `page.tsx` renders
`DecisionStepScreen` with its `calculator`: an eyebrow "Decision n of 4" with the "n of 4 saved"
badge (every saved calculator, with ", 2 need review" while any does; `SavedCountBadge` over
`decisionProgress` in `lib/decisions.ts`, the same reading of `GET /decisions` as the side nav's
done marks and the Plan's completeness badge, and the same words as `savedCountText`, with each
count a `Num` as the chip always drew it, issue 257), the step's question as the h1 (`STEP_TEXT` in
`lib/decision-steps.ts`, which also has the tab title, the nav label and the footer's name), the
lead (live calculators only), the one card in its `CardErrorBoundary` in a `max-w-3xl` column,
and a `StepFooter` from `stepFooter(calculator, live, { settled })` (`step-footer.ts`): "Back to
{name}" (the previous live step, or Spending) and "Next: {name}" (the next live step), the names
"emergency fund", "401(k)", "health plan" and "W-4", or "See your plan" after the last, primary
only once that step's decision is saved and needs no review (spec 018 rules 5b and 6, issue 270).
The lead is dropped while the salary question stands in for the card (`SALARY_STEPS`). Steps that are not live
are skipped, so the alpha walks Spending, 401(k), Plan. A calculator off in
`features.calculators` still has its page, showing the muted "After alpha" `PlaceholderCard`.
Cards share `DecisionCard`, `SaveButton`, `AmountField` and `saveErrorText`
(`decision-format.ts`).

- **`/setup/decisions`** has no page: the proxy answers it with a 307 to `firstDecisionRoute()`
  (the first live step), after the sign-in check.
- **Links** into Decisions use the builders in `lib/routes.ts`, never a fragment:
  `decisionStepRoute(id)` or `decisionKindRoute(kind)` for one calculator (Plan's "Still to
  decide" and calendar badges, check-in "Affects", the W-4 card's links to the 401(k) and health
  plan, Why's "Re-run the calculator", the Spending diagram's 401(k) link);
  `decisionRouteFor('health_plan')` for a benefits summary's way on (the health plan step when it
  is live, else the entry); `firstDecisionRoute()` for Decisions in general (Spending's next, the
  empty Why index and Plan, the nav's "Decisions"); `lastDecisionRoute()` for the Plan's Back.
- **Side nav**: "Decisions" holds a nested list of the four steps (labels from `STEP_TEXT`),
  indented behind a hairline, each a 44px link with an 18px `NavStep` (a dot, or a check once
  done). The current step has `aria-current="page"`; "Decisions" never does on a step. A step is
  done when its calculator is live and its saved decision needs no review (`setupProgress` over
  `settledDecisionCalculators`, `decisionProgress(list).settled`, keyed by the calculator id;
  spec 018 rule 8, issue 222);
  "Decisions" when every live one is. A step that is not live is muted with "After alpha" under
  its label (its name ends ", After alpha") and still links to its placeholder page. Decisions and
  its steps open the step as the footer does (`STEP_LINK`: at the top, focus on its title; spec 018
  rule 6a, issue 329). `navKeyForPath` returns the calculator id for a step's path.
- **Unsaved edits** (issue 259, `lib/unsaved-guard.ts`): each card tells the guard when it is
  dirty, meaning the person changed one of its inputs (the health plan's usage, a what-if,
  never counts) or typed into a plan-details or plan-options form; a changed 401(k) slider stays
  dirty while its form is open. It hands the guard its save (`mutateAsync`, null while a form is
  open or `useCalc` says the result is not current). While dirty, the
  step footer's Back and next, side nav items, and header home link (`guardLeaving` as `onClick`; a
  modified click, a new tab, passes) are held and the step's `UnsavedEditsDialog` (a native
  modal `<dialog>` like `DeleteAccountConfirm`; "Save your changes?") asks: Keep editing (first,
  so it has focus; Escape does the same), Discard (follows the link) or Save (the card's save,
  then the link; disabled with "Your numbers are not ready to save yet." until the result is
  current; a save that fails closes the dialog and the card's notice says why). Following a held
  link clicks it again past the guard, so the navigation is the link's own (land at top and
  all). The browser's ways out (close, reload, a typed address) get `beforeunload`, which only
  the browser can word. Every link inside a card that leaves the step takes the same `onClick`
  (issue 282, spec 018 rule 6b): the W-4's "Save your 401(k) decision" and "Choose your health
  plan", each card's "Why this decision", the "Confirm your pay stub" buttons, the "Add them on
  the 401(k) step" links and the pay schedule's links to Confirm and Link. Not guarded: a button
  that opens a form in place ("Change plan details", "Edit plans") and the W-4 result's source,
  which opens a new tab. A Playwright spec that edits a card and then follows a footer, nav or
  card link must choose in the dialog; `page.goto` after an edit gets the `beforeunload` prompt,
  which Playwright accepts when no `dialog` listener is set.

- **Needs review** (spec 007 rules 19a-19e, spec 018 rule 5c, issue 222): the API reports on each
  current decision why it needs review (`review`: what its step read, such as the pay schedule or
  the salary, changed since the save, worded once by the API). Every card shows `ReviewNotice`,
  "What changed", at its top: "Since you saved this on Oct 21, 2026:", the reasons of kind
  `changed` (`reviewChanges`) and that the numbers use what you have now. The client compares no
  context itself. Saving again from the inputs of now clears it.
- **The salary question** (spec 005 rule 24c, spec 018 rule 5d, issue 221): while
  `profile.salary_review` is set, the 401(k), health plan and W-4 cards show `SalaryQuestion` in
  place of their calculator and send no calculator request: the stub's gross and schedule, its
  yearly pay to the dollar and the saved salary (`salaryQuestionText`, every figure the API's; the
  stub's figure reads without cents, "$65,000"), with "Use $65,000" (primary) and "Keep
  $95,000.10". Each saves the profile with `salary_pay_stub_id` set
  to the stub, which answers it; focus then goes to the card's first control. The plan details form
  names the newest stub only when it saves a salary other than the saved one (`salaryStubId`),
  so saving another field never answers the question. The emergency fund reads no salary.
- **`Match401kCard`** always renders the same `DecisionCard` frame (a region named by its title)
  and swaps its body: skeleton, error, a link to Confirm when there is no confirmed pay stub,
  `PlanDetailsForm` when the profile has no salary, match tiers, birth year or pay schedule
  (`needsPlanDetails`; saved with `PUT /profile`, so each is asked for once; the mockup has no
  such form), or the calculator.
  The form fills each field the profile already has. A new user's yearly salary starts from the
  newest confirmed stub's `annual_salary_cents` (spec 005 rule 24a: gross times pay periods,
  worked out by the API, so the Acme stub gives 64,999.92), a real value they can save without
  retyping, described by where it came from while unchanged (`salaryFromStub`). A stub with no
  pay schedule has none, so the salary starts empty, as does the birth year; their placeholders
  are examples that say so (`examplePlaceholder`: "for example 65,000.00", "for example 1996"),
  from the same `SALARY_EXAMPLE` and `BIRTH_YEAR_EXAMPLE` as what to fix ("like 65,000.00").
  Never show a bare figure as a placeholder: a person reads it as a value already entered.
  Inputs come from the confirmed pay stub and profile. The contribution starts from the saved
  decision, else the newest stub's `retirement_contribution_pct` (spec 005 rule 24b, the rate
  payroll applies now), else 0 (spec 006 rule 14, issue 132: starting at 0 told someone whose stub
  shows a contribution that they left the whole match behind). The intro names that rate beside
  the stub's dollars. The calculator still takes `age`, which is
  `ageAtYearEnd(tax_year, birth_year)` (`lib/decisions.ts`), a difference of years.
- Every figure in the result (`K401ResultRows`, `K401Notices`, `matchHeadline`) is a field of the
  calculator's result. The card sends the stub's `retirement_contribution_pct` as
  `pay_stub_contribution_pct` (null when the stub has none), and the two per-paycheck rows read
  against that stub ("Each paycheck against your Oct 15 pay stub, before tax": "$108.33 more",
  "$54.17 less" or "No change", `paycheckChangeText` over the API's signed
  `per_paycheck_change_from_stub_cents`; spec 006 rule 8a, issue 270) when the card passes
  `payStubDate` and the result has them; otherwise (the Why screen's stored result, a stub with no
  rate) they read the cost of reaching the full match from this rate. The save badge ignores that
  input (`K401_CONTEXT_INPUTS`): it is payroll today, so a newer stub alone never marks the saved
  401(k) changed. `matchHeadline(result, { chosen, payStub })` speaks in the present ("You
  leave $950 of match behind") only when the result's rate is the stub's, compared as the API's
  two-place strings; any other rate is a choice ("At 5% you would capture the full $3,800
  match"). The rate is `calc.inputs.contribution_pct`, the result's own, so the previous result
  shown while the next loads keeps naming its own rate. Percent inputs are sent as the API stores them, two-place strings
  (`percentInput`), so a saved decision compares equal to the inputs on screen.
- Each card's result headline is announced once per settled result (spec 018 rule 18, issue 398):
  the visible headline is not a live region, and `ResultStatus` beside the result tile speaks it
  once `calc.isCurrent` has held for one `CALC_DEBOUNCE_MS`.
- Save is enabled only when `useCalc` says the result is current. A 422 `result_mismatch`
  refetches the result and asks to save again; a 409 reloads the decisions and says another save
  came first.
- **`EmergencyFundCard`** (spec 011): essentials start from the spending summary's essentials,
  savings from the one account with the `emergency_fund` role (no route sums balances), else
  typed; target months on a 3 to 12 range; a typed monthly transfer, from the saved decision
  once there is one, else empty with the placeholder "for example 300.00"
  (`CONTRIBUTION_EXAMPLE`, also the example in what to fix). The result (target,
  shortfall, funded bar, months to target or "not within 10 years", per paycheck) is the
  calculator's. After a save, `EmergencyGoal` shows the goal with Pause or Resume, Mark reached
  and Change contribution (`useUpdateGoal`). A new contribution makes the API project the goal's
  date again (spec 011 rule 17a, issue 165), and the card's monthly transfer then starts from the
  goal's amount (`goalContributionOf`), its hint naming the saved decision's, so the result is the
  goal's projection and the badge offers the next version (rule 17b). `goalPace` words when the
  goal gets there. There is no "Why" link: spec 011 has no explanation.
- **`HealthPlanCard`** (spec 012): compares the newest confirmed summary's plans (up to
  `MAX_PLANS`, the API's limit), the saved decision's, or plans typed in `PlanOptionsForm`. Usage
  low, medium or high is a what-if (spec 012 rule 18): it is left out of the save comparison
  (`HEALTH_WHAT_IF_INPUTS`), and the badge compares the decided inputs whether or not the plan
  table is open (rule 18a). The comparison table marks the cheapest at that usage and the chosen
  plan, with break-even notes, the HSA tax effect and the HDHP notice from the result; "What these
  terms mean", a native `<details>` above it, and the typed table's field hints explain each term
  from `HEALTH_TERMS` (rule 19). A net cost (the
  usage rows, the worst case, the headline) can be negative when the employer's HSA money and the
  tax saved outweigh premiums and care; it reads as coming out ahead, never with a minus sign
  (spec 012 rule 17): `costText` ("$260 ahead") over `formatNetCost`/`netCost` in `lib/money.ts`,
  which only word the API's sign, and `headline` says "Saver HDHP costs the least at low use and
  leaves you $260 ahead a year". No color: the word carries it. The Plan page's `net_cost`
  figures read the same way (`figureText`). The sample's third plan, Saver HDHP, comes out ahead
  at low use. Saving needs a
  chosen plan (a 422 `plan_not_selected` says so); a new table (Use your benefits summary, an
  edited one) keeps the choice when it still has the chosen plan with every term the same, in
  whatever place (`choiceAmong`, issue 168), and drops it otherwise; an enrollment deadline adds a calendar event,
  shown under the card. Compare these plans checks the typed plans with the API first
  (`useCalcCheck` over `inputsFor`, the same builder as the decided inputs; spec 012 rule 18b,
  issue 228): the button is busy until it answers, and a 422 keeps the table open with each
  `details.errors` entry beside its plan's field in the API's words (which name the plan) and the
  comparison, the choice and the badge unchanged. Only a 200 closes it. The MSW handler refuses
  as the API does (plan fields first, then the year's employer HSA limit), so a test of a new
  typed table needs its case in `make-health-plans-results.py`.
- **Field messages** (spec 018 rule 5e, issue 238): every amount goes through `readAmount`
  (`decision-format.ts`, options `example`, `max` and `positive`) with the field's limit from
  `lib/entry-limits.ts`, and says the actual problem: not an amount ("Enter an amount, like
  1,823.25."), more than two decimals, or outside the range it states ("Enter an amount from $0
  to $100,000.00."). The plan details' birth year is 1900 to the person's year less 14
  (`latestBirthYear` over the year of `profile.today`, the API's `PUT /profile` rule; spec 019).
- **Pay schedule** (spec 005 rule 25a, issue 198): every card reads
  `profile.pay_schedule.periods_per_year`, the schedule the API resolves (the newest stub's when it
  prints one, else the profile's), never the profile's `pay_frequency` or the stub's on their own.
  `PaySchedule.tsx` shows it: `StubSchedule` in the plan details form (read-only, with "add a newer
  pay stub"), `PayScheduleSelect` where nothing states one, and `PayScheduleForm`, which the
  emergency fund shows instead of its form until there is one. The plan details form never copies
  the stub's schedule into the profile (`readPlanDetails(..., { askSchedule })`).
- **`W4Card`** (spec 014): salary and pay schedule from the profile, the age from the birth year (null without one: no catch-up), and, read-only under "From your
  decisions", the saved 401(k) decision's `contribution_pct` and the saved health plan's chosen
  plan's premium per paycheck (`fromDecisions` in `w4-format.ts`). Either one not saved is sent
  as zero, the card says so, and links to that step. The person sets the filing status (from
  the profile until changed); the other entries (Step 2(c), the other jobs' wages and
  withholding, Steps 3 and 4(a)-(c) and the deductions they expect to claim, empty meaning the
  Step 4(b) entry) wait behind "Anything else on your W-4?" (spec 014 rule 20): No or Yes, open
  while `hasMoreEntries` says one holds a value, and No sets them back to none. The result
  is the calculator's: a balance due takes the `off` tone, a refund stays neutral (never
  `confirmed`). Each headline words the API's standing (`projected_standing`,
  `current_standing`, `suggested_standing`; spec 014 rule 10b, issue 270): "About even at tax
  time" inside payroll's rounding band, else the refund or amount due with its cents; the row
  under it keeps the figure, and the client compares nothing with the band. The result panel
  opens with "If you change nothing" (spec 014 rule 10a): the
  refund or balance due at the newest stub's withholding, `current_refund_cents`, with the
  stub's per-paycheck figure and `current_annual_withholding_cents`, and says it assumes every
  paycheck this year is the same; then "If you give your employer this W-4", the projection,
  and the method in words (`methodText`) with IRS Publication 15-T as a source link. The card
  always sends the stub's `federal_withholding_cents` as `current_withholding_per_paycheck_cents`:
  the newest stub is on the user's schedule, which is its own. The save badge ignores that input
  (`decisionSaveState(..., { ignore: W4_CONTEXT_INPUTS })`, spec 014 rule 17a): it is payroll
  today, so a newer stub alone never marks the saved W-4 changed, and a decision saved before it
  existed stays saved. "Apply suggestion" copies `suggested_extra_withholding_cents` and
  `suggested_deductions_cents` into Steps 4(c) and 4(b) (`appliedEntries`); when Step 4(b) grows
  and no expected deductions are set, the old Step 4(b) entry becomes them (spec 014 rule 13).
  Always send every input, `k401_contribution_pct` as `"0.00"` when there is no 401(k)
  decision: the API stores its unset default as `"0"`, which would never compare equal. A save
  adds the `w4_submit` reminder, shown under the card; "Why this decision" opens `/why/[id]`.

## Why screen

`/why/[decisionId]` (`WhyScreen`) reads the decision and its explanation; `/why`
(`WhyIndexScreen`) lists current decisions with their versions.

- **Never explained** (spec 011 rule 18, issue 162): `isExplained(calculator)`
  (`lib/explanations.ts`, mirroring the API's `BENEFITS_QUERIES`) is false for an emergency
  fund. Its Why page offers no explanation: a "No written explanation" card says why (no tax rule
  applies) and `CalculatorResultCard` ("Your saved numbers") shows the saved result
  (`FundResultRows`) with "Change this decision". The index's lead does not claim every
  decision has an explanation, and the emergency fund's row says "No written explanation". The Plan page's `explanationView` uses the same helper.
  Sample: `/dev/screens/why/emergency-fund`.

- **One note** (spec 008 rule 19b, issue 204): the state of the explanation is one compact
  notice under the title, a region named "About this explanation" (`ExplanationViews.tsx`), in
  plain words with no internals (no prompt version, no retries, no "calculator"): `CheckedNote`,
  `StaleNote` or `NotWrittenNote`, each with at most one action.
- **Verified**: the checked note, "What this means", "Your numbers", what would change the
  answer, sources (IRS citations as outbound links in a new tab, the quoted passage behind "What
  it says") and next steps from the calendar.
- **Fallback**: the not-written note with "Try again" (`useExplain` with `force: true`), then
  the saved numbers (`CalculatorResultCard`) and the sources.
- **None yet** (404): offers "Write the explanation". A 503 `llm_unavailable` is a calm blue
  notice, with the calculator result still shown. An unknown decision is "Decision not found"
  with a link back to `/why`. Any other failed decision read (a 500, no answer) is "Could not
  load this decision" with the API's sentence, Try again (`refetch`) and the same link, never a
  skeleton title left on screen (issue 327).
- **Being written** (spec 008 rule 20a, issue 266): saving a decision queues its explanation on
  the API, and `DecisionOut.explain_job_id` names that job. The page follows it with
  `useJob(decision.explain_job_id)`: while it is queued or running, the "No explanation yet"
  card shows the "Writing the explanation..." status and its button is busy (`loading`), so
  nobody starts a second run; when it ends, `JOB_INVALIDATES['explain.write']` reads the
  explanation and the plan again and the checked note appears. A dead job leaves the button as
  it was. The MSW save scripts the job (`explainJobStates`) and writes the row when it is polled
  to its end.
- **The way back**: "All saved decisions" (`/why`) sits beside the title in every state, as a
  check-in page's "All check-ins" does.
- **Out of date** (`explanation.stale`, spec 008 rules 19a and 19b, issue 161): the API compares
  what the row was written from with what the decision would be explained from now. A stale
  verified row keeps its text and its note becomes `StaleNote`, a calm blue "Written <date>.
  Some of what it was written from has changed since..." with "Write it again", which posts
  without `force`: the API runs again only when its stored row is stale, so a second tab gets the
  row the first wrote. A stale fallback adds a sentence to `NotWrittenNote`. Confirming a stub or summary invalidates every explanation read
  (`invalidateAfterConfirm`). Sample: `/dev/screens/why/stale`.
- **Replaced** (`is_current` false, spec 008 rule 19c, issue 227): the eyebrow adds a "Replaced"
  badge and the one note is `ReplacedNote`, a blue region named "About this decision" with "See
  the current decision" (the calculator's `current` in `useDecisions`; `/why` until it loads).
  It replaces the checked, stale or not-written note, and the page offers nothing that acts on
  the current decision: no "Change this decision", no "What happens next", no write, Write it
  again or Try again. What the explanation said, the saved numbers and the sources stay; with no
  explanation a card says none was written before it was replaced. Sample:
  `/dev/screens/why/replaced`.
- **Index states**: each explained row reads its explanation (`useExplanation`) and shows
  `explanationState` (`lib/explanations.ts`) as a badge in words: "Explanation up to date",
  "Explanation out of date", "Explanation could not be written" or "Explanation not written yet".
  An out-of-date row also offers "Update the <calculator> explanation" ("Update the 401(k) match
  explanation"; spec 008 rule 19b, issue 266): `useExplain` without `force`, as the page's "Write
  it again", busy while the run lasts; the answer lands where `useExplanation` reads, so the badge
  flips to up to date; an error is the API's sentence in an alert under the row. Issue 283: a row
  whose decision names an `explain_job_id` still queued or running (`useJob`, as the Why page)
  shows a busy "Writing the explanation" status instead, with no button, and reads its
  explanation again when the job ends.
- **"Your numbers" labels** go through `sentenceCase` (rule 19d, issue 243): only a lowercase
  first letter changes, so "401(k) ..." and "W-4 ..." stay as written.
- `e2e/why.spec.ts` (project `authenticated-why`, after plan and check-in) saves two 401(k)
  rates over each other, waits for the first one's explanation (the worker writes what the save
  queued; the button is clicked only when it is enabled), and checks the replaced page, its
  link to the current one and the index's states against the real API. `decisions.spec.ts`,
  `alpha.spec.ts` and `capture-demo.spec.ts` wait the same way.

## Check-in screen

`/check-in/[checkInId]` (`CheckInScreen`, from `CheckIn.dc.html`); `/check-in`
(`CheckInIndexScreen`) lists every check-in with its counts. The side nav's "Monthly check-in"
opens the newest open check-in, else the list (`checkInNavHref`; `/check-in` until the list loads).

- **What changed** (`FindingsCard`, `FindingRow`): findings in the API's order. Each has a
  severity tile (`severityTone`: alert `off`, warning `warning`, info `blue`; neutral once
  handled), its kind, and its text from one small component per payload kind (`FindingText.tsx`),
  which prints payload fields only, formatted, signs included. One paycheck change is one
  finding (spec 015 rules 5-6, issue 202): `PayChangeText` puts gross pay and every deduction
  line that moved in one table, in the API's order. The badge beside the kind links to that
  calculator's step or the Spending map ("Review your W-4", "See your spending"). "Mark as done"
  and Dismiss are default (not primary) buttons, so a page of findings has no primary button
  each; they become Undo, focus moves to the button that replaces the one pressed (and back on
  a rollback), and a polite status line says what changed. The badge
  reads `handled_count` and `finding_count`; a completed check-in shows a confirmed notice.
- **Cash flow against your plan** (`PlanLinesCard`): `cash_flow.plan` lines as a table. Each
  line's `status` (spec 015 rule 19a: `on_plan | ahead | behind | over | under`, null without a
  plan) is the API's, and already says what the line's side of the plan means for it (issue 269:
  the client used to decide by line, and labeled saving more than planned "Over plan").
  `planStatusTone` maps it: `on_plan` and `ahead` are `confirmed`; `behind`, `over` and `under`
  are a `warning`; null is neutral. That tone colors the planned line's `Bar` and a `Badge`
  beside the actual saying the status in words (`planStatusText`: On plan, Ahead of plan, Behind
  plan, Over plan, Under plan). Only savings, the 401(k) and health premiums have a plan; the
  spending buckets read "No target" (the emergency fund's essentials input is not one). The bar
  width is geometry (`planBarValue`: actual over plan), never shown or compared. In a card under
  28rem (a container query) the difference moves under the plan and the badge wraps under the
  actual.
- **Net worth** (`NetWorthCard`) sits beside it, where the mockup puts it, and on the list of
  check-ins, so it does not wait for the first check-in: the figure, what you have and what you
  owe (the assets and liabilities), the
  change since the first month, `NetWorthChart`, a "Monthly figures" table, each account (its
  role, else its kind from `ACCOUNT_KIND_LABELS` in `lib/accounts.ts`, which the CSV import's
  account types share; a liability, `side` from the API, adds "owed"), and
  `HoldingsTable` (a basis the API sends as null reads "Not reported", for totals too).
- **The chart** is Recharts (the one chart library; pinned): three 2 px lines on one money axis
  with an HTML legend, a crosshair tooltip that lists every series, no animation, and the width
  from `useContainerWidth`. Marks draw in `currentColor` under `toneMark[hue]` (`lib/design/tone.ts`,
  hues only); gridlines take `stroke-line`, dots a `stroke-surface` ring. `netWorthChartData`
  maps the API series to rows without deriving anything. Colors (blue net worth, teal assets,
  coral liabilities) pass the dataviz palette validator; teal is under 3:1 on white, which the
  legend and the table cover.
- **Overdue and Coming up** (`DeadlinesCard`): one read of `GET /calendar?to=` the end of next
  month (`checkInWindow`, no start), split by the API's `overdue` (issue 233) into two cards: an
  "Overdue" card ("Was due {date}", with a line asking to mark the finding done) only when there
  is one, then "Coming up" with the dates still ahead ("Due {date}"; "Nothing else is due by" when
  only overdue dates remain). Overdue dates were headed "Coming up" before issue 260 (spec 015
  rule 27). Only a check-in that is not `past` shows them.
- **A past check-in is a record** (spec 015 rule 9b, issue 233). When `past` is true the lead says
  it is the month's record as of `as_of`, not checked again; `FindingText` takes `past` and words
  every finding in the past (and drops that day's advice: "Ask payroll to update it."); the
  cash-flow note says the targets are the choices saved now and the month counts in full instead
  of "This month counts up to today"; there is no Coming up card. No finding prints a count of
  days, this month's included: `days_until` counts from the run's day. An `overdue_deadline`
  says "It was due {date}, and is not marked done. Mark it done once you have done it." while
  open (on a record, "and was not marked done."); once handled it says what the person did ("You
  marked it done." or "You dismissed it.") from `user_action`, read now, on a record too (spec
  015 rule 26, issue 260: a done finding still said to mark it done). A
  recurring finding with `charge_gone` adds
  "Spending no longer counts this as a recurring charge." The deposits line is `income`, "Income
  deposited" as on Spending (issue 235), and a line with `needs_pay_stub` reads "No pay stub yet"
  where a line without a plan reads "No target".
- **Check in now** (`CheckInNow.tsx`, spec 015 rule 23): `CheckInNowButton` in the title row (the
  mockup's "Run again now") and `CheckInNowStatus` under it, over one `useCheckInNow()`. The list
  always offers it; a check-in offers it only when it is this month's and open
  (`offersCheckInNow` with `useToday()`), because `POST /check-ins` runs the person's month
  and leaves a completed check-in as it is. While the job runs, `JobProgress` ("Checking in"; a
  dead job says "Nothing was changed." with Try again); a refused start says "Could not check in
  now." and `apiErrorMessage` (the 429 sentence). A polite status line, always rendered, says the
  outcome from the job's counts (`checkInNowMessage`, spec 015 rule 23.6, issue 194: never "up
  to date" while findings were added): on the list "This month's check-in is ready with 7
  findings." or "Checked this month again. 2 new findings." with Open it, on the check-in
  "Checked again just now. No new findings." (or what was added and what no longer applies),
  and for a completed month "already complete, so nothing changed."

## Plan screen

`/plan` (`PlanScreen`, from `Plan.dc.html`) is one read of `GET /plan` (spec 016). The side
nav's "Plan and calendar" gets its done mark when the plan's `completeness.missing` and
`completeness.needs_review` are both empty (`setupProgress`, `planMissingCount`,
`planNeedsReviewCount`).

- **Completeness**: an "n of 4 decisions saved" badge (`completenessText`, counting the API's
  lists, with ", 3 need review" or ", 1 needs review" while any does; `completenessTone`:
  `confirmed` when nothing is missing or needs review, `warning` while any needs review; both
  word it through `savedCountText` and `savedCountTone` in `lib/decisions.ts`, as the decision
  steps' chip does) and
  "Still to decide" linking each missing calculator to its step (`decisionKindRoute`).
- **Needs review** (spec 016 rule 3a): a decision with `review` reasons shows a "Needs review"
  badge, the reasons in the API's words and "Review your health plan" (its step) in place of its
  figures, which were worked out for a paycheck that may no longer be the person's.
- **Decisions** (`DecisionSummary`): one `DecisionCard` per saved decision in the API's order,
  with "Saved {date}" from `saved_on` (the person's day of the save, the date the PDF prints;
  never `created_at` in the browser's zone), the API's `figures` by their labels (`figureText` formats by
  `kind`: money, a net cost (negative reads "$260.00 ahead"), a refund ("$0.08 refund",
  "$3,918.70 due", or "About even" with no cents where the figure's `standing` is `about_even`:
  the API's spec 014 rule 10b standing, copied from the saved result, worded by
  `decisions/w4-format.ts:refundText`, issue 284), a percentage as stored, a count,
  text; a null `months_to_target` reads "Not within 10 years"; a value of the wrong type throws rather than guessing), and the explanation:
  a `confirmed` "Read the explanation" badge linking to Why, "Written before some of your
  information changed. Update the explanation" for a stale verified one (`explanationView` gives
  `stale`), "We could not write this explanation. Try again on its page" for a fallback, or "No
  explanation yet. Write the explanation" (spec 008 rule 19b). An emergency fund is never explained (spec 011), so
  it shows none (`explanationView`).
- **Your paycheck** (`PaycheckCard`): the newest confirmed stub's gross and take-home tiles and
  its deductions (`PAYCHECK_TILES`, `PAYCHECK_LINES` in `plan-format.ts`), or a link to Confirm.
  **Goals** (`GoalsCard`): status badge, contribution, target and date, progress bar. **Next 90 days** (`PlanCalendarCard`): `calendar` through
  `calendar_through`, each event in its decision's hue (`eventHue`) with a badge to its step;
  an event the API marks `overdue` (an open date that passed, spec 015 rule 24, issue 233)
  reads "Was due" with an `off` Overdue badge.
- **The PDF says the same** (spec 016 rule 11a, issue 239): its calculator names are
  `CALCULATOR_LABELS` and its paycheck labels are the card's. `plan-pdf-words.test.ts` reads the
  API's rendered page (`api/tests/fixtures/export/plan.html`) and fails when either side renames
  one, so rename in `api/export/` too and regenerate that fixture.
- **Export** (`ExportCard`): Download PDF starts `useExportPlan`, shows `JobProgress` while the
  job runs, downloads once it succeeds (once per job), then says "Downloaded {name}." with
  Download again. A dead job offers Try again (a new export); a failed download offers Try
  again (a 404, an export past 7 days, makes a new export). Add to calendar downloads the .ics at
  once. One polite status line, always rendered, says what was saved.
- Nothing saved yet: a card linking to Decisions, and no export.

## Cash flow diagram

`components/sankey` draws `GET /cashflow` as the mockup does: absolutely positioned HTML buttons
for the amounts over one SVG of cubic bands. Not d3-sankey and not a chart library.

- **Layout** (`layoutCashFlow(flow, containerWidth)`) is pure geometry over `GET /cashflow`'s
  `diagram` (spec 010 rules 5b and 5c, issue 236): the API sends every node (column, kind, key,
  cents) and every band (source, target, cents), balanced, so the bands into and out of a node
  add up to its amount. Four columns (gross pay; withholding lines, take-home and the other money
  that came in: other deposits, refunds, taken out of savings, spent beyond income; buckets, not
  deposited and left over; categories), every column stacked from the top (issue 201). A node is
  as tall as its own amount (at least `MIN_NODE_H`, tall enough for its words), never as the
  bands through it; each band is its cents (at least `MIN_BAND_PX`), stacked along each node in
  the API's link order. One scale puts the largest node at 240 px; there is none only when every
  node is $0, and it is never written out (issue 268). A bucket with refunds is drawn
  before them (`refundsCents`; its popover says what the summary counts after them). Hidden: a $0
  withholding line other than the 401(k) ("401(k), not elected"), and a $0 Other bucket. Nothing
  is added or re-signed here. The legend is `legendFor(layout)`: one item per color, naming only
  the groups drawn with an amount (joined by `joinList`, every part after the first lower case),
  so a period with no stub lists no pay stub group. Colors are
  `FlowColor` token names. `test/fixtures/cashflow-results.json` holds diagrams made by the API's
  own calculator (`make-cashflow-results.py`, run like the 401(k) one), and
  `cashflow-results.test.ts` checks the hand-written fixtures match.
  `hostW = max(880, containerWidth)`; narrower containers scroll sideways. Under 640 px the
  Spending card draws `FlowStack` (stacked bars and lists) instead.
- **Popover** state is `flowPopoverReducer` (`popover.ts`) through `useFlowPopover`: hover opens
  after leaving another node only past an 80 ms grace, focus opens, pointer-down pins, outside
  click and Escape close and return focus to the node. The popover is `role="group"`, named by
  its title, and the open node points at it with `aria-controls`.
- **Keyboard** (`nextFocus` in `keyboard.ts`): one tab stop (roving tabindex); Up and Down move
  within a column, Home and End to its ends, Right and Left follow a band (or the nearest node in
  the next column).
- `useContainerWidth` measures with a ResizeObserver and renders at 928 px on the server.
- The popover enters with `animate-pop-in` (a fade under reduced motion). Playwright waits for
  that animation before axe runs: mid-fade text is translucent and fails contrast.

## Adding a screen

1. Write the spec's tests first: `src/components/screens/<screen>/<Screen>Screen.test.tsx`, with
   MSW handlers in `src/test/msw/handlers.ts` for every route it reads (see "Screen tests").
2. Build `<Screen>Screen.tsx` as a `'use client'` component from `ui` and `chrome` parts only.
   Read data with the hooks in `@/lib/api/hooks` (or `$api.useQuery(...)` for a one-off read);
   render numbers with `<Money>`/`<Num>` exactly as the API returns them.
3. Keep `page.tsx` a thin server component that renders the screen and exports `metadata`.
4. Link id-bound screens with the builders in `lib/routes.ts` (`confirmRoute(id)`, `whyRoute(id)`,
   `checkInRoute(id)`): Next's typed `Route` accepts dynamic segments only as literals. Link a
   decision through its builders too (`decisionStepRoute`, `firstDecisionRoute`; see "Decisions
   screen"), never `/setup/decisions`, which only redirects.
5. Cache Components is on: anything reading cookies, headers, the URL (`usePathname`) or other
   request data must sit inside `<Suspense>`, or the build fails with a blocking-route error.
   Never put an interactive form in a Suspense fallback: it is replaced when the real content
   streams in and drops what the person typed (why `/sign-in` renders in one piece).
6. Render `<HydrationMarker />` as the page's last child (a unit test checks every `page.tsx`).
   The App Router hydrates each segment in its own commit, so a marker in a layout fires while
   the page is still inert, and Playwright then races hydration.
7. Add the screen to the Playwright visual spec: render it on the sample data under
   `/dev/screens/<screen>` (`SampleScreen` seeds a QueryClient that never fetches) and add it to
   `SCREENS` in `e2e/smoke.spec.ts` with `sample: true` (frozen clock, Plaid's script stubbed). It
   then gets axe, a baseline at both widths and the Tab walk. Add a sample for each state that
   renders differently: a read that failed is `seed.failed(key, error, data?)` (the error the
   hook's queryFn throws: the API's body from `$api.useQuery`, an `ApiError` from `unwrap`, a
   `NoApiAnswer` for no answer; `data` keeps what loaded before, as a failed refresh does), one
   still waiting is `seed.waiting(key)`. A state the page reaches only after an action (the whole
   transactions list, the cold-start notice) gets a `ready` step on its row, run after hydration
   and before every check. An end-to-end spec against the real API goes in an `authenticated-*`
   project (below).
8. Wrap each card in a `CardErrorBoundary` with its title.

## Auth

Supabase Auth with `@supabase/ssr` cookies. Without `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (the `sb_publishable_...` key, never the secret key) auth is
off: the guard lets every screen render and the API client sends no token (unit tests, CI e2e,
previews without secrets).

- **Sign-in** (`/sign-in`, `AuthForm`): password (`signInWithPassword`), account creation
  (`?mode=sign-up`, `signUp`), magic link (`signInWithOtp`). The form's heading and the tab's
  title both read `SIGN_IN_TITLE[mode]` (`sign-in-title.ts`; the page's `generateMetadata`
  reads the mode from the query, issue 271). Email links return through
  `/auth/callback?next=`, which exchanges the PKCE code (so the link must be opened in the browser
  that asked for it) and falls back to `/sign-in?error=link`. Success is `hardNavigate(next ?? '/')`,
  a full navigation, so server components re-render with the new cookies and no client cache
  survives from another session. Supabase errors become sentences in `lib/auth/errors.ts`; a
  request Auth never answers (`withAuthTimeout`, issue 288) ends in the network sentence with the
  buttons free again, never a button busy forever.
- **`next` paths** are untrusted: always pass them through `safeNextPath` (relative, same site, not
  an auth page) and build sign-in links with `signInRoute({ mode, next, error })`.
- **Guard**: the proxy redirects a signed-out request for a signed-in screen (`requiresSignIn` in
  `lib/auth/protected.ts`, every page in `(app)`; a test fails when a new one is not covered) to
  `/sign-in?next=<path>` before anything renders. `(app)/auth-gate.tsx` is the backstop: it
  verifies the user with `getUser()` (deduped per render by React `cache`) and redirects; the path
  comes from the `x-first-paycheck-path` header the proxy sets, because layouts cannot read the
  URL. Redirect in the proxy, not while rendering: `next dev` validates each route's instant UI
  and logs an error when a redirect stops the segment from rendering. `/` sends a signed-out
  visitor to `/sign-in` (a real 307: `page.tsx` reads the session at the top level with
  `instant = false`) and shows a signed-in person the home screen (below).
- **Auth that does not answer the server** (issue 288): `getCurrentUser()` waits `AUTH_TIMEOUT_MS`
  for `getUser()`. When it runs out nothing says the session was revoked, and the proxy has already
  verified the request's JWT, so the screen renders for the user that JWT names instead of bouncing
  to sign-in, and the request logs one `console.warn`. The proxy forwards that user in the
  `x-first-paycheck-user` header (`lib/auth/verified-user.ts`: `verifiedUser` from the claims,
  `encodeVerifiedUser` as ASCII JSON, `parseVerifiedUser`), set or removed on every request it
  handles so the browser cannot plant one; it is read only after a timeout, never while `getUser()`
  answers. The API verifies the token on every call, so no data shows on the proxy's word alone.
  `/auth/callback` gives `exchangeCodeForSession` the same wait and treats a timeout as a failed
  exchange (`/sign-in?error=link`): the code is single-use, so a new link is the way on.
- **Proxy**: `src/proxy.ts` refreshes the session with `getClaims()` on every request except build
  assets, image optimization, the favicon and paths with a file extension.
- **Server client**: `getSupabaseServerClient()` awaits `connection()` first. supabase-js checks
  the session's expiry with `Date.now()`, which Cache Components rejects during a prerender, and
  dev's instant validation prerenders with the request's cookies, so `cookies()` alone is not
  enough.
- **API calls**: `lib/api/client.ts` attaches `Authorization: Bearer <access_token>`; a 401 triggers
  one shared `refreshSession()` and a retry, and a second 401 signs out locally and goes to
  `/sign-in?next=<current path>`.
- **Session reads** (issue 225): every request waits on supabase-js's `getSession()`, which waits
  on any token refresh in flight, and that refresh has no timeout of its own. The middleware gives
  each read and refresh `SESSION_READ_TIMEOUT_MS` (`AUTH_TIMEOUT_MS` from `lib/auth/timeout.ts`,
  10 s, the bound on every call to Auth; `withTimeout` from `lib/timeout.ts`);
  one that runs out sends nothing and throws `SessionUnavailable` (an `ApiError`, status 0), so a
  card shows its error instead of a skeleton forever, and `query-client.ts` does not retry it.
  `sessionStatus` (`lib/api/session-status.ts`) records whether the last read answered, and
  `SessionProblemNotice` (in the `(app)` layout) then says why nothing loads, with Reload the page
  and Sign in again (the sign-out form, so the stuck session goes too); the next read that answers
  hides it.
- **Sign-out** (issue 224): the menu's Sign out drops every cached read (`queryClient.clear()`)
  and submits a form to `POST /auth/sign-out` (`app/auth/sign-out/route.ts`), a full navigation.
  The route asks Supabase to end this session (`scope: 'local'`: other devices stay signed in),
  waiting at most `SIGN_OUT_TIMEOUT_MS`, then expires every Supabase cookie the request carries
  (`isAuthCookie`) whatever Supabase answered, and answers 303 to `/sign-in` with `no-store`. So a
  503 from Supabase (seen in production), a thrown fetch or no answer still signs the browser out.
  The proxy skips this path, so no refreshed cookie races the expiry. POST only.
- **Back after sign-out** (issue 224): Chrome may keep a `no-store` page in its back/forward cache
  and show it again on Back, even after the sign-out changed the (non-HttpOnly) session cookies; that
  showed a signed-out browser the signed-in header, nav and data. `RestoredPageGuard` (rendered by
  `HeaderAccount`, so on every page that shows an account) hides a page as the browser keeps it
  (`pagehide` with `persisted`; `html[data-restoring] body` in `globals.css`) and reloads one it
  brings back (`pageshow` with `persisted`), so the server decides again. Every page response is
  already `Cache-Control: private, no-cache, no-store` (Next sets it for these dynamic pages;
  `sign-out.spec.ts` checks it).
- **A deleted account** (spec 017 rule 9): its access token stays valid until it expires, and a
  write under it is a 401 `account_deleted`. The fetch middleware and the uploads skip the refresh
  for it (there is no session left to refresh), clear the local session and go to
  `/sign-in?deleted=1` (`sessionTokens.accountDeleted()`, `signInRoute({ deleted: true })`, which
  drops `next`: nothing is left to return to). The sign-in screen then shows a calm notice,
  "Your account and its data were deleted." (`parseSignInParams().deleted`).
- **Supabase project settings**: add `http://localhost:3000/auth/callback` and each deployed
  `https://<host>/auth/callback` to Auth > URL Configuration > Redirect URLs, or email links fall
  back to the Site URL.

### End-to-end auth tests

`e2e/auth.setup.ts` signs in through the form and saves the session to `e2e/.auth/user.json`
(git-ignored) for the `authenticated` project, which runs `e2e/auth.spec.ts`, `e2e/not-found.spec.ts`
(a malformed id on the Why, check-in and Confirm screens reads as not found, and the app's
not-found page, issue 237; the id checks need `E2E_API_URL`), `e2e/sign-out.spec.ts` (issue 224)
and `e2e/session.spec.ts` (issue 225). The last two run only against the local stack's Auth
stand-in, which can fail on purpose for one user (`e2e/support/auth-faults.ts`: `setAuthFaults`
through `E2E_AUTH_FAULTS_URL`, for the session user `E2E_SESSION_USER_*`): a sign-out answered
with 503, a token refresh that never answers. `sign-out.spec.ts` turns Chromium's back/forward
cache back on (Playwright turns it off) with Chrome's settings for keeping `no-store` pages; only a
production server exercises the restore (`next dev`'s live-reload socket keeps pages out of that
cache), and the test records which it got as an annotation. Set these in `web/.env.local` or the
environment:

| Variable                                                           | Needed for                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the signed-out tests (redirect with `next`, wrong-password notice)                                                                                                                                                                                                                                                                                                                                                                                                             |
| `E2E_USER_EMAIL`, `E2E_USER_PASSWORD`                              | the signed-in tests (sign in, return to `next`, sign out, saved session)                                                                                                                                                                                                                                                                                                                                                                                                       |
| `NEXT_PUBLIC_E2E_USER_EMAIL`                                       | optional; defaults to `E2E_USER_EMAIL` in e2e runs; shows the "Sample data" chip                                                                                                                                                                                                                                                                                                                                                                                               |
| `E2E_API_URL`                                                      | `link.spec.ts`, `confirm.spec.ts`, `spending.spec.ts`, `decisions.spec.ts`, `plan.spec.ts`, `import.spec.ts` and `check-in.spec.ts`: a running non-production API with Plaid sandbox credentials and a worker; the web server's `NEXT_PUBLIC_API_URL` points at it                                                                                                                                                                                                             |
| `E2E_PLAID_USERNAME`                                               | optional; the Plaid sandbox user `linkSandboxBank` links (the API's `sandbox_username`, spec 002 rule 27), for example `user_transactions_dynamic`. Unset links `user_good`, whose account names (Plaid Checking, Plaid Saving) the later specs assert, so with another user run only the link step (`--project=authenticated-link -g "links the sandbox bank"`). The helper adds the field to the e2e-only button's request with `page.route`; the button itself is unchanged |

Missing variables skip those tests with a message saying which to set. The e2e user must be a
confirmed user: the hosted project requires email confirmation, so create it in the Supabase
dashboard (Authentication > Users > Add user, "Auto Confirm User") with synthetic data only.
Tests that sign out sign in through the form first, so they never end the saved session the other
tests share.

`link.spec.ts` (project `authenticated-link`) unlinks everything, links Plaid's sandbox bank with
the e2e-only button, follows the sync and sets roles (each select named for its account, offering
only its kind's roles, and cleared to "No role", issues 241 and 242); `spending.spec.ts` (project
`authenticated-spending`, which depends on it) reads those transactions (on the newest month
in the picker that has some, `support/spending.ts`: `user_good`'s rows may all be in the month so
far, and the list keeps to the summary's period), checks that every period lists only its own
rows or says it has none, checks that the
diagram's buckets match the summary tiles (a bucket with refunds through its details) and that
the scale badge shows whenever a node has an amount, checks every node taller than its words is
its amount at one scale and the legend names no pay stub group without a stub, checks every month
the picker offers (other than the one it opened on) has transactions or a pay stub (issue 236),
drives a node from the keyboard, changes the period and saves a category fix; `import.spec.ts` (project `authenticated-import`, after Spending)
imports `e2e/fixtures/bank-export.csv` (five synthetic rows) into a new CSV account ("Added 5
transactions to ..."), imports it again without making a second account ("No new transactions: all
5 were already in ...", issue 231), imports into another new account and removes it (the panel
then reports nothing about it), imports an ATM withdrawal and a transfer to savings dated the last
day of last month into a new account and checks on Spending that the withdrawal is "Cash" and adds
its $60.00 to the Flexible tile while the transfer stays out (issue 250; then removes the account),
and checks a broken file's row errors.
Both change the e2e user's data, so they are ordered projects with serial files rather than
parallel tests. `confirm.spec.ts` (project `authenticated-confirm`) uploads
`e2e/fixtures/acme-paystub.pdf`, a synthetic stub with an example SSN the API must redact and a
masked account number (regenerate it with `node e2e/fixtures/make-acme-paystub.mjs`), waits for
the read, confirms every field and continues to Spending; it then uploads and confirms the same
file again (not a Replace) and checks Spending's October still reads "1 pay stub" and "Gross pay,
1 stub $2,708.33" (issue 190: the newer confirm supersedes the copy). It fails asking for the
fixture to move when the period picker no longer offers October 2026. `decisions.spec.ts` (project
`authenticated-decisions`, after confirm) opens `/setup/decisions` (redirected to the first
step) and takes the side nav to the 401(k) step, fills in the plan details if the profile has none,
saves a 401(k) decision, changes it and saves the next version, then opens its explanation and
accepts verified, fallback, or "not available" when the API has no model; it then saves an
emergency fund version (typing the essentials and savings over what the e2e user's linked data
fills in, so the target is the same every run) and pauses and resumes its goal, and saves a health
plan choice (typing two synthetic plans when no benefits summary is confirmed) with an enrollment
deadline (reaching that step through the 401(k)'s footer), and saves a W-4 version that reads
those two decisions (checking "If you change nothing" states the `current_refund_cents` of the
calculator's own answer), with its reminder, then checks every step is done in the nav and follows the
footer to the plan; in a 1280x650 window it follows a Next and a Back footer link from the bottom
of a step and checks the next page sits at the top (issue 172). Only a window about 625 to 675px
tall shows the bug on desktop, so the test checks that this one still does: an init script wraps
`window.scrollTo`, and the landing's call must find the new page scrolled down with its top edge in
view (the state Next leaves alone), or the test fails asking for the height to be rescanned.
Decisions cannot be
deleted, so it reads the current version instead of assuming v1. `plan.spec.ts` (project
`authenticated-plan`, after decisions) reads the four decisions back on `/plan` (and the nav's
done mark, the calendar badges' and Back's step routes), downloads the `.ics` and checks its first line is `BEGIN:VCALENDAR`, and exports the
PDF through the worker, checking the `GET /plan/export/{id}` response is `application/pdf` and
the saved file starts with `%PDF-`. `check-in.spec.ts` (project
`authenticated-check-in`, after decisions, whose dates due within 30 days become the month's
findings) presses Check in now on the list and waits for the worker's run, finds this month's
check-in at the top of the list and opens it, runs it again from its own page, marks a finding
done and then dismissed, undoing each (checking every step survives a reload and leaving it open),
follows a finding's "Review your" link to its decision step, and opens a check-in that is not the
user's. Its issue 194 test confirms an October 31 Acme stub twice (two copies of one paycheck)
and checks the month's check-in lists that paycheck's change once and that running it again
says "No new findings."; the capture config leaves that test out, since it changes the
paycheck the later screens show. Never use a real document as a fixture.

### Local real-API stack

`make e2e-full` (`scripts/e2e_stack.py`) runs `pnpm e2e` against a stack it starts and stops: a
disposable `first_paycheck_e2e` database (migrated, seeded, five synthetic users), a stand-in for
Supabase Auth that signs ES256 tokens and serves its JWKS (the web signs in through its real form;
the API verifies the same tokens) and takes faults for the session user, and the API and worker
with `LLM_FAKE=true`. It sets every variable above itself, plus
`E2E_ALPHA_USER_EMAIL`/`E2E_ALPHA_USER_PASSWORD`, `E2E_SESSION_USER_EMAIL`/`E2E_SESSION_USER_PASSWORD`,
`E2E_AUTH_FAULTS_URL` and `E2E_PLAID_SANDBOX`; the web runs on `E2E_PORT` 3247. Plaid comes from `PLAID_CLIENT_ID` and
`PLAID_SECRET` in the environment or `.env`; without them `E2E_PLAID_SANDBOX=0` skips
`link.spec.ts` and the alpha's link steps and leaves the spending project out.
`uv run python -m scripts.e2e_stack run -- <command>` runs any command against it (CI's `e2e`
workflow picks the real-API projects), and `up` keeps it running. Logs go to `.e2e-stack/`.
On macOS the worker's plan PDF needs Homebrew's pango: run the stack directly (make's shell drops
`DYLD_*`) with `DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib`, which it passes on to the worker,
or `plan.spec.ts`'s export waits out its budget while the job fails with "cannot load library
'libpango-1.0-0'" in `.e2e-stack/api.log`. Running beside other stacks, set your own
`E2E_DATABASE_URL` (a `first_paycheck_e2e_*` name), `E2E_PORT`, `E2E_API_PORT` and `E2E_AUTH_PORT`.

`alpha.spec.ts` (project `alpha`) is the whole alpha as a new user (`E2E_ALPHA_USER_*`, which the
stack makes per run; against a hosted API, a fresh confirmed user): it signs in through the form,
links the sandbox bank and fixes a category, uploads and confirms the Acme stub, reads the
Spending tiles, goes on to Decisions (the emergency fund step) and through its footer to the 401(k),
saves it at 4% as v1 and a change as v2, and expects the note "We checked every
number here..." with an irs.gov source (what the fake model produces). Each screen it reaches is
audited with axe once it has settled (`blockingViolations`, issue 396).

`persons-day.spec.ts` (project `persons-day`, issue 232) is a new user (`E2E_DAY_USER_*`, made
per run by the stack) whose browser runs in a zone whose date is not UTC's while the test runs
(`zoneOffTheUtcDate` in `support/days.ts`: Los Angeles before 06:00 UTC, Pago Pago before 10:00,
else Kiritimati; spec 019, "The e2e test's zone"). The stack shares the real clock, so the test
moves the browser's zone instead of the clock. It waits for the first page to save that zone on
the profile, then checks the browser's date everywhere a date comes from the clock: Spending's
"so far" period, the plan's As of and Through dates and a deadline due today not overdue, the
PDF's file name, and the month's check-in and its Coming up date.

### Alpha capture and demo recording

`playwright.capture.config.ts` runs against a deployed web app (`E2E_WEB_URL`, no dev server) and
writes the alpha document's PNGs to `E2E_CAPTURE_DIR`; its header has the exact production
commands, with and without the saved session. `capture-setup.spec.ts` and
`capture-screens.spec.ts` sit around the product's own `decisions` (without the issue 172 test,
which checks a window height, not data), `plan` and `check-in` specs. Each run uploads the Acme
stub (through Replace when a stub is already waiting for review) and follows the new document by
the id `POST /docs` returned, never by its place in the list (`uploadAcmeStub` in
`support/capture.ts`). `confirmAcmeFields` reads the proposal from the screen's own
`GET /docs/{id}`, types each value that is missing or read wrong, and confirms the rest at once,
so it works with a model (proposals), the fake model, or none (manual entry). `settled` ignores
hidden busy regions: Next keeps the previous page in the DOM, hidden, after a client-side
navigation.

`capture-demo.spec.ts` (project `capture-demo`, last) records the two-minute demo: one 1280x720
`recordVideo` window from the saved session (no email or password typed), a caption per scene
and an animated pointer through Playwright's screencast overlays (`support/demo.ts`), smooth
scrolls and holds. Off camera, in a second window, it uploads the stub and waits for its read, and
writes the 401(k) explanation while the recording moves on to the health plan and the W-4. It cuts
the first screen's load and converts the WebM with ffmpeg (`FFMPEG`, default Homebrew's) to H.264
with `+faststart` at CRF 24, to `docs/alpha/alpha-demo.mp4` (`E2E_DEMO_MP4` elsewhere; a local
run points it at a scratch file so the committed document is not touched). It confirms one stub,
saves one 401(k) version and its explanation, so a rerun works over its own state. To try it on
the local stack: `uv run python -m scripts.e2e_stack up` with your own `E2E_*` ports and database,
`next build` with `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_FEATURES=sankey` pointing at it, `next start` on `E2E_PORT`, import a synthetic CSV
for transactions when the stack has no Plaid keys, then run the config with `E2E_WEB_URL` and
`E2E_API_URL` set to the stack.

## Home

`/` for a signed-in person is `HomeScreen` (`components/screens/home`, issue 261), under the app
header with the account menu and no side nav, like the not-found page. It shows a neutral
loading card (`aria-busy`) while `useSetupReads()` (the side nav's reads, `hooks/setup.ts`, with
a `status` of pending, error or success) and `useCheckIns()` load, then `router.replace`s to
`homeRoute(state)` (`lib/home.ts`, pure): with the Decisions step done (every live calculator
saved and needing no review, `setupProgress().decisions`), the newest open check-in whose
findings are not all handled, else `/plan`; otherwise the first unfinished step in the nav's
order (Link, Confirm, Spending, then the first live decision step not done). A failed read is no
basis for a guess: it goes to `/setup/link`, where home always went, and that screen says what
failed. The wordmark and the not-found page's way back both link to `/`, never to a fixed step.
In Playwright, where `/` lands depends on the e2e user's data, so `signIn` and the root tests
wait for `SIGNED_IN_SCREEN` (`support/auth.ts`); a new user (alpha, persons-day,
schedule-change) still lands on `/setup/link`.

## Feature flags

`NEXT_PUBLIC_FEATURES` is a comma-separated list, parsed by `lib/features.ts`:

| Flag                    | Effect                                                                                                                                                                                                                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `calculators=<id>+<id>` | Live calculators (`401k_match`, `emergency_fund`, `health_plan`, `w4`); the rest render as muted "After alpha" placeholders. Unset means all live. The alpha ships `calculators=401k_match`.                                                                                                                                              |
| `sankey`                | Show the cash-flow diagram on the Spending screen (`/dev/screens/spending` shows it regardless).                                                                                                                                                                                                                                          |
| `e2e`                   | Test affordances: the sandbox-link button, no React Query devtools, and no Next security-advisory check (`next.config.ts` reads the flag at config time and sets `experimental.agentUpgrade: false`), so an advisory against the pinned Next cannot draw the dev-tools badge into the smoke screenshots or stop `next dev`'s first start. |

## Gotchas

- `openapi-fetch` is created with `fetch: (r) => globalThis.fetch(r)` so MSW (installed after
  import) intercepts it. Keep that if you touch `lib/api/client.ts`.
- Tailwind v4 `scale-*` sets the standalone `scale` property: transition `scale`, not
  `transform`.
- Never let the OS theme paint something a baseline sees. The native select arrow moved 2px on
  macOS between two runs an hour apart (the host had switched to dark appearance), failing every
  darwin baseline with a select; `Select` now draws its chevron in CSS (`select-chevron` in
  `globals.css`, the text color) and hands it back to the platform only in forced colors.
- `cn()` uses a tailwind-merge config that knows the token names; without it `text-small` and
  `text-ink-3` would collide.
- jsdom 31 requires Node 22.22.2+, 24.15.0+ or 26+; `web/package.json`'s `engines`
  holds that range and `web/.nvmrc` the exact version CI runs (the workflows read it
  with `node-version-file`). Move both together when updating jsdom, and keep the
  Vercel project's Node.js version (dashboard setting, hkwan16) on the same major.
  Older Node 22 releases fail the web tests while loading undici's compression
  interceptor.
- `next dev` writes `AGENTS.md` here; it is gitignored and this file is the agent guide.
- `devIndicators: false` hides the dev indicator, not the dev-tools badge Next draws when it has
  something to show: a build error, or the security "Insight" it adds when the installed Next has
  an open npm advisory. That badge failed every darwin baseline by 3,505 pixels, and under a
  coding agent (`CLAUDECODE` and the like) the same check stops the first `next dev` with an
  upgrade reminder, which killed Playwright's web server once per run (issue 279). The fix is the
  upgrade: `pnpm add --save-exact next@<version> eslint-config-next@<version>` (both pinned
  exactly), then the whole gate. The e2e flag turns the check off for the Playwright server only.
- `pnpm e2e` should leave the `next dev` log empty. Dev prerenders each route to validate its
  instant UI, so nothing may read the clock while rendering (no `Date.now()`, no `new Date()`
  outside an effect; the sample QueryClient uses `staleTime: 'static'` and stamps its data) and
  nothing may `redirect()` from inside a layout's Suspense (redirect in the proxy instead). Do
  not use `page.route` in the smoke spec: it turns off Chromium's cache, every request then says
  `Cache-Control: no-cache`, and dev skips that validation (and logs that it did).
- A layout component that reads the API waits for `usePageHydrated()` (`lib/page-hydration.ts`,
  set by `HydrationMarker`), as `AppSideNav` does. The layout hydrates before the page; reads it
  starts earlier can fill the cache before the page hydrates, and the page then hydrates with data
  its server HTML did not have (a hydration mismatch).
- Plaid Link's script loads through `lib/plaid-script.ts`, once per page, and `usePlaidLink` is
  mounted only after it has run. Letting react-plaid-link add it runs it twice under Strict Mode.
