# AI tool log

One entry per notable use of an AI tool: what it was asked, what it produced, what was wrong, and how that was caught. The alpha and final reflections are written from this log, so entries record failures as carefully as successes.

## Entry format

Every entry has a dated heading and these fields, in this order. A field that does not apply says "None" rather than disappearing.

| Field | What goes in it |
|---|---|
| **Task** | What we were trying to get done |
| **Tool** | Tool and model, and whether subagents were used |
| **Prompt or skill** | The prompt in brief, or the skill invoked |
| **What it produced** | The artifacts, with paths or links |
| **What was wrong** | Every defect found, including small ones |
| **How it was caught** | Test, review, render, user report, eval |
| **Fix** | What changed, and by whom |
| **Time saved or lost** | An honest estimate, or "not measured" |

## 2026-10-20 to 2026-10-21: planning session, spec amendments, mockups and M0 kickoff

**Task:** Turn the proposal and the finalized technical spec into a buildable plan for the November 5 alpha, settle the frontend design, and start M0.

**Tool:** Claude Code. The main session delegated to subagents: one subagent for a second mockup, two Plan subagents for the build plan, and parallel Opus subagents for the M0 implementation, one per work package (this documentation package among them), each in its own git worktree.

**Prompt or skill:** Asked for a build plan grounded in `technical-spec.md` and `proposal.md`, then for two clickable mockups of the setup flow and monthly check-in. One mockup was built by the main session; the other by a subagent using the `apple-design` skill. Implementation was split into work packages handed to parallel subagents with explicit file ownership.

**What it produced:**
- Seventeen spec amendments, now applied in [`technical-spec.md`](technical-spec.md) and listed in its closing section.
- Two mockups. Mockup B was chosen and is committed in [`mockup/`](mockup/README.md); the live artifact is <https://claude.ai/artifact/K4UZ8HBNWQ8Ku1F783pm5v>.
- The build plan (milestones M0-M10, issues, tests first, definitions of done), condensed in [`plan.md`](plan.md), with every issue in [`backlog.yaml`](backlog.yaml).
- The M0 documents: [`specs/001-data-model.md`](specs/001-data-model.md) and [`specs/006-401k-match.md`](specs/006-401k-match.md).

**What was wrong:**
- Mockup B's Spending Sankey clipped its right-hand column, so the last nodes and their labels were cut off.
- The plan's property "missed match is zero if and only if the contribution is at or above the full-match percentage" is false when the 402(g) limit binds below that percentage. Spec 006 states the corrected property.

**How it was caught:**
- The Sankey clipping was caught by a user bug report on the mockup. A headless Chrome render of the artboard confirmed the fix.
- The property error was caught while hand-working spec 006's examples, at the $500,000 salary case.

**Fix:**
- Claude Code fixed the Sankey layout in `Spending.dc.html`; a headless Chrome render confirmed the right column was no longer clipped before the mockup was committed.
- Spec 006 rewrites the property and adds an example (9) for the case, marked pending until the 401(a)(17) question is settled.

**Time saved or lost:** Not measured. The Sankey bug cost one round of rework; it would have been ported into React if a person had not looked at the render.

## 2026-10-21: Supabase default grants left the migration pointer and a SECURITY DEFINER function open to the publishable key

**Task:** Answer "should I set up RLS on Supabase?" by checking the hosted project instead of answering from the migrations.

**Tool:** Claude Code, main session, no subagents.

**Prompt or skill:** The question above. The session queried `pg_class`, `pg_policy`, `role_table_grants` and `pg_default_acl` over the privileged pooler connection, then probed the Data API with the publishable key and with a signed-in test user's JWT.

**What it produced:**
- Confirmation that every application table has RLS enabled and forced with its owner policy, and that `app_api` cannot bypass it.
- Migration `0007_lock_alembic_version`, a test-shim change that copies Supabase's default privileges, and a migration test that fails on any `public` object still granted to `anon`.

**What was wrong:**
- `alembic_version` is created by Alembic before the first migration and never passed through `enable_rls`, so Supabase's default grants left it readable and writable by `anon` through PostgREST: `GET /rest/v1/alembic_version` with the publishable key returned the revision, and the grants included DELETE.
- `enqueue_sync_for_plaid_item(text)` (SECURITY DEFINER, intended for `app_api` only) was executable by `anon` and `authenticated`: 0006's `REVOKE ALL FROM PUBLIC` does not remove an explicit default-privilege grant to those roles. The local test suite passed because a plain Postgres has no such defaults.
- With a signed-in user's JWT, PostgREST served `profiles`, `transactions` and `jobs` directly. RLS scoped the rows correctly, but the API's validation (the Confirm arithmetic gate, job kinds) could be bypassed for the user's own rows.

**How it was caught:**
- By checking the hosted database and the Data API end to end rather than reading the migrations. The earlier M1 RLS work was reviewed only against a local Postgres, which never had the defaults.

**Fix:**
- The test auth shim now runs the same `ALTER DEFAULT PRIVILEGES` statements Supabase does, which reproduced the leak locally (7 tables and 3 functions granted to `anon`) before the migration was written. `0007_lock_alembic_version` revokes the defaults from `alembic_version` and the three functions and grants back only what 0001, 0002 and 0006 intended. Applied to the hosted project; the anon probes now return 401 and `/health` still reports the revision.
- The PostgREST exposure for signed-in users is closed by removing `public` from the Data API's exposed schemas in the Supabase project settings, recorded in `docs/plan.md`.

**Time saved or lost:** About an hour to find and close. Reading the schema from the hosted project turned a yes/no question into two real fixes.

## 2026-10-21: M4 API hardening (explain rate limit, JSON logs, Sentry, worker health)

**Task:** The API half of M4: rate limit `POST /explain` at 30 per hour, structured JSON logs with request and job ids, env-gated Sentry for the API and the worker, and a `worker` field on `GET /health`.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The four deliverables with a failing test first for each and one commit per item.

**What it produced:**
- `ratelimit.EXPLAIN_RUNS` in `POST /explain` (spec 008 rule 22 amended).
- `app/logs.py` (formatters, `log_context`, one dictConfig), `app/request_log.py` (one `app.request` line per request, `X-Request-Id`), worker run lines; `python -m app.serve api` runs uvicorn in-process with that config.
- `app/sentry.py`, wired into `create_app` and `jobs.worker.main`; `SENTRY_DSN` in `.env.example` and `render.yaml`.
- `jobs/scheduler.py:worker_status` and `worker: ok | stale` on `/health` (spec 002 rule 38).

**What was wrong:**
- The first context design read the request id from a `ContextVar` at format time, so a handler that formats later (pytest's `caplog`) lost it. Records are now stamped by a LogRecord factory when they are created.
- Sentry's defaults send frame locals, which `before_send` cannot see into. `include_local_variables=False` was set from the start; a mutation run of the real-SDK test (in a subprocess, with an in-memory transport) confirmed it matters: with locals on, the request body reached Sentry through the route's `body` local even though the body itself was scrubbed.
- While checking the existing setup, the Dockerfile CMD turned out to name a worker service that no longer exists; it now runs `python -m app.serve` like `render.yaml`.

**How it was caught:** Tests written before the code; mutation runs of the Sentry test (locals on, bodies kept) both failed; a manual `python -m app.serve api` run showed every line as JSON.

**Fix:** As above, in the subagent's branch.

**Time saved or lost:** Not measured.

## 2026-10-21: M6 backend (emergency fund, health plans, benefits extraction)

**Task:** The API half of M6: specs 011-013, the emergency fund and health plan calculators and routes, their decisions, goals and calendar events, `GET/PATCH /goals`, `profiles.birth_year`, explain for health plans, and benefits extraction of the 401(k) match and vesting with a `benefits-extraction` eval suite.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The five deliverables, spec first, failing tests first, one commit per step.

**What it produced:** `calc/emergency_fund.py`, `calc/health_plans.py` (HSA and HDHP constants verified against Rev. Proc. 2025-19), `app/decision_effects.py`, `app/routers/goals.py`, `app/routers/benefits.py`, migration `0008_goals_and_birth_year`, `extract_benefits/v2`, `evals/gen/make_benefits.py` and `evals/suites/benefits_extraction.py`.

**What was wrong:**
- Health-plan explanations went to the fallback under the fake model: facts carried plan names and usage words, which the verifier counted as unmatched numbers. Facts are now numbers only and the words moved to notes.
- A negative expected cost (an HSA deposit larger than the plan's cost) failed verification because allowed money was stored signed; money now matches by magnitude.
- A goal upsert queried the linked account after `session.add`, and autoflush inserted a half-built row (NotNullViolation). The account is resolved first.
- Ordering confirmed plans by `created_at` tied for two summaries confirmed in one transaction, since `now()` is the transaction's start; plans now carry `position` and order by the document's `confirmed_at`.

**How it was caught:** Integration tests written before the code.

**Fix:** As above, in the subagent's branch.

**Time saved or lost:** Not measured.

## 2026-10-21: M4 end-to-end harness, alpha.spec.ts, and what running the specs against a real API found

**Task:** The test and deliverable half of M4: a local real-API Playwright harness, `e2e/alpha.spec.ts` for the whole alpha path, a CI job that runs it, visual and axe coverage for every alpha screen, and this alpha document.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session, in parallel with another subagent building the Sankey and CSV import screens.

**Prompt or skill:** The five deliverables, a failing test first where there is code, one commit per item, and no edits under `api/app/`.

**What it produced:**
- `scripts/e2e_stack.py` and `make e2e-full`: a disposable Postgres database, a stand-in for Supabase Auth that signs ES256 tokens and serves its JWKS (so the web signs in through its real form and the API verifies the same tokens), and the API and worker with `LLM_FAKE=true` and the Plaid sandbox when keys are present.
- `web/e2e/alpha.spec.ts`, the `e2e` workflow (`.github/workflows/e2e.yml`), the Why index in the visual and axe spec, and this document.

**What was wrong:**
- After a confirm, the screen stayed on "This pay stub is confirmed" instead of moving to Spending. The navigation lived in a `mutate` call's `onSuccess`; the side nav keeps `/docs` and `/pay-stubs` active, the document's own refetch landed first, the review unmounted, and TanStack drops a `mutate` call's callbacks once its component unmounts.
- The Link screen hydrated with accounts its server HTML did not have: the layout hydrates before the page, and the side nav's reads came back from a fast local API before the page hydrated. React rebuilt the tree and the dev overlay covered the page.
- `Notice` put a space before its body when it had no title, so " Linked First Platypus Bank." never matched the specs' `/^Linked .+\./`.
- `/setup/confirm/[documentId]` and `/why/[decisionId]` read `params` outside Suspense, which `next dev` logs as an error under Cache Components.
- `confirm.spec.ts` found a field's input by a label that the row's Save and Cancel buttons also contain, so it failed in strict mode.
- The link helper waited 120 s for a first sync, exactly the API's retry interval when Plaid's sandbox is not ready, so it failed whenever Plaid needed that retry.
- Not fixed here (it is in `api/`): without `ANTHROPIC_API_KEY` the worker fails the categorize and extract jobs outright, so production has no rule-based categories and no manual-entry fallback until a key is set.

**How it was caught:** Running the existing real-API specs and the new alpha spec through the harness, then reading the API's JSON log and Playwright's page snapshot for each failure. Each web bug got a failing unit test that reproduces it (for the confirm race, a test that holds `/pay-stubs` while an active reader waits on it) before the fix.

**Fix:** In the subagent's branch: `useConfirmDocument({ onConfirmed })` navigates from the mutation's own success handler; `HydrationMarker` marks the page hydrated and `AppSideNav` waits for it; `Notice` adds the space only after a title; both dynamic pages await `params` inside Suspense; the spec matches the exact label; the link helper's budget covers two of the API's retries. The missing-key behavior is reported for the API owner.

**Time saved or lost:** Not measured. The harness took most of the session; it turned the real-API specs, which needed a hosted stack and its credentials, into a check that runs on every pull request.

## 2026-10-21: M7 W-4 calculator on the 2026 Pub 15-T percentage method

**Task:** The backend of M7: spec 014, `calc/w4.py` and `POST /calc/w4`, the `w4_submit` calendar event (migration `0009_w4_calendar_kind`), W-4 citations and explain support, and the spec's examples as eval cases.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session, in parallel with another subagent building check-ins.

**Prompt or skill:** Spec first, then failing tests, then code; every IRS figure fetched and verified, anything unverifiable marked pending with an `xfail` test.

**What it produced:** `calc/data/pub15t_2026.json` (Worksheet 1A line 1g and the annual STANDARD and Step 2 checkbox tables, read from both the PDF and the web edition of Pub 15-T), ten hand-worked examples, the calculator with a whole-dollar Step 4(c) or 4(b) suggestion, `db/seed/irs_citations/w4.yaml` with every passage checked against the fetched pages, W-4 facts, notes and fallback text, and five explain-smoke scenarios.

**What was wrong:**
- Pub 15-T (2026) has no worked percentage-method example; its only example is a nonresident alien on the wage bracket tables. The spec's first example instead works Worksheet 1A for a wage at the midpoint of a biweekly wage bracket row and checks it against the printed $156.
- The first draft of the spec claimed every Step 4(c) suggestion lands within $100. Hypothesis found the counterexample: lowering Step 4(c) to zero can leave a refund that only another job's withholding causes. The property and the test were corrected; the rule already described the behavior.
- The edge case for the 401(k) catch-up first said a 15% rate at age 52 was no longer capped; 15% of $250,000 is still over $32,500. The cross-check script caught it and the case moved to 13%, exactly at the limit.
- W-4 notes say "Step 2", which the verifier read as the number 2. Spec 008 rule 11 now skips Form W-4 step numbers the way it skips "Form 1040".

**How it was caught:** A throwaway `Decimal` script recomputed every example independently of the implementation; a test rebuilds every Pub 15-T row from the Rev. Proc. 2025-32 brackets and standard deduction; Hypothesis properties over the suggestion.

**Fix:** As above, in the subagent's branch.

**Time saved or lost:** Not measured.

## 2026-10-21: M9 plan, calendar file and PDF export

**Task:** The backend of M9: spec 016, `GET /plan`, `GET /plan/calendar.ics`, `POST /plan/export` with the `plan.export` job rendering a PDF with WeasyPrint, `GET /plan/export/{job_id}`, migration `0013_plan_export_job` and 7-day retention.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, in parallel with another subagent building check-ins.

**Prompt or skill:** Spec first, then failing tests, then code; every number in the plan is a field a calculator produced; WeasyPrint only in the worker.

**What it produced:** `app/plan.py` (one read shared by the route and the job, figures copied by path), `export/calendar.py` (RFC 5545 with the standard library, checked against a hand-written `.ics` fixture), the Jinja template and its byte-for-byte HTML fixture, the job, the table under RLS and its retention, and CI and Docker changes so the PDF tests run against real pango.

**What was wrong:**
- The first downgrade of `0013` failed: rebuilding `job_kind` cannot carry the `jobs` CHECK that compares `kind` with a literal, so the migration now drops and recreates that constraint around the type change.
- The spec's first draft listed the 2026-10-31 events in the wrong order; the rule says `kind` order, which puts the election check first.
- The test seed wrote a fallback explanation with `retries = 2`, which the table's check refuses.
- In the Docker image, fontconfig printed "No writable cache directories" on every WeasyPrint import, because the `app` user's home is read-only; `XDG_CACHE_HOME=/tmp/app-cache`, set after the build steps (an earlier attempt in the base stage let uv create the directory as root during the build, so the error stayed), fixes it.
- On macOS, Homebrew's pango is not on the loader's path; the PDF tests skip there unless pytest runs with `DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib`, which `make` drops.

**How it was caught:** `test_migrations` (upgrade, downgrade, upgrade), writing the calendar test from the rule, the seed's own insert, running the image, and rendering the PDF to PNG to look at it.

**Fix:** As above, in the subagent's branch.

**Time saved or lost:** Not measured.

## 2026-10-21: M10 backend hardening: account deletion, unlink, eval sets, nightly evals, limits

**Task:** The backend items of M10: `DELETE /me`, a complete unlink path, the 30-stub extraction set and the categorization LLM suite over the 500 transactions, a nightly eval workflow, the eval tolerance check, and a rate-limit and body-size audit of every write route.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec first (new spec 017; amendments to specs 001, 002, 003, 005 and 015), failing tests first, one commit per item, baselines in their own commit.

**What it produced:** Migration `0014_delete_account_fn` and `DELETE /me` (Plaid revoked with no transaction open, then one `SECURITY DEFINER` delete that cascades every user table); a deletion test that lists the user tables from `information_schema` and fails on one its fixture leaves empty; an unlink path that retracts check-in findings about charges the unlink removed; 20 more pay stubs in a third layout; the `categorization` suite; `.github/workflows/nightly.yml` with `evals/nightly.py`; `WRITE_ROUTE_POLICIES` and a body limit on every request.

**What was wrong:**
- Reproducing unlink end to end on the November user showed a stale finding: after the worker re-ran detection and refreshed the check-in, the Equinox `recurring_new` finding still pointed at a deleted charge, because spec 015 only retracted conditions. Events whose subject is gone are now retracted unless the user acted on them.
- Unlinking a CSV account returned 503 when Plaid was not configured, and the Plaid call ran inside the request's transaction.
- A sync queued for an unlinked item failed and retried on a worker with no provider, although spec 002 rule 17 says it succeeds as `item_missing`.
- A write with a deleted account's still-valid token was a 500 (a foreign key violation); it is now 401 `account_deleted`.
- Only uploads had a body limit: a JSON body of any size reached FastAPI's parser, and a chunked upload with no `Content-Length` skipped the check.
- The first route listing for the policy test read `app.routes`, which hides included routers, so it found no routes; `iter_route_contexts` flattens them, as the cross-user test already did.

**How it was caught:** The end-to-end unlink test written before the fix, the completeness check over `information_schema`, and failing unit tests for streamed bodies and route policies.

**Fix:** As above, in the subagent's branch.

**Time saved or lost:** Not measured.

## 2026-10-21: M3 to M10 built by parallel Opus subagents, merged by the main session

**Task:** Implement every milestone after M2 (calculators, decisions, explain and verify, the Sankey and CSV import, recurring charges, emergency fund and health plans, benefits extraction, the W-4, monthly check-ins, net worth, the plan and its exports, hardening) by delegating each package to an Opus 5.5 subagent at high effort in its own git worktree, and merge the results into main from the main session.

**Tool:** Claude Code. Sixteen subagents over the day, two to four running at a time, each with a brief that named the specs to read, the files it owned, the files another agent owned, its own test database name and a `&&`-gated command to pass before reporting.

**Prompt or skill:** One brief per package, written from the build plan's milestone section. Every brief repeated the repository rules (spec first, failing test first, integer cents only in `calc/`, RLS everywhere, no em dashes) and asked for deviations to be reported with reasons.

**What it produced:** Specs 006 to 017, migrations 0004 to 0014, every route in the technical spec's API, the web screens for Decisions, Why, Plan, Check-in and the Sankey, a local real-API end-to-end harness, four new workflows (e2e, nightly), and the alpha document. Test counts went from 733 to 1922 on the API and 605 to 1332 on the web, with every merge gated on lint, the full suites and the free evals.

**What was wrong:**
- Supabase's default grants left `alembic_version` and three functions reachable with the publishable key (its own entry above). The guard test written for it then caught the same gap in the next migration an agent wrote.
- Two agents' migrations revised the same parent; three re-chains were needed at merge time (0004 onto 0007, 0012 onto 0009, 0013 told to revise 0012). Telling later agents the current head in their brief removed the problem.
- Migration 0001 rewrote the cluster-wide role on every run, so two worktrees' test suites collided with "tuple concurrently updated". Fixed in 0001 with a test that the role rows do not change once set up.
- The worker failed categorize and extract jobs outright without an Anthropic key, which production did not have; found by the alpha e2e work, fixed with rules-only categorization and manual entry.
- Each web merge after the first had conflicts in the shared files (the web guide, the MSW index, the sample screens, the API types), resolved by hand; two were resolved wrongly at first (a duplicate type alias, a missed `page-hydration.ts` line) and caught by `tsc` in the gate.
- Agents reported API gaps instead of patching across the boundary; three were real (no `provider` on accounts, no plan-line status, no way to run a check-in now) and became their own packages.

**How it was caught:** The merge gate (lint, both test suites, the free evals, `pnpm check:api`) after every merge, the migration guard test, and the agents' own real-API runs through the e2e harness.

**Fix:** As listed, each in its own commit on main.

**Time saved or lost:** Not measured. The whole post-alpha plan (M3 to M10, scheduled for November 6 to December 11) landed in one day; the cost was the orchestration itself, roughly a third of the main session's time on merges and conflict resolution.

## 2026-10-21: backlog statuses synced to the board

**Task:** Bring the GitHub Project up to date for the alpha's backlog requirement: a status on every issue, closed issues for finished work, and issues for work no issue described.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Add `status` to `backlog.yaml` and to `scripts/sync_backlog.py` (failing tests first), mark each issue truthfully from `main` after reading the code and guides, add issues for unlisted work, run the sync and verify the counts.

**What it produced:** `status` (todo, in_progress, done) in the backlog and the sync, which sets the Project's Status field, closes done issues and reopens the rest, and retries rate-limited `gh` calls; 124 issues (108 done, 9 in progress, 7 todo), 20 of them new: specs 009 to 017, the Supabase grant lockdown, the e2e stack, the no-model fallback, two M5 web pieces, plan line status, write-route limits and eval tolerance as done, and the web check-in-now button, web account deletion and the live LLM eval run as todo.

**What was wrong:**
- Every milestone in `backlog.yaml` used a `due` key that the parser never read, so no milestone on GitHub had a due date. The parser now rejects unknown keys, the file uses `due_on`, and the sync updates a milestone whose due date differs.
- Several issues looked done from their titles but were not by their own definitions of done: the CI e2e run skips the Plaid link steps because Actions has no Plaid secrets, the LLM eval baselines hold targets because no key has been available, the ingest-in-docker job is not required because `main` has no branch protection, and the web app has no production deployment.
- `web/CLAUDE.md` still says the API has no `POST /check-ins` and no plan line status; both landed in the API today. Recorded as a todo issue rather than edited here.

**How it was caught:** Reading `render.yaml`, the workflows, `evals/baseline.json`, the repo's secrets list, branch protection and the live `/health`, rather than the milestone summaries; the milestone dates showed up as a dry run reporting every milestone stale.

**Fix:** As above, in the subagent's branch. The sync created 20 issues, set 120 statuses, closed 108 issues and updated 11 milestones; a second dry run reported no changes.

**Time saved or lost:** Not measured.

## 2026-10-21: web plan line status, Check in now, and the alpha document refresh

**Task:** The last M8 web item (colour the check-in's plan lines from the API's new `status`, and a "Check in now" button over `POST /check-ins`), an end-to-end check-in spec that no longer skips when the user has no check-in, and a refresh of `docs/alpha/README.md` to what `main` does.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Three deliverables, a failing test first for each, one commit per step, no edits under `api/`, `evals/` or `docs/specs/`, and the gate `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build && pnpm e2e` plus the `authenticated-check-in` project through the local stack.

**What it produced:** `planStatusTone` and `planStatusText` (`web/src/components/screens/check-in/checkin-format.ts`), `useCheckInNow` and `checkInRunOf` (`web/src/lib/api/hooks/checkins.ts`), `CheckInNow.tsx`, the `POST /check-ins` MSW handler, a limits row, a rewritten `web/e2e/check-in.spec.ts` that runs after Decisions, new baselines, and the refreshed alpha document.

**What was wrong:**
- The brief's "over or under as warning for spending lines and the reverse for savings" first read as both sides warning on spending lines. The mockup's Flexible line, under its plan with an "ok" badge, settled it: on spending lines only over needs a look, on savings and retirement only under. Health premiums stay a warning either side, since a premium off the chosen plan means the election did not take.
- A fresh e2e user has no findings, so the old spec skipped its done and undo test. The month's findings need dates due within 30 days, which only saved decisions create; the project now depends on `authenticated-decisions`.
- Updating the visual baselines failed a different smoke test on each run: `/dev/screens/confirm/extracting` logged `ERR_CONNECTION_REFUSED`. `useDocument` re-reads an extracting document every 1.5 s, and the sample screen's QueryClient let that poll reach an API the sample does not have whenever the axe pass outlasted one poll.

**How it was caught:** Comparing the brief with `docs/mockup/CheckIn.dc.html`; reading spec 015 rule 7 and `app/decision_effects.py` for what makes a finding; the smoke spec's console check, then a unit test that advances three poll intervals on the extracting sample and counts requests.

**Fix:** In the subagent's branch: the tone table as above; the dependency in `playwright.config.ts`; the sample QueryClient defaults to `enabled: false`, so only hooks that turn reads on themselves can fetch.

**Time saved or lost:** Not measured.

## 2026-10-21: web follows the unlink's recurring detection; a CSV account is removed

**Task:** The web side of three API changes on `main`: `DELETE /sync/items/{id}` returning `{recurring_job_id}`, `AccountOut.provider`, and the 422 `not_plaid_item` for a manual sync of a CSV item.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Follow the job with `useJob` from `useUnlinkItem` and the accounts card, check what `recurring.detect` invalidates, drop Sync now for a CSV institution and say Remove instead of Unlink, failing tests first, no edits under `api/`, and the gate `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build && pnpm e2e`.

**What it produced:** `unlink.recurringJob` in `web/src/lib/api/hooks/sync.ts`; `recurring.detect` in `JOB_INVALIDATES` now also reads check-ins, and `invalidateAfterUnlink` stops reading recurring charges at once (they change only when the job runs); `removalWords` and `provider` on each institution group (`web/src/components/screens/link/account-format.ts`); `recurringJobId(n)`, `recurringJobStates` and the CSV refusal in the MSW handlers; `sampleCsvAccount`; and an import e2e check that an imported account offers Remove and no Sync now.

**What was wrong:**
- `unlinkAll` in `web/e2e/support/api.ts`, which gives `link.spec.ts` a clean slate "CSV accounts included", matched only `Unlink` buttons, so after the rename it would have left an earlier run's imported account behind.
- Spec 017 rule 11 says the open check-in is settled when the returned job finishes, but `recurring.detect` only queues a `checkin.monthly` refresh, whose id the client never sees. Reading check-ins when detection ends can still show a finding the refresh is about to retract. Recorded in `web/CLAUDE.md`; the API was out of scope.
- The `TODO(GET /spending/summary, M5)` in `web/src/lib/categories.ts` is not a small change: the summary's `category_buckets` would have to reach the transaction table and its category select, which today render without a summary, and the API has a `transfer` bucket the client folds into "Not spending". Left as it was.
- Through the local real-API stack, `spending.spec.ts` (no "Scale" badge: no pay stub is confirmed when the Spending project runs) and the emergency fund test in `decisions.spec.ts` (September's sandbox essentials are $6.33, so the card reads "already cover the $19 target" and never "Target $") fail on `main`'s commit too. Not fixed here.

**How it was caught:** Searching the e2e specs for the words being changed; reading `api/jobs/handlers/recurring.py` and `checkin/engine.py:queue_refresh` before deciding what the job's finish should refresh.

**Fix:** In the subagent's branch: `unlinkAll` matches Unlink or Remove inside the accounts card; the rest as above.

**Time saved or lost:** Not measured.

## 2026-10-21: two real-API e2e failures CI cannot see

**Task:** `spending.spec.ts` ("the cash flow and the summary tiles show the same totals") and the emergency fund test in `decisions.spec.ts` failed through the local real-API stack with Plaid sandbox keys. CI has no Plaid secrets, so it leaves the Spending project out and runs Decisions on a user without sandbox transactions.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Reproduce each through `scripts/e2e_stack.py`, verify the reported diagnosis, fix the root cause (test, web or API), prefer making a test true for the state its project produces over adding a project dependency, and the gate `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` plus both projects against the stack.

**What it produced:** A conditional scale-badge check and a `<main>`-scoped alert check in `web/e2e/spending.spec.ts`, a screen test for spending with no pay stub and no income, typed emergency fund figures with a hand-worked headline and goal check in `web/e2e/decisions.spec.ts`, and the e2e notes in `web/CLAUDE.md`.

**What was wrong:**
- The reported cause for Spending held, with a second half: no stub is confirmed in September (the Acme stub is paid in October, and the project depends on Link only), and the sandbox bank deposits nothing that month either. `flowScale` has no reference, so the diagram draws every amount without bands or a badge. The screen is right; the test assumed a scale.
- Fixing that exposed a failure it had hidden (serial mode skips the rest of the file): the period test asserted no `role="alert"` on the page, and Next's route announcer is an empty `role="alert"` it appends to `<body>` on every page, so that assertion could never pass.
- Decisions failed only when Link ran in the same stack, which `--project=authenticated-decisions` alone does not do: with the sandbox bank linked, essentials start at September's $6.33, the target is $19, and the card says "already cover the $19 target".

**How it was caught:** Running each project through the stack, then `--project=authenticated-link --project=authenticated-spending --project=authenticated-decisions --workers=1`, and reading the page snapshot in each failure's `error-context.md` (the stray alert sat beside the app's root, outside `<main>`).

**Fix:** In the subagent's branch: the badge is expected only when gross pay or income is drawn; alerts are looked for inside `<main>`; the emergency fund test types $1,800 of essentials, $2,000 saved and 3 months, expects "Target $5,400, reached in 12 months" (or 14 at $250), and checks the saved goal's transfer and target. No API or web code changed.

**Time saved or lost:** Not measured.

## 2026-10-21: a rejected model key retried for half an hour

**Task:** On production the Render `ANTHROPIC_API_KEY` is rejected (the account has no funding yet), so every model call failed with `LLMError: Anthropic API returned HTTP 401 (AuthenticationError)`. An uploaded pay stub sat in `extracting` ("Reading pay stub, Waiting to start") while `ingest.extract` retried with backoff, attempts at 60 s, 120 s, 240 s and on.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Reproduce it end to end with the worker and a gateway whose API answers 401, then make an authentication, permission or unknown-model error end both the extract and the categorize job on the first attempt as "no model", keep transient errors retrying and keep every ledger row; spec first, and the gate `make lint` and `make test-api`.

**What it produced:** `LLMMisconfigured` in `api/llm/gateway.py` (401, 403 and 404, logged at ERROR with the status only); the extract handler maps it to `manual_entry_required` with the existing `no_model` reason and `categorize_user` to `stopped: "no_model"`; `tests/support/anthropic_api.py`, the real `LLMGateway` over `httpx2.MockTransport`; specs 003 (rules 12a and 24), 004 (rule 22) and 005 (rules 12 and 13) and `api/CLAUDE.md`.

**What was wrong:**
- The gateway sorted HTTP errors into `LLMUnavailable` (429 and 5xx) and a plain `LLMError` for every other 4xx, and the extract handler retried every `LLMError` that was not a refusal or a spent budget. Configuration errors fell in the retry bucket, so the user waited out five attempts for the manual entry screen the no-key path gives at once.
- The categorize job had the same gap: a 401 failed the job and the queue retried it, where a missing key succeeds with `stopped: "no_model"`.
- `jobs/services.py` still said categorize and extract jobs "fail" without a key, which spec 003 rule 12a and spec 004 rule 22 had changed; the docstring and the startup warning now say what happens.

**How it was caught:** Production's jobs row (`queued`, attempt 3, `last_error` the 401). The reproduction ran the worker over the real gateway with a transport answering 401: the job went back to `queued` with `attempts` 1 and the document stayed `extracting`.

**Fix:** In the subagent's branch: the new exception and the two handlers, with tests that run the worker on 401, 403 and 404 (job succeeded on attempt 1, document `no_model`, one request, one `api_error` row) and on 429, 500 and 529 (still `queued` for a retry). A new `status_reason` was not added: from the user's side a rejected key is the same as no key, and `web/src/lib/documents.ts` already says "Automatic reading is off right now". The ERROR log, which Sentry's logging integration turns into an event, is the operator's signal. `GET /health` was left alone: a "key is set" field would have read fine during this very incident.

**Time saved or lost:** Not measured.

## 2026-10-22: the production walkthrough and its screenshots

**Task:** Run the alpha path on the deployed product (Vercel, Render, hosted Supabase, the Plaid sandbox) as the synthetic test user and capture the alpha document's screenshots from it.

**Tool:** Claude Code in the main session, with Opus 5.5 subagents for the two fixes it turned up.

**Prompt or skill:** The real-API Playwright projects, first against the production API from a local `next dev`, then from the deployed web app through a second Playwright config (`web/playwright.capture.config.ts`) that runs two capture specs around the product's own `decisions`, `plan` and `check-in` specs.

**What it produced:** 15 screenshots in `docs/alpha/screenshots/`, the walkthrough passing end to end on production (18 of 18), and the findings below.

**What was wrong:**
- A local web app cannot drive the production API: its CORS allows the Vercel origin only, so every read failed with "Could not load your accounts". The capture had to run from the deployed web app itself.
- Plaid Link's iframe stopped on a disabled Continue that nine minutes of generic clicking never enabled. The bank is linked through the API's sandbox route instead, and the "sync in progress" screenshot was dropped rather than faked.
- Production had an Anthropic key that the API rejected (401). The extraction job treated that as a transient error and retried with backoff for about half an hour; the categorize job died the same way. A subagent reproduced it through the worker with a mocked 401 and made a rejected key end the job at once as "no model" (the log entry above).
- Three e2e helpers assumed a warm local server: sign-in's redirect, the Link screen's first read and the documents list each got the 5 s default. On a deployment that was waking up, every API request hung with no answer at all (the trace shows status -1 for all of them). They now wait up to a minute, and the capture spec waits for the documents list before deciding whether to upload.
- The Vercel project still carried the alpha flag `calculators=401k_match`, so three calculators were "After alpha" placeholders in production until the flag was changed to `sankey` and redeployed.
- The capture counted documents before the list had loaded and uploaded a second stub, then picked the newest row (still reading) instead of the one waiting for review. It now filters rows by their status text, without regex anchors in `hasText`, which match the whole row's text.

**How it was caught:** Each from the failing run's trace or page snapshot, then the hosted `jobs` table for the retry loop (`last_error` named the 401) and `/health`'s new `plaid.missing` field for the missing token key.

**Fix:** As above. Production walkthrough issue closed on the board; the alpha document's screenshot table now says what each shot shows without a model key.

**Time saved or lost:** Not measured. Six capture runs before all 18 passed; each failure was a real difference between a deployed product and the local stack.

## 2026-10-22: loans were listed as credit cards on the net worth card

**Task:** The backlog bug "Net worth lists loans under the right kind, not Credit card", found on the production walkthrough: the check-in's net worth card read "Plaid Auto Loan ··9003, Credit card · owed", and the same for the mortgage, the student loan and the home equity line.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree.

**Prompt or skill:** Specs first, failing tests first, then the enum, migration, mapping, contract and web label.

**What it produced:** A `loan` account kind. Specs 001, 002, 010 and 015 (and the technical spec's table) say Plaid's `loan` type maps to it and that `credit` and `loan` are both liabilities, with spec 015 route row 12 worked by hand for a student loan. Migration `0015_loan_account_kind` adds the label after `credit`, and its downgrade maps loans back to `credit` and rebuilds the type. The web's kind labels moved to `lib/accounts.ts`, so the net worth card and the CSV import's account types read the same exhaustive map.

**What was wrong:** `sync/plaid/provider.py:account_kind` had `case "credit" | "loan": return AccountKind.CREDIT`, as spec 002 rule 4 said at the time. The totals were already right, because a loan was a liability either way. Only the kind, and so the label, was wrong. The recorded sandbox test even asserted `kinds["Plaid Mortgage"] is AccountKind.CREDIT`, so the tests had locked the label bug in.

**How it was caught:** On the production walkthrough's check-in screenshot. A scratch script linked the live sandbox bank and printed each account's Plaid type and mapped kind: all four loans came out as `credit`. After the fix, the same bank linked on the local e2e stack (real API, worker and Plaid sandbox) gives `GET /net-worth` with four `loan` rows on the liability side and the same totals production showed (assets 8,654,174, liabilities 16,370,589).

**Fix:** As above. Existing loan accounts stored as `credit` change on their item's next sync, because the upsert rewrites `kind`. The migration cannot tell a loan from a card, so it changes no rows. The live `plaid_sandbox` test now asserts the four sandbox loans arrive as `loan`.
## 2026-10-22: income below zero on a sandbox history

**Task:** The production walkthrough's Spending tiles read "Income -$5,845.78", the diagram "Spent beyond income -$7,535.41" and the check-in's "Take-home pay" the same negative figure. The Plaid sandbox books its GUSTO PAY payroll as money out (585,000) and the seed rules label it income; `calc/spending.py` netted the income bucket and flipped its sign.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Change spec 007 first so income counts money in only and an income-labeled outflow is ignored and reported; reproduce with a sandbox-shaped fixture; fix the calculator and whatever follows; gate on `make lint`, `make test` and `pnpm --dir web e2e`.

**What it produced:** Spec 007 rule 22a with two hand-worked examples (a small month and the sandbox's October), notes in specs 010 and 015; `CategorySum` with money out and money in as separate magnitudes, the SQL `FILTER` aggregates that feed it, and `income_outflows_ignored_cents` on the summary; `tests/support/sandbox_history.py`, which runs the recorded sandbox item through `PlaidProvider`, `run_sync` and the seed rules; route tests for `GET /spending/summary`, `GET /cashflow` and the check-in's take-home line; a web fixture of the API's sandbox month.

**What was wrong:**
- The income bucket was the negated net of every income row, so one income-labeled outflow could push it below zero, and `left_over_cents` and the shares inherited the error.
- Fixing that exposed a second bug: with income 4.22 and no stub, the diagram scaled 4.22 to 400 px and drew Savings about 94,800 px tall. Before, a negative income meant no scale at all, which hid it. `flowScale` now sizes the tallest node it draws to 400 px.

**How it was caught:** The walkthrough's screenshots. The reproduction synced the recorded sandbox responses through the real pipeline and seed rules and asked the route for October: income -584,578 and left over -753,541, the production figures to the cent. The diagram's scale came out of writing the screen test for the fixed numbers.

**Fix:** In the subagent's branch. The sandbox October now reads income 422, `income_outflows_ignored_cents` 585,000, `transfers_ignored_cents` 210,350 and left over -168,541; "Spent beyond income" still shows because that month really did spend 1,689.63 against 4.22 deposited.
## 2026-10-22: example figures that read as values on the decision cards

**Task:** The walkthrough's bug "Prefilled figures are values, not placeholders, on the decision cards": a new user's 401(k) plan details form showed "65,000.00" in Yearly salary and the emergency fund card "300.00" in Monthly transfer to savings, both as placeholders, so saving said to enter the number already on screen.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Fill each field with the API's value where confirmed data gives it without client arithmetic, else make the placeholder read as an example; failing tests first in the cards' tests; web only.

**What it produced:** `examplePlaceholder` ("for example 65,000.00") in `decision-format.ts`; `SALARY_EXAMPLE` and `BIRTH_YEAR_EXAMPLE` in `plan-details.ts` and `CONTRIBUTION_EXAMPLE` in `emergency-fund-format.ts`, each shared by its placeholder and its "like ..." error so the two cannot drift; the birth year field widened to fit its example. Tests: a new user with a confirmed stub and no profile salary (both fields empty, placeholders that `parseMoney` cannot read, the errors on save), and the emergency fund with no transfer typed.

**What was wrong:**
- The salary placeholder was a bare figure, and the e2e Acme stub (2,708.33 twice a month) implies almost exactly $65,000 a year, so on the walkthrough it looked like the stub's own salary already filled in.
- No field could be filled instead: `PayStubOut` has `gross_cents` and `pay_frequency` but no yearly salary, and `ProfileOut.salary_cents` is empty for a new user. Gross times pay periods is money math, which belongs in `api/calc/`, so the backlog's "save without retyping the salary" needs an API field first and was left for an API change. The monthly transfer has nothing to come from before the first save.
- The birth year's "1996" placeholder had the same fault and was fixed with them. The HSA field's "0.00" was kept: an empty HSA amount is read as $0, so that placeholder shows what empty means.

**How it was caught:** The production walkthrough; reproduced in the card tests with MSW, which failed on the bare placeholders before the change.

**Fix:** As above, then the API piece the first pass named, in a second round on the same branch: spec 005 rule 24a gives `PayStubOut` the computed field `annual_salary_cents` (`calc/pay_stub.py:annual_salary_cents`, gross times `calc.pay_dates.PERIODS`, exact, null without a frequency; `calc.pay_dates.frequency_named` reads the stored enum as the calculator's literal). The spec's example says 270,833 twice a month is 6,499,992 cents, not 65,000.00: nothing rounds it. The plan details form now starts a new user's salary from the newest stub's figure, as a value described by where it came from, so the Acme user saves without retyping; the "for example" placeholder stays for a stub with no pay schedule. A new `k401-results.json` case (made by the API's calculator) covers the card's first result on that salary.

**What was wrong in the second round:** Two concurrent worktrees shared `TEST_DATABASE_URL`, and another branch had already migrated it to a revision this branch does not have (`0015_loan_account_kind`), so every integration test failed in Alembic. This worktree's `.env` now points at its own database, `first_paycheck_test_salary`. Pydantic's `@computed_field` over `@property` fails mypy (`prop-decorator`); the decorator alone (pydantic applies the property) passes without a `type: ignore`.

**Time saved or lost:** Not measured.
## 2026-10-22: choosing the Plaid sandbox user on the sandbox link route

**Task:** `POST /sync/items` with `sandbox_institution_id` always linked Plaid's default `user_good`, although `PlaidClient.sandbox_public_token_create` already took a `username`. The plan wants a custom sandbox user for deterministic evals, so the route needed to name one.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec 002 rule 27 first, then failing route, validator and client tests, then the client, request model and route; extend the live `plaid_sandbox` test with `user_transactions_dynamic` and run it once against Plaid; let the e2e link helper take `E2E_PLAID_USERNAME`.

**What it produced:** `sandbox_username` and `sandbox_password` (a `SecretStr`) on `LinkItemRequest`, passed as `override_username` and `override_password`; a `password` keyword on the client; route tests for the options reaching the fake, the 422 cases and a 502 that never echoes or logs the password; a live test linking `user_transactions_dynamic`; `linkSandboxBank` adding the username to the button's request with `page.route`.

**What was wrong:**
- The brief's 64 KB limit was checked against Plaid before it was written into the spec. Plaid refuses any request body over 100,000 bytes, and a JSON configuration's quotes are escaped again inside the body, so 65,536 characters is about the most that fits. The repo's own `evals/fixtures/recurring/custom_user.json` is 91,747 characters even compact (a 105,049-byte request) and Plaid refuses it this way; it has to be loaded some other way, such as Sandbox Studio.
- `user_transactions_dynamic` names its accounts "Checking", "Credit card" and five loans, not "Plaid Checking", so the e2e helper's last check and the later specs' account names hold only for `user_good`. The helper now checks only that accounts appeared when a username is set, and `web/CLAUDE.md` says to run just the link step with another user.
- Spec 002's status line still said the live sandbox path had never run against Plaid; it had (the recorded fixtures and the loan fix). It now says when it last ran.

**How it was caught:** A scratch probe of `/sandbox/public_token/create` with the eval configuration, a 300,000-character password and malformed JSON (Plaid answers `INVALID_CREDENTIALS` without repeating the password); the live `plaid_sandbox` run; a local e2e stack run linking `user_transactions_dynamic` through the button, then reading its accounts from the database.

**Fix:** As above, in the subagent's branch.

**Time saved or lost:** Not measured.

## 2026-10-22: loan ledgers in the spending summary, and shares of a few cents of income

**Task:** Two walkthrough bugs on Plaid's `user_transactions_dynamic` user. `GET /spending/summary` read every account, so five loans' own ledgers ("Monthly payment" booked as money in, "Interest charged" as money out) drove the tiles, the diagram and the check-in's take-home and left-over lines (`uncategorized_cents` -5,498,010). With 12 cents of income the summary sent `essentials_pct` "304000.0" and the tiles printed it.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec 007 first (rule 21a: checking, savings and credit only, the rest reported as `ledger_rows_skipped`; rule 25: a share is null with no income or past 1,000.0), then specs 010 and 015; record the dynamic user and reproduce through the real pipeline; failing calculator, route and web tests; then the code and `make types`.

**What it produced:** A recording of the dynamic user (`api/tests/fixtures/plaid/recorded/dynamic`) that `tests/support/sandbox_history.py` replays through `run_sync` and the seed rules; `SPENDING_ACCOUNT_KINDS` and `LEDGER_ACCOUNT_KINDS` in the spending router with a test that every `AccountKind` is in exactly one; `ledger_rows_skipped` and `account_kinds_counted` on the summary; the share limit in `calc/spending.py`; "n/a, income too small to compare" on the tiles and the diagram's bucket details; a ledger note on Spending and the check-in.

**What was wrong:**
- The brief's share rule, "null when the share would exceed 1,000.0, a negative bucket still shown", would have kept the reproduction's `flexible_pct` of "-849825.0": the seed rules file the dynamic user's payroll under dining, so flexible is -1,019.79 against 12 cents of income. The rule as written limits the share's size, either sign; a refund-heavy month's -15.0 is still shown.
- The bug reports from production had loans driving take-home; the no-model reproduction left the loans' rows uncategorized instead, so take-home was unchanged there. The hand-worked loan month labels the loan's payment received `income`, as a model might, so the route and check-in tests fail on take-home (291,500 against 250,000) as production did.
- Found along the way: a null essentials share made the diagram's Essentials details fall through to the "Debt payments, fees, taxes and other spending" text; the summary card named every active account, loans included, as the accounts its totals covered; a category's popover listed rows the API had not counted.

**How it was caught:** The recording replayed under the old code gave exactly the production figures (`uncategorized_cents` -5,498,010, `essentials_pct` "304000.0"); the route test was written against those rows before the fix.

**Fix:** As above, in the subagent's branch. The dynamic October's expected figures depend on the seed rules, which another branch is changing at the same time (its payroll may become income); that test's numbers will move when the two meet.

**Time saved or lost:** Not measured.
## 2026-10-22: spending rules apply to money out only; seed rules for bank descriptors

**Task:** Two bugs from production with Plaid's `user_transactions_dynamic` sandbox user. The weekly paycheck `Sweetgreen inc payroll ppd id` (money in) was labeled `dining` by the seed prefix rule `sweetgreen`, because the categorizer never looked at the sign; and 256 of 316 rows were uncategorized with rules only, most of them the loans' own ledgers (`Monthly payment`, `Interest charged`).

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec 003 first (direction, a seed-only `contains` match for income and transfer, the descriptors), a reproduction over the recorded dynamic user, failing precedence, seed loader, job, gateway and migration tests, then the code; eval fixtures and baseline in their own commits.

**What it produced:** `RuleBook.match(merchant_norm, *, amount_cents)` that skips a spending rule for money in; `contains` rules below `prefix` (whole-token runs, money in only); the job labels each merchant and direction apart, sends the direction to the model (`categorize/v2`) and drops a spending answer for money in; a user's spending fix keeps its own row and relabels only money-out siblings; migration `0016_rule_match_contains` (enum label, a check that keeps `contains` to seed income and transfer rows, and clearing the rule and model labels the new rules forbid so the next sync relabels them); seed rows for the descriptors, with `interest` exact `fees` plus `contains` `income` so the word resolves by its sign. The dynamic user goes from 256 to 52 uncategorized rows, with the paychecks as income.

**What was wrong:**
- The first recording of the dynamic user had zero transactions: Plaid answered `HISTORICAL_UPDATE_COMPLETE` with an empty page once, and the recorder takes the first page that is not `NOT_READY`. A second run recorded 316 rows. The recorder does not yet retry an empty complete page.
- The brief called `Interest` money in; in the recording it is money out on the student loan (Plaid files it under bank fees), so an exact `interest -> income` rule would have made accrued interest income. The spec resolves it by sign instead.
- Making spending rules money-out only also stops rules from netting refunds: the recorded `user_good` October's United Airlines refund (-50,000) is now uncategorized, which changes spec 007's sandbox example (flexible 118,423, left over -218,541).

**How it was caught:** The reproduction test over the recorded rows; the full test run (three sandbox spending tests); reading the recorded rows by account and sign.

**Fix:** As above, in the subagent's branch.

**Time saved or lost:** Not measured.

**Revised before merge:** Making spending rules money-out only also stopped refunds from netting (the `user_good` October's United Airlines refund, -50,000, became uncategorized and changed spec 007's figures). The coordinator replaced it with direction-aware precedence: money out goes user exact, user prefix, seed exact, seed prefix; money in goes user exact, user prefix, seed contains, seed exact, seed prefix. The paycheck is still `income` (`payroll` beats the prefix `sweetgreen` for money in), the refund is `travel` again, the model may call money in a refund, and a user rule applies both ways. A failing precedence row (`united airlines`, -50,000 -> `travel`) reproduced it first; the migration test now runs the categorize rules pass after 0016 to show the cleared rows come back right.

## 2026-10-29 to 2026-10-31: the live model, and end-to-end passes on production with Claude in Chrome

**Task:** Turn on the Anthropic key in production, run the LLM eval suites live, and then test the deployed product end to end as a person would, signed in as the synthetic test user. Every finding was to be fixed.

**Tool:** Claude Code (Opus 5.5), driving Chrome through the Claude in Chrome extension against the production web app and API. Opus 5.5 subagents in their own worktrees wrote the fixes, and the main session reviewed each one before merging it.

**Prompt or skill:** "Test end to end with Claude in Chrome," and later, "make sure every button works." Each finding became a GitHub issue through `docs/backlog.yaml` and was fixed with a failing test first.

**What it produced:** Measured eval baselines from live runs (#123), with the first full run costing $0.77. Categorization moved to Sonnet 5.5 (#139), and the Decisions screen split into four steps, one per calculator (#151). Four passes on production found 25 issues between #132 and #184, and each was fixed.

**What was wrong:**
- The key was saved on Render as `ABTHROPIC_API_KEY`. Production started without a model, fell back to rules and manual entry as designed, and looked healthy. Production now refuses to start without the key (#133).
- Haiku 5.5 labeled Rocket Money, a $21.54 charge, as a savings transfer at 90% confidence, which raised the savings rate (#136).
- Twice, an explanation called a planned figure the one in effect. The 401(k) explanation said the chosen contribution rate was already in effect (#132), and the W-4 explanation said the new entries' $423.16 was withheld now, while the pay stub withholds $272.44 (#181). Both times, the explain context labeled the figure that way, so the model and the number checker both accepted it. Each fix gave the context the pay stub's figure and added an LLM judge, calibrated on labeled items, to the eval.
- The every-button passes found dead ends and stale states that unit tests had passed over: a paused goal that still said it was on pace (#166), a document that could never be read again after a fallback to manual entry (#163), and an Escape key that closed only some inline editors (#184).

**How it was caught:** The Chrome passes on production found every issue above, reading each screen's text against the numbers on the screens beside it. The live eval runs measured the baselines.

**Fix:** Each fix landed in its own PR with a failing test first, and each PR was reviewed and merged after CI passed.

**Time saved or lost:** Not measured.

## 2026-10-30: the W-4 explanation tells the stub's withholding from the entries' (issue 181)

**Task:** The e2e account's W-4 explanation (`explain/v2`) said "Your employer withholds $423.16 of federal income tax from each paycheck ... withholding is almost exactly matched", while its pay stub withholds $272.44 and the W-4 card says $3,918.70 is due if nothing changes. Issue 132's 401(k) bug, on the W-4.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec 008 rule 7b and spec 014 rule 19 first, a reproduction of the context and fallback for spec 014 example 11, failing calc, context, fallback, route and stale tests, then the code; a new eval suite with its own judge, measured live.

**What it produced:** `calc/pay_stub.py:withholding_on_schedule` and `stub_withholding` (entries, other, none); `calc/w4.py:at_withholding`, which `w4()` now uses for rule 10a too; `POST /explain` reads the newest stub once for the 401(k) rate and the federal withholding; W-4 facts that say whose each figure is, the stub's withholding and the balance due at it as facts, allowed numbers and fallback text (`fallback/v4`); `explain/v3` (v2 plus W-4 rules); `judge_withholding_claim/v1` and the `explain-w4` suite (12 decisions, 24 calibration items). Live: explain-w4 1.0 on all five metrics in three runs (22.82, 22.43, 21.39 cents); the 401(k) explain suite on v3 1.0 on all five (47.14 cents).

**What was wrong:**
- The root cause was in the context, not the model alone: the fact was labeled `Federal income tax withheld per paycheck`, the refund note said "more is withheld than the year's tax", and the fallback itself said "your employer withholds $423.16". No stub figure reached the model.
- A first scripted calibration test used a decision the judge scores, so the scripted judge was asked about a request it had no label for; the test now uses a decision it does not score.
- Two live runs started together hung for over 30 minutes in an SSL read at 1.3 s of CPU (probably the laptop sleeping; the 120 s request timeout did not fire). They were killed and rerun one at a time; their partial spend is not known, at most a few cents.

**How it was caught:** The production explanation (user report); the reproduction printed the old context and fallback; the integration tests through `POST /explain` with the fake model failed before the fix.

**Fix:** As above, in the subagent's branch.

**Time saved or lost:** Not measured.

## 2026-11-01: desktop only, and where issue 172 shows on desktop

**Task:** The product owner decided First Paycheck targets the desktop website only. Remove the Playwright phone project and its 64 baselines, the phone branches in the e2e specs and the alpha capture, and the side nav's disclosure under 780px (spec 018 rules 11-17), without changing a desktop pixel. Keep issue 172's fix (a step footer link lands at the top) and its e2e test, which ran only at 390x844.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec 018 first, then the unit tests (a failing "no button" test), then the code; the issue 172 test had to fail at a desktop width with the fix turned off before it could replace the phone one.

**What it produced:** The side nav as the plain list at every width (no disclosure, `pathname` prop, Escape handler or `setupStepsDone`); the smoke spec's Tab walk without the disclosure step; the issue 172 test in a 1280x650 window; the spec, guides and alpha document without phone widths. Every desktop baseline matched unchanged.

**What was wrong:**
- With the fix turned off, the issue 172 test passed at 1280x820 and 1280x600, so it caught nothing at desktop. A scan of window heights from 400 to 1100 at 1024, 1280 and 1440 wide found the bug only at 625 to 675px tall (5 to 65px down): the 401(k) step is about 690px tall while it loads, so only there does the clamp leave its top edge in view. The test now uses 650, and fails at 40px with the fix off. Because a drift in that loading height would make it pass with the fix gone, it also checks its precondition (coordinator review): an init script wraps `window.scrollTo`, and the landing's call must see the new page scrolled down with its top in view. Recording at `history.pushState` instead was tried first and was too early: React runs the router's insertion effect before it swaps the segment's DOM, so the old page was still there. At 1280x820 the test now fails on that check (offset 0 at the landing), not on the final scroll.
- The first commit swept in the 64 staged baseline deletions with the spec; the two local commits were redone before anything else was built on them.
- The real-API plan export failed locally because WeasyPrint could not load Homebrew's pango from this Python (SIP strips `DYLD_*` through `/bin/bash`); it passed with `DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib` set inside the run script. Not a product bug.

**How it was caught:** Running the test with `StepFooter`'s fix turned off before trusting it; `git show --stat` after the first commits.

**Fix:** As above, in the subagent's branch.

**Time saved or lost:** Not measured.

## 2026-11-01: the alpha demo recording, and a capture that works with the model live

**Task:** The alpha document needs a short demo and production screenshots taken now that production has a working model key. The October 22 capture assumed no model: it typed every pay stub field, reused whatever stub was waiting for review, and set roles on `user_good`'s account names, which the production e2e account (the dynamic sandbox user) does not have.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session (which took the production screenshots itself with Claude in Chrome).

**Prompt or skill:** Read the capture config and the real-API specs it reuses, then build a recording spec and verify both against the local real-API stack only (`scripts/e2e_stack.py` on its own database and ports, a production build of the web app pointed at it, a synthetic October CSV for transactions because the worktree has no Plaid keys), twice in a row over the same database.

**What it produced:** `capture-demo.spec.ts` and `support/demo.ts`: one 1280x720 `recordVideo` window from the saved session, a caption per scene and an animated pointer through Playwright 1.64's screencast overlays, the stub uploaded and read off camera, the 401(k) explanation written off camera while the recording shows the health plan and the W-4, then ffmpeg to H.264 (`+faststart`, CRF 24). Locally: about 95 seconds and 4 MB. From production on November 1: 111 seconds and 4.6 MB. `support/capture.ts` gained `uploadAcmeStub` (follows the new document by the id `POST /docs` returned, replacing a stub left waiting) and `confirmAcmeFields` (reads the proposal from the screen's own request, types only what is missing or wrong, confirms the rest at once), which `capture-setup.spec.ts` now uses too. The capture config skips the issue 172 test and documents the production commands, with and without the saved session.

**What was wrong:**
- The capture's `settled` waited a minute and failed on Spending: after a client-side navigation Next keeps the previous page in the DOM, hidden, and the Confirm screen's button was still `aria-busy` in it. It now counts busy regions on screen only.
- A third run in the same hour failed after two minutes waiting for the upload's response: the API's limit of 10 uploads an hour had answered 429, and the helper waited only for a successful one. It now fails at once with the status, the API's message and the minutes until the next hour. A full capture run makes two uploads (capture-setup and the demo).
- Clicking the 401(k) slider to focus it moved its thumb to the click point, so the saved rate was arbitrary (8%); it is focused, then moved from the keyboard.
- Each confirmed copy of the Acme stub is counted again: the local e2e user's October read "Gross pay, 5 stubs" with every pay date Oct 15. Every capture or demo run adds one more confirmed copy. Not changed here (it is a product question whether a second confirmed stub for the same employer and pay date should replace the first); the demo opens the Essentials popover rather than the gross pay one.
- On production, three more problems, each fixed by the main session:
  - The first run waited a minute on accounts and failed. The saved session had expired, so the page was the sign-in form, and the guard missed it twice over: it ran after the minute's wait, and its pattern `/\/setup\/link$/` matched `/sign-in?next=/setup/link`. It now opens the page first and compares the path, so an expired session fails at once and says to run the setup project.
  - With a fresh session, the accounts never finished loading. Render had put the API to sleep, and waking it took over 80 s, more than `openLink`'s 60 s. Its first wait, on the region's `aria-busy`, had never checked anything, because the region never sets it. It now makes one wait, on the loading rows, of 120 s.
  - The W-4 scene waited for "If you change nothing", which production never showed. The Acme stub is semimonthly and the account's plan details are biweekly, and the card makes that comparison only when the two share a pay schedule. The scene now shows the calculator's result, which every W-4 card has.

  Two more confirmed copies of the stub made October's cash flow read "Gross pay, 2 stubs" at $5,416.66 on production. That bug is now in the backlog.

**How it was caught:** The failing run's page snapshot and the busy element's HTML; frames pulled from the MP4 with ffmpeg and looked at.

**Fix:** As above.

## 2026-11-01: a second confirmed copy of a pay stub counted its pay twice (issue 190)

**Task:** On production, two confirmed copies of the synthetic Acme stub made October's Spending read "2 pay stubs" and "Gross pay, 2 stubs" at $5,416.66, with $595.52 federal tax; locally the e2e user reached "Gross pay, 5 stubs". Find every reader of confirmed stubs and make a stub confirmed twice count once.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Reproduce end to end on the local real-API stack first, decide the semantics in spec 005 (supersede, or refuse the confirm) before code, failing tests first, then the fix at the root cause.

**What it produced:** Spec 005 rules 22a-22e: two confirmed stubs are the same paycheck when the employer (compared without spacing or case), pay date and pay period all match; a newer confirm supersedes the current stub of the same paycheck and any current stub of a document it replaced, along the replace chain; nothing is deleted. Migration `0020_pay_stub_superseded_by` (`employer_key` generated column, `superseded_by_id` deferred same-user self reference, partial unique index `uq_pay_stubs_current_paycheck`, `UPDATE (superseded_by_id)` grant and the `pay_stubs_supersede_only` AFTER trigger, a backfill in confirm order). `db/pay_stubs.py` (`add_confirmed` with a per-user advisory lock, `current_pay_stubs`, `latest_pay_date`, `paid_between_count`) and every reader moved onto it: `GET /pay-stubs`, `newest_pay_stub` (explain and staleness), `GET /cashflow` and the check-in's cash flow, `paycheck_count`, the next pay date's anchor, `GET /plan` and its PDF, and the check-in facts. A boundary test that fails on any other query of `PayStub`. Integration tests per rule and per reader, a migration test, and a second test in `web/e2e/confirm.spec.ts`.

**What was wrong:**
- Refusing the duplicate confirm was considered and rejected: the document would sit in review until retention expired it, and a corrected copy (a typo fixed) could not be confirmed without Replace. Superseding keeps both rows on record and lets the newest confirm lead, like decision versions.
- Replace had the same bug in another form: a confirmed replacement with corrected dates was not "the same paycheck", so both counted. Rule 22b now also supersedes along the replace chain.
- The newest-stub readers looked correct with plain copies (both rows are identical), so their tests use a Replace that corrected a stub dated later (2026-10-31, 5% to the 401(k)); before the fix the plan, the explanation's rate, the check-in facts and the election check's due date all read the superseded stub.
- First trigger draft was BEFORE UPDATE comparing `to_jsonb(NEW)` with `to_jsonb(OLD)`; in a BEFORE trigger the generated columns of NEW are still null, so every legal supersede was refused. It is an AFTER trigger now.
- The backfill first ran after the deferred foreign key and trigger existed, and `CREATE INDEX` then failed on pending trigger events in the same transaction; the backfill now runs before both, and adding the foreign key validates its rows.
- The test database had already been migrated with the first trigger, and `upgrade head` was a no-op; the database had to be recreated to pick up the corrected revision.
- The boundary check first flagged a docstring naming ``pay_stubs``; it now looks for SQL that reads the table.
- A docstring change on `list_pay_stubs` changed `api/openapi.json`; `make types` regenerated it.

**How it was caught:** The production screens (user report); a Playwright reproduction on the local stack confirming the Acme PDF twice ("October 1 to 31 · 2 pay stubs", "Gross pay, 2 stubs $5,416.66", "Federal tax $595.52"); 19 new integration tests and the boundary test failing before the fix; the same reproduction after it ("1 pay stub", "Gross pay, 1 stub $2,708.33", "Federal tax $297.76").

**Fix:** As above, in the subagent's branch.

**Time saved or lost:** Not measured.

## 2026-11-01: the Why page, the plan and the app chrome in plain words (issues 204, 205, 209)

**Task:** Package E of the usability fixes. The Why page showed internals ("Explanation prompt explain/v2", "checked by plain code", a Retries tile) and turned its header into a large amber "Out of date" banner once a newer pay stub arrived; explanations ran to 225 words with cents on yearly amounts and quoted IRS passages in the body. The account menu drew Delete account like Sign out. The plan, side nav, sign-in, dev kit and the API's error messages used words a first-job employee would not.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The shared usability brief: spec first, a Playwright reproduction before each fix, a new prompt version (never an edit to a released one) with a live eval baseline, every changed string's tests and baselines updated.

**What it produced:** Spec 008 rule 19b's one calm note ("About this explanation": checked, written before a change with Write it again, or not written with Try again) replacing the status panel and the banner; `explain/v4` (two or three short paragraphs, at most 150 words, whole dollars at $100 and over except an amount per paycheck, no quoted passages, never mentions the calculator); `evals/suites/readability.py` with `concise` and `whole_dollars` over drafted final rows (rule 24f) in both explain suites; a `destructive` Button variant (the same one Package B added) for Delete account and its confirmation, behind a separator; plan figure labels in plain words and a `refund` figure kind ("$0.08 refund", "$3,918.70 due") in `GET /plan` and the PDF; "Why each decision" in the side nav; reworded sign-in, kit, sample screens and API error messages. Reproductions in `smoke.spec.ts` (issue 204, 205 and 209 tests) and `plan.spec.ts`.

**What was wrong:**
- The first `explain/v4` draft rounded every amount, including the per-paycheck ones a person checks against the stub; `whole_dollars` read 0.08 on the W-4 suite for drafts that were right to keep the cents. The prompt and the metric now exempt amounts a fact gives per paycheck.
- The second draft rounded $1,804.94 down to $1,804 and $2,360.08 up to $2,361, which the verifier rejected, so `first_try_verified` fell to 0.97 and 0.92. The prompt now spells out half-up rounding with worked amounts. Both drafts were before any release, so v4 was amended rather than versioned.
- On the final prompt the W-4 suite still keeps the cents on some yearly amounts (`whole_dollars` 0.58 and 0.75 in two runs); the verifier accepts both forms, so the lower run is the baseline rather than a third prompt revision.
- The account menu e2e test read the menu's Delete account color after clicking it, when the confirmation had already replaced the button, and timed out; it reads the color first.
- ESLint's status-color rule rejected `text-red-text` in the chrome test; the test compares the class string `buttonClasses` builds instead.
- Linux screenshot baselines were not regenerated: Docker Desktop stopped on an error dialog offering a factory reset, which was not taken.

**How it was caught:** Smoke reproductions failing (9 tests) and the real-stack plan test failing on "v2 · Saved" before the fixes; the eval runs' failure lines; the e2e run's timeout.

**Fix:** As above, in the subagent's branch. Live eval cost: 300.73 cents over five runs of the two suites (v3 before, three v4 drafts, one confirmation), each capped at 300.

## 2026-11-01: a first Plaid sync could finish with no transactions (issue 213)

**Task:** On PR 211's first CI run the e2e user's `sync.initial` succeeded two seconds after the link, with no retry, and every month showed no transactions, so `spending.spec.ts` failed with "No period in the picker has transactions". The alpha user's link in the same run waited out a not-ready retry and got its rows. Make the sync say what Plaid answered, reproduce against the real sandbox, and fix the root cause in the sync.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Confirm or refute the hypothesis (the first page came back empty under a status other than `NOT_READY`) against Plaid's documented semantics and the live sandbox, spec 002 first, failing tests first, and never let a genuinely empty account loop forever.

**What it produced:** A probe that linked `user_good` nine times and called `/transactions/sync` every 1.5 s. Every link started `NOT_READY` with an empty cursor; 8 of 9 then answered `INITIAL_UPDATE_COMPLETE` and often `HISTORICAL_UPDATE_COMPLETE` with no rows and `next_cursor: ""` for a few seconds before the rows came. Plaid documents the empty cursor as "transactions are not yet available"; the provider looked only at `NOT_READY`, so a sync in that window stored `""` as a finished first sync. A `user_custom` item with no transactions answered `HISTORICAL_UPDATE_COMPLETE` with an empty cursor for 75 s, twice, so the empty cursor alone cannot tell "not yet" from "never". Spec 002 rules 9a (an empty cursor raises `TransactionsNotReady`, whatever the status), 11a (`run_sync` retries 120 s while the item is under 5 minutes old, then syncs its accounts without transactions and leaves the cursor null; with rule 34's delays the fourth of five attempts is past the window) and 11b (a `transactions page` log line per page with its counts and Plaid's status, and a `transactions not available yet` line). Unit tests over every status and a recorded not-ready answer, pipeline tests for both sides of the window and the log lines, two live sandbox tests (`user_good` synced every second; the empty `user_custom` item), and the same readiness check in `scripts/record_plaid_fixtures.py`.

**What was wrong:**
- The first live reproduction attempt passed four times in a row: the existing sandbox test retried every 5 s, which usually skipped over the empty window. Syncing every second made it fail (`synced` with `added=0`) in 3 of 6 runs.
- Waiting for `HISTORICAL_UPDATE_COMPLETE` was considered and rejected: the sandbox reports it before the rows are queryable, and even with rows the first page held only the last 30 days in 5 of 6 links (the two months before arrived on the next call, sometimes under `HISTORICAL_UPDATE_COMPLETE`). The status decides nothing; it is logged.
- Retrying on every empty cursor would have killed the job of an account with no transactions after five attempts with nothing written, accounts included; the item-age window bounds it.
- The fixture recorder had the same bug (it waited only for `NOT_READY` to pass); its test checked file names only and passed with the bug, so it now checks the recorded cursor too.
- The pre-commit mypy hook refuses a commit whose tests import a name that does not exist yet, so the failing tests and the fix went in one commit; the failure before the fix was run and recorded instead.

**How it was caught:** The CI run's `api.log` (no retry for the e2e user) and page snapshot (eight accounts, $0.00 everywhere); the probe's JSON lines; the live sandbox test failing before the fix and passing 12 of 12 after it.

**Fix:** As above, in the subagent's branch.

## 2026-11-01: the decision steps' pay schedule, save words and plain language (issues 198, 203, 206, 207, 209)

**Task:** Usability fixes on the four decision steps and the plan details form: one pay schedule everywhere (the e2e account's stub said twice a month, 24 paychecks, while the plan details said every two weeks, 26), plain save words with one primary action, the W-4 behind one question, every health plan term explained, and the wording of every string the steps show, the API's calculator messages included.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The shared usability brief (spec first, failing tests first, reproduce the bug end to end, no-ai-slop wording for a 22-year-old in a first job, no version numbers in labels, one primary button per region).

**What it produced:** Spec 005 rule 25a and `api/app/pay_schedule.py`: the newest current stub's frequency when it prints one, else the profile's, returned as `Profile.pay_schedule` and used for the decision effects' next pay date; every card reads it, the plan details form shows the stub's schedule read-only and never copies it into the profile, and the emergency fund asks "How often are you paid?" when nothing states one. `decisionSaveState` words with no version (Save, Save changes, Saved; Not saved, Changes not saved, Saved Oct 17), the footer's next as a secondary button, the health usage as a what-if left out of the save comparison, a badge that holds while the plan table is open. The W-4's "Anything else on your W-4?" question (`hasMoreEntries`), its refund in words and the method as one sentence with Publication 15-T as a source link (and a `refund` figure kind on the Plan). `HEALTH_TERMS` in a `<details>` disclosure and the typed plan table's hints. A Playwright regression test in `web/e2e/decisions.spec.ts` that saves the profile at every two weeks under the semimonthly Acme stub.

**What was wrong:**
- The root cause of issue 198 was the plan details form, which copied the stub's frequency into the profile on save, and the client's `payFrequencyOf`, which read the profile first. The older stub-01 (biweekly) had seeded the profile; the Acme stub confirmed later never took effect. The e2e account's salary, $95,000.10, is stub-01's $3,653.85 times 26, saved by that same form: an entry, not a parse or display bug.
- Two API test helpers set the profile to biweekly under the semimonthly sample stub, which the old order hid; with the stub winning they failed until their stubs were made biweekly.
- A first cut of the W-4 test for "No clears the entries" expected a new request; the inputs went back to ones already cached, so there was none, which is the cache working.
- The emergency fund card repeated `FundResultRows` line for line; it now uses it, so the Why page and the card cannot drift.

**How it was caught:** The Playwright reproduction failing on "Per paycheck, 26 a year" before the fix; unit tests from the spec examples failing first; the W-4 and health card tests against the MSW handlers.

## 2026-11-01: check-in findings repeated after a newer copy of a pay stub, and one stub change read as six (issues 194, 202, 209)

**Task:** On production, November's check-in went from 7 findings to 13 after the Acme stub was confirmed again: six findings twice plus one, while the status line said "This page is up to date". One stub change also showed as six cards, each with a blue primary Done. Fix both and reword every check-in string for a first-job reader.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The shared usability brief: decide the model in spec 015 first, reproduce end to end and keep the reproduction as a Playwright regression, failing tests first, wording rules for every check-in string.

**What it produced:** Spec 015's paycheck id (the first copy of a paycheck along the supersede chain, `db/pay_stubs.py:paycheck_ids`), so `pay_change` and `election_mismatch` keys name the paycheck, not the row, and a newer copy updates the same finding in place. One `pay_change` per paycheck carries gross pay and every deduction line that moved (`deductions`); `deduction_change` is gone. Rule 10.4 retracts an unhandled `pay_change` about a stub that is no longer current. Migration `0021_paycheck_change` folds stored deduction changes into their pay change, merges the duplicates copies made (open or completed check-ins), and drops the label. `POST /check-ins`' status line now says what the run did from the job's `inserted` and `retracted` counts. The web shows one paycheck table per change, default-weight "Mark as done" and Dismiss, and new wording across the check-in screens, net worth and holdings. Unit, integration, migration, eval and e2e tests (`a pay stub confirmed again is still one paycheck change (issue 194)`).

**What was wrong:**
- Keys used the newest stub's row id, and rule 10.4 retracted only recurring findings, so every confirmed copy added a new set of pay findings and kept the old ones.
- The status line printed "up to date" for any refresh, whatever the run inserted.
- Ordering copies by `created_at` to find the first one failed in tests, where one transaction gives every row the same `now()`; the chain itself (the stub that superseded nothing) decides it, with `created_at, id` only to break the tie when one confirm superseded two stubs.
- The first migration test's pay change had no gross change, which the downgrade deletes by design; it now uses a raise.
- `Result.tuples()` is deprecated in SQLAlchemy 2.1 and the warning is an error under the test settings; the migration reads rows directly.

**How it was caught:** A Playwright reproduction on the local stack before the fix: "401(k) went from $0.00 to $108.33." twice, "0 of 5 handled", and "Checked again just now. This page is up to date."; the new tests failing with the fix reverted; the same Playwright test passing after it.

**Fix:** As above, in the subagent's branch.

## 2026-11-01: Link and Confirm usability fixes (issues 195, 196, 199, 205, 208, 209)

**Task:** From the usability pass: the Acme stub's "401(k) -" reached Confirm as "None, Not found on the document" with "$?" in the math notice and an error under the empty field before anything was typed (195); Link said "No documents yet" while the list loaded (196); every confirmed copy of a stub was badged "Confirmed" (199); the unlink confirmation made "Yes, unlink" primary and "Keep" grey (205); Sync now's result and a new upload's row showed far from the control pressed (208); Link and Confirm talked about pipelines, the AI, redaction and confidence scores, and a confirmed stub's page still read as a review (209).

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree (Package B of the usability pass), orchestrated from the main session.

**Prompt or skill:** The shared usability brief: spec first, failing tests first, each bug reproduced end to end on the local real-API stack and kept as a regression test, a released prompt never edited (a new version with a capped live eval run), and the no-ai-slop wording rules for every string on both screens.

**What it produced:** Spec 005 rule 1a (a dash, `--`, `0.00` or `$0` printed where a line's amount goes is 0 with that line as its source, not null) and prompt `extract_pay_stub/v2`; four new eval stubs (31-34) that print a deduction as a dash or 0.00; `DocumentOut.superseded` (spec 005 rule 22f, from `db/pay_stubs.py:superseded_documents`) and the Link badge "Replaced by a newer copy"; loading rows and read errors on the documents card, the Link footer and `/setup/confirm`; Sync now's outcome inside its institution's group and the upload control above the list; a `destructive` Button variant with Keep as the primary; and new words on both screens (the source pane is "Your pay stub" and counts hidden numbers, the badge reads "Check this" or "Read clearly", a confirmed stub is titled "Your pay stub is confirmed"). E2E regressions in `confirm.spec.ts` (Confirm all remaining alone, the 401(k) row at $0.00 with its line highlighted, the superseded copy on Link, the documents card while the list is held) and `link.spec.ts` (Sync now's status in the bank's group).

**What was wrong:**
- The dash was lost in the prompt, not in text extraction: v1 said "a dash or a blank where an amount would be is null", so the model obeyed it. A live run of v1 over the 34 stubs scored `document_accuracy` 0.9118 (stubs 31, 33 and 34 null; the `0.00` stub was already read as 0); v2 scored 1.0 in two runs, about 63 cents each, about 190 cents in all under the 300-cent cap.
- The FakeGateway fixture the e2e stack reads had the same null for the 401(k), so the fixture had to say what the real model now says, or the e2e test would have passed for the wrong reason.
- An empty field opened from Confirm showed "Enter an amount" at once because the reducer's toggle validated the empty draft; it now opens with no error and validates on save.
- The unit test for Keep's variant first compared full class strings and failed on tailwind-merge dropping a shared class; it compares only the classes a variant adds.
- `startSync` was referenced before its declaration in a render-time closure after moving the sync status; ESLint's react-hooks rule caught it.

**How it was caught:** Playwright on the local stack before the fix (the 401(k) row "None Not found on the document", "Check · 74%", the gate "...so the difference is $?."); the live eval run of v1; unit tests written first for each change.

**Fix:** As above, in the subagent's branch `fix/usability-link-confirm`.

## 2026-11-01: Spending showed two incomes, loan rows and loan interest, and ran eight screens (issues 200, 201, 209)

**Task:** From the November 1 usability pass on production (Plaid's dynamic sandbox user plus the Acme stub): the Income tile read $3,240.12 beside a diagram starting from $2,708.33 gross pay with nothing saying why; the transaction list held loan ledger rows the totals leave out, unmarked; a loan's "Interest" was a recurring charge beside Netflix; the page was 7.9 screens, 2,337 words and 66 controls; category names were cut off in their selects; and the copy spoke of rules, the AI and confidence scores.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree (package C of five), orchestrated from the main session.

**Prompt or skill:** The shared usability brief: reproduce end to end on the local stack first, spec, failing tests, then code; the no-ai-slop skill for every string on the screen.

**What it produced:** `api/db/accounts.py` holds `SPENDING_ACCOUNT_KINDS` and `LEDGER_ACCOUNT_KINDS` (moved from the spending router) with the join and predicate helpers, and three readers share it: the summary, recurring detection (spec 009 rule 1a, so a loan's monthly interest is no bill) and `GET /transactions?cash_accounts_only=true` (spec 003 rule 17), which the Spending list and the diagram's popovers now ask for; the popovers' client-side kind filter is gone. The diagram stacks every column from the top at a 240 px scale (spec 010 rule 5): 1,129 px became 707 px for the same month. The list opens on its newest 10 rows with a "Show all transactions" toggle, and its category column fits "Transfer between accounts". The income tile is "Income deposited" ("Pay and other income into your accounts"), and the diagram's lead says gross pay to take-home comes from the pay stub and spending from the deposits, with their amount. Source badges read "Known merchant", "Our guess", "Guess, check it" and "You"; a fix says "Saved. Wawa will be Dining from now on."; the three explainer paragraphs and the label counts are gone. Measured on the local stack with the same data: 7.26 screens, 2,339 words and 51 controls before; 3.24 screens, 704 words and 11 controls after, with the summary, diagram and recurring charges ending at 2.1 screens.

**What was wrong:**
- Reconciling the two incomes in the API (a "deposits without a stub" node worked out in `calc/cashflow.py`) was considered and left out: neither figure is wrong, since deposits can include paychecks with no confirmed stub and gross pay is before taxes, so the fix names them.
- Filtering loan rows in the client would have broken paging (165 of the dynamic user's 245 October rows are on loans), so the API filters them.
- The first try at splitting two commits staged both sets after a pre-commit reformat failed the first; the combined commit was reset and redone as two.
- The worktree's shell refuses `source`, `NODE_PATH` and compound commands, so the measurement script requires Playwright by absolute path and the stack's credentials went inline.
- Docker Desktop's engine did not start on this machine, so the Linux baselines were not regenerated.

**How it was caught:** A Playwright measurement of `/setup/spending` at 1456x802 on the local stack after linking `user_transactions_dynamic` and confirming the Acme stub (rows on the loans' masks ··3000 to ··7000, "Interest $111.47" under Recurring charges, a 1,378 px diagram card); the new `spending.spec.ts` test failing against the old API with "Expected value: ··5000"; a failing integration test per API rule.

**Fix:** As above, on `fix/usability-spending`.

**Time saved or lost:** Not measured.

## 2026-11-11: the plan PDF's words disagreed with the Plan page and with themselves (issue 239)

**Task:** From the November 9 production pass: the PDF printed "Not explained yet" under the emergency fund, which is never explained; "Saved so far 51.79%" in the decision and "Saved so far No linked account" in its goal; and "401(k) contribution" and "Form W-4" where the Plan page says "401(k) match" and "W-4, federal only".

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec first, reproduce on the local stack by exporting from the Plan screen, failing tests first; plain words a first-time employee can read.

**What it produced:** Spec 016 rule 11a, a table of what the PDF prints beside what the Plan page says. `export/html.py` takes the web's calculator names, the "Your paycheck" card's labels, the Plan page's explanation lines on page 1 and the Why page's notes on page 2, "Saved Oct 21, 2026" in place of "Version 2", "Still to decide" and "Next 90 days", no explanation line for an emergency fund, and no "Saved so far" row for a goal with no balance (as the Plan page). The emergency fund's plan figure became `inputs.current_balance_cents`, "Already saved when you decided", on both surfaces. `plan-pdf-words.test.ts` reads the API's HTML fixture so a rename on one side fails the web tests.

**What was wrong:**
- The two "Saved so far" were different numbers: the decision's `funded_pct` is the balance typed when the decision was saved, the goal's is the linked account's balance now, null without an account. The label, not the arithmetic, was the bug.
- The PDF had its own copies of every name (`CALCULATOR_TITLES`, the paycheck rows) and nothing tied them to the web, so the web's plain-language pass (PRs 211 to 216) never reached it.
- Printing a saved date made the byte-for-byte fixture depend on the day the suite runs: Postgres stamps `created_at` with the real start of the test transaction. The HTML tests set each decision's `created_at` to the plan user's `NOW` before rendering.

**How it was caught:** The tester's notes, then the local stack: `plan.spec.ts` exported the PDF from the Plan screen and its text, read back from `plan_exports` with pdfplumber, showed all three before the fix; the new HTML tests and the web cross-check failed first.

## 2026-11-11: cash withdrawals were counted as transfers, not spending (issue 250)

**Task:** An ATM withdrawal was "Transfer between accounts", so it was in no total and the month's left over was too high by the cash taken out. Decided November 10: cash withdrawn is spending, in a category named "Cash"; a transfer between the person's own accounts still is not.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The fix brief: spec first, the bug reproduced end to end on the local stack and kept as a Playwright test, failing unit and integration tests, earlier guesses relabeled through the categorize job's rules pass (PR 248), a new prompt version instead of an edited one, free evals only.

**What it produced:** Spec 003 rule 9d, spec 007 rule 20a and its cash example, spec 010 example D7 and a note in spec 009 rule 3. The `cash` category in `sync/categories.py` (bucket `flexible`), seven seed prefix rules on bank language (`atm withdrawal`, `atm withdraw`, `atm cash withdrawal`, `atm w d`, `cash withdrawal`, `withdrawal atm`, `non chase atm withdraw`) and two fee rules that outrank them (`atm withdrawal fee`, `cash withdrawal fee`), and `categorize/v4` (v3 with `cash` defined and ATM withdrawals out of `transfer`). On the web, "Cash" under Flexible, and the category select's groups now follow the API's buckets: "Transfer between accounts" alone under "Not spending", fees, taxes, debt payments and Other under "Other spending". Seven eval rows (ids 541-547) and the `categorization-rules` baseline at 0.7806 over 547 rows.

**What was wrong:**
- The cause was the prompt, not the rules: no seed rule named a withdrawal, and `categorize/v1` to `v3` all listed "ATM withdrawals" under `transfer`, so the model did as told. The recorded and live Plaid sandbox users (`user_good`, `user_transactions_dynamic`) have no ATM withdrawal, so the reproduction went through a CSV import.
- The e2e stack runs the fake model, which answers `other` for a merchant it does not know, so with the committed fixtures an imported withdrawal read "Other" and counted as spending: the bug did not show. For the reproduction only, the fake was told to answer `transfer` for `atm withdrawal main st`, as v3 instructs the live model; the new `import.spec.ts` test then failed with "Expected: cash, Received: transfer". The fixture change was not committed; the integration test scripts the same v3 answer with a `ScriptedLabeler`.
- `withdrawal` alone could not be a rule: the dynamic sandbox begins card purchases with it (`WITHDRAWAL DEBIT CARD CONSUMER DEBIT PULSZ`, `WITHDRAWAL 02178293119 POS POUR CHOICES`). Neither could `atm` or `atm cash`, which begin ATM deposits. `atm withdrawal` alone would also have taken `ATM WITHDRAWAL FEE` from `fees`, hence the longer fee rules.
- Adding a category broke the test that every categorize prompt names every category, since v1 to v3 cannot be edited; it now knows which categories came after each version.
- The category select filed Fees, Taxes, Debt payment and Other under "Not spending", though the left over counts them; fixed along the way.

**How it was caught:** The new Playwright test on the local stack before the fix, and a failing unit or integration test per rule.

**Fix:** As above, on `fix/cash-withdrawals`. Earlier `transfer` guesses for a descriptor the seed rules name become `cash` on the user's next categorize run (rule 7); a guess for any other descriptor keeps its label until the person fixes it, and a person's own label is never changed. Whether Sonnet on `categorize/v4` calls an unnamed withdrawal `cash` was not measured: no paid eval was run.

## 2026-11-11: Decision forms took out-of-range values and the plan table closed on a refusal (issues 228, 238)

**Task:** Edit plans on the health plan step took a deductible above the out-of-pocket maximum: the table closed, the comparison was replaced by an unnamed message and the choice was cleared, and an employer HSA of $99,999 went through. Elsewhere, essentials of `99999999999999` or `1,234.567` both read "Enter an amount above $0, like 1,823.25.", the 401(k) plan details saved a birth year of 2020, and W-4 Step 3 calculated 999,999.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec first, reproduce each bug end to end on the local stack and keep it as a Playwright regression, failing tests, then the root cause; validation in the API as a 422 with a clear message, mirrored by the form.

**What it produced:** Entry limits in `calc/types.py` (spec 007 rules 2a and 2b): an `EntryLimit` on each input's type (yearly amounts at most $10,000,000.00, monthly and per-paycheck ones at most $1,000,000.00, Step 3 at most $100,000.00, an employer HSA at most the year's self-only limit), whose sentence is the 422's message and whose maximum is in `openapi.json`. Stored decisions are read with `context=STORED`, which skips them, and an AST test holds every read to it. Every body 422 now carries `details.errors` with each problem's path. The health plan calculator's relation checks moved onto the fields and name the plan. `PUT /profile` takes birth years from 1900 to the current year less 14. On the web, `readAmount` gives one message per problem with the field's range (mirrored in `lib/entry-limits.ts`, read back from `openapi.json` by a test), and Compare these plans asks `POST /calc/health-plans` first through `useCalcCheck`, keeping the table open with each refusal beside its field.

**What was wrong:**
- The first `EntryLimit` built a `pydantic_core` schema, which `calc/` may not import; it now delegates to `AfterValidator`, and the HSA limit's located error passes plain dicts to `ValidationError.from_exception_data`.
- Some inputs within the old `Cents` bound overflowed a result's `Cents` and answered 500 (essentials of $1 billion times 12 months; a $1 billion Step 4(a)). The Hypothesis test "every input within the limits computes" now covers that.
- The e2e test first expected the out-of-pocket and HSA errors at once, but pydantic runs the HSA check over the whole body only after the plans' fields pass, so it now checks them one after the other.
- The MSW handler for `POST /calc/health-plans` did not refuse anything, so one existing card test, which edited a premium, now needed its case in `make-health-plans-results.py`.

**How it was caught:** The two new `decisions.spec.ts` tests failing on the local stack before the fix (the table closed with "A plan's deductible must not be more than its out-of-pocket maximum" and "Choose the plan you will enroll in to save."; the essentials description "Enter an amount above $0, like 1,823.25."); failing unit and integration tests per rule.

**Fix:** As above, on `fix/decision-form-validation`.

## 2026-11-11: "today" was the UTC day, not the person's (issue 232)

**Task:** In the evening in a US time zone the app already counted the next day: at 22:27 Pacific on November 9, Spending said "November 1 to 10", the plan "As of Nov 10, 2026" and "Through Feb 8, 2027", the PDF was named for November 10, and a check-in run that evening counted one day fewer to its dates. Every clock-derived date was `now.date()` on a UTC clock, and the web's period picker read `new Date().toISOString()`.

**Tool:** Claude Code, an Opus 5.5 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec first (`docs/specs/019-the-persons-day.md`), reproduce end to end in Playwright and keep it, failing unit, integration, migration and RLS tests, then the fix; the dev-writing skill for the PR body.

**What it produced:** `profiles.time_zone` (migration `0026_the_persons_day`), set from the browser's `Intl.DateTimeFormat().resolvedOptions().timeZone` by `TimeZoneSync` through `PUT /profile/time-zone`, validated against `zoneinfo` (the `tzdata` package), `America/New_York` when unset. `db/person_day.py` is the one answer to "what is today" (`PersonDay`, the `Day` route dependency, `person_day` for jobs). Every clock-derived date goes through it: the plan's `as_of` and window, `overdue` and `days_until`, the Spending and cash flow defaults, check-in periods, the scheduler's per-person month, recurring detection, a holding's fallback date, net worth's snapshot days, the PDF's date and file name, the birth year bound. `check_ins.as_of` is now stored by each run and backfilled from `last_run_at`; a PDF stores `prepared_on` in its job result, and an older export keeps its old name. The web's `useToday()` is `GET /profile`'s `today`; no request sends a "today". The LLM budget day, rate-limit hours and the `.ics` `DTSTAMP` stay UTC on purpose.

**What was wrong:**
- The stack's API, worker, Postgres and auth stand-in share the real clock, so the e2e test could not set the clock to the evening. It moves the browser's zone instead: Los Angeles before 06:00 UTC, Pago Pago before 10:00, else Kiritimati, so the browser's date differs from UTC's whenever it runs.
- The first repro run expected "This month's check-in is ready", but the stack's startup tick had already made the month's check-in; the assertion accepts either outcome.
- Defaulting to New York moved the day for existing tests whose clocks sat at midnight UTC; their clocks moved past Eastern midnight, each with a comment, rather than pinning the zone to UTC.
- Net worth picked the larger of two snapshots taken the same day; it now takes the newest (found while moving its dates to the person's day).
- Two Playwright runs and one `make test` timed out (15 smoke tests, then 6 `authenticated` tests whose pages never hydrated, and 10 web unit tests at the 5 s default) while the machine's load average was 13 to 16 on 10 cores, with Spotlight indexing and another worktree's Playwright run beside it. Each passed on a rerun with no change (the real-API projects with `--workers=2`, as CI runs them), and the visual baselines matched.
- `decisions.spec.ts` round-trips `GET /profile` into `PUT /profile` and failed on the two new read-only fields; the helper now leaves them out.

**How it was caught:** `persons-day.spec.ts` against the old code at 19:52 UTC (Kiritimati, November 12): Spending read "November 1 to 11" and "No transactions from November 1 to 11" beside a purchase dated the 12th, the plan was not "As of Nov 12, 2026", and the PDF was named `2026-11-11`.

**Fix:** As above, on `fix/the-persons-day`.

**Merge with the second wave (PRs 252, 253, 255):** those branches still dated by UTC. PR 255's birth-year bound (`latest_birth_year(now.year)`, a `field_error`) now counts from the person's year, on the API and in the plan details form (which read `new Date().getUTCFullYear()`); PR 252's "Saved Oct 21, 2026" on each PDF decision (`utc_day(created_at)`) became `PlanDecision.saved_on`, the person's day of the save, which the Plan page now prints too instead of `created_at` in the browser's zone, so the two agree. Two e2e helpers from those branches (`import.spec.ts`'s last day of last month, `decisions.spec.ts`'s latest birth year) used the UTC date and now use the browser's. A failing test came first for both behavior changes: on the API (`test_birth_year_bound_is_the_persons_year`, `test_a_decision_is_saved_on_the_persons_day`) and on the web (`Match401kCard`, `PlanScreen`).

**Time saved or lost:** Not measured.

## 2026-11-26: the API slept because GitHub ran the keep-alive cron a few times a day (issue 197)

**Task:** `keepalive.yml` asked GitHub Actions for a `/health` ping every 10 minutes; GitHub ran it three times in eight hours on November 1 and two to four times a day since, so Render Free spun the API down and a first visit waited 20 to 60 seconds.

**Tool:** Claude Code, a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Evaluate a long-running pinger job, staggered cron schedules, and a self-ping from the API; pick one, failing unit test first, document the external option.

**What it produced:** `app/keepalive.py`: a `Pinger` thread that `app.serve` runs beside the API and the worker, requesting `KEEPALIVE_URL` (the service's own public `/health`, set only in `render.yaml`) every 10 minutes with `http.client`; a failed request is a warning. The GitHub cron stays as the restarter for an instance that did sleep, now on two schedules off the top of the hour (`3-59/10`, `8-59/10`). `test_config.py` holds `render.yaml`'s `KEEPALIVE_URL` to the URL the cron pings.

**What was wrong:**
- `urllib.request.urlopen` with a non-literal URL is ruff S310, and the repo takes no suppressions, so the fetch uses `http.client` with the scheme restricted by the settings validator.
- The first ping waits one interval rather than firing at start, so a deploy whose API is still coming up is not logged as a failure.

**How it was caught:** `test_keepalive.py` and the new `test_serve.py` cases failing on import before the module existed; the Actions run history for the cadence.

**Fix:** As above, on `fix/keepalive-cadence`. Whether Render counts the self-request as inbound traffic can only be seen after deploy: a day of `/health` spot checks.

## 2026-11-26: failed and replaced document rows could not be removed, and one employer had two spellings (issue 264)

**Task:** Let a person remove a failed or superseded document's row from the Link list, stop superseded copies from crowding it, and show one employer one way when two confirms of it differ only in case ("Acme Corp" and "ACME CORP").

**Tool:** Claude Code, a Fable 5.1 subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec first (spec 005 rules 20a, 22j, 22k), a failing integration test for each part against the local Postgres, the RLS cross-user case, `make types`, then the web with its tests first; `make lint && make test` before the commit.

**What it produced:** `DELETE /docs/{id}` (`remove_document`): a `failed` document's row and blob are deleted; a confirmed copy a newer confirm superseded is retired as a Replace leaves one (`replaced_by_id` set to the superseding stub's document), so it leaves the list and its stub stays. `DocumentOut.can_remove` names the removable rows. Confirm stores an employer name as the person's earliest stub of that `employer_key` spelled it (`db/pay_stubs.py:known_employer_name`). On Link each removable row has Remove, named for its row, with no confirmation; superseded copies fold under "Show 2 earlier copies". Migration `0027_remove_documents`.

**What was wrong:**
- The brief expected no migration ("only if a column is needed"), but `0003_documents` granted `authenticated` SELECT, INSERT and UPDATE on `documents` and nothing more, so a DELETE under row-level security was impossible without a grant. The migration is one GRANT with a REVOKE downgrade.
- The brief leaned toward deleting the superseded `pay_stubs` row as a duplicate. Reading spec 005 rule 22b ("nothing is deleted"), the chain of `superseded_by_id` references (an older copy points at it, and the trigger refuses repointing), the profile's `salary_pay_stub_id` and the check-in's `paycheck_id` (the first copy of a paycheck, `db/pay_stubs.py:paycheck_ids`) showed a delete would rename findings and reopen the salary question. The copy's document is retired as replaced instead, which needs no grant on `pay_stubs`.
- Two integration tests assumed an order for rows made in one test transaction; Postgres stamps them with the same `now()`, so the order fell to random ids and one test failed only in the full run. A set comparison fixed it. A `manual_entry_required` fixture also needed a `status_reason` (the `ck_documents_status_reason_when_stuck` check).
- `confirm.spec.ts` read the replaced copy's badge straight from the list; with the copies folded it now opens "Show 1 earlier copy" first. That Playwright project needs the local API stack and was not run here.

**How it was caught:** The failing tests first (405 from the missing route; "ACME CORP" stored), then `make lint` (one mypy error in a test's kwargs type) and `make test`.

**Fix:** As above, on `fix/remove-document-rows`.

**Time saved or lost:** Not measured.

## 2026-11-26: the November hardening run: one subagent per issue, plan files before code, a review before each PR

**Task:** Take the open bug list from the November production passes (issues 225, 242, 257 to 272) plus the quality page, the report draft and the demo script to green pull requests in four days, as the second contributor, without pushing anything that had not been reviewed.

**Tool:** Claude Code (Fable 5.1), the coordinating session, with one subagent per issue.

**Prompt or skill:** For each issue: a plan file first (root cause, change, tests, verification, Playwright impact, PR title and body), kept outside the repository in `Issue-Plans/`; then the implementing subagent in its own git worktree off `main` at `a3946d5`, with its own Postgres database (`first_paycheck_test_<issue>`) so the API suites could run side by side; failing tests first in every code change; the gate (`make lint`, `make test` or the web gate) re-run by the coordinating session; each diff read against the plan file before anything was pushed.

**What it produced:** Twenty-seven plan files, twenty-one branches with one commit each (two or three where a Linux baseline or a CI fix followed), twenty PRs opened November 26 and 27 and seven more on November 29. `git merge-tree` over every pair of branches gave the conflict map and the merge order in `Issue-Plans/README.md`: six branches conflicted with nothing, five were the first of a conflicting pair, seven needed a rebase. Linux screenshot baselines were taken from CI's own artifacts, never from a Mac.

**What was wrong:**
- The first `make test` runs on every branch failed on one test, `test_free_suites_pass_against_the_committed_baseline`, which OCRs the pay stubs: the laptop has no tesseract. Filed as issue 272 and fixed by the eval-skip branch; until it merged every API branch's gate had to be read around that one failure.
- The `make test` gate stops at the first Python failure, so the web unit tests had to be run on their own in each worktree until #273 merged.
- Every local Playwright screenshot differed by exactly 3,505 pixels: Next 16.4.2's dev-tools badge, drawn because the pinned version sat in a security advisory. The subagents reported it, did not regenerate any darwin baseline, and the cause became issue 279.
- The subagents' plan files named branch commit hashes that stopped being true after the November 29 rebases; the status lines were updated, the hashes in the body were not.

**How it was caught:** The gate in each worktree, the pixel counts in the Playwright logs, and reading the plan files against `git log` four days later.

**Fix:** Issues 272 and 279, each with its own branch; the rest is process, recorded here.

**Time saved or lost:** Not measured. Twenty-one branches with their tests in four days by one person would not have happened by hand.

## 2026-11-26: the create-account page's tab said "Sign in" (issue 271)

**Task:** `/sign-in?mode=sign-up` shows the "Create an account" form while the browser tab reads "Sign in | First Paycheck".

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The plan file: failing test first, the title and the form heading from one string so they cannot drift again.

**What it produced:** `generateMetadata({ searchParams })` on the sign-in page, reading the mode through the form's own `parseSignInParams`; `SIGN_IN_TITLE` in a plain module (no `'use client'`) that both the server page and the client form import; `page.test.tsx` asserting the metadata title equals the rendered form's accessible name for both modes. PR #274, CI green on the first run, merged November 28.

**What was wrong:**
- The first attempt tried to export the titles from `AuthForm.tsx`; a server page importing a value from a client module gets a client reference, not the string, so the record moved to its own module.
- No e2e spec asserts the sign-up tab title, so the real browser's `<title>` is still covered by the unit test alone.

**How it was caught:** The test failed first with `generateMetadata is not a function`; the import problem showed in `tsc`.

**Fix:** As above, on `fix/sign-up-tab-title` (`04958c9`).

**Time saved or lost:** Not measured.

## 2026-11-26: the side navigation scrolled out of view on long pages (issue 262)

**Task:** On Spending, Plan and the check-in the side nav scrolled away with the page, so moving on meant scrolling back to the top.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The plan file: the smallest change that keeps the document flow, no JavaScript, tokens for the header height so Header and Shell cannot disagree.

**What it produced:** Two theme tokens (`--spacing-header: 51px`, `--spacing-nav-top`), `min-h-header` on the header, and a sticky box around the nav from the 780px breakpoint up, capped at the window's height and scrolling on its own in a short window, with 4px of room so the focus ring is not clipped by the overflow box. Tests on the classes and on the absence of any `overflow-` ancestor (jsdom has no layout); a Playwright Chromium script checked the sticky position at 1280x820, 1280x560 and 700x820. PR #275, CI green on the first run, merged November 28.

**What was wrong:**
- jsdom cannot see sticky positioning, so the unit tests assert class names; the behaviour itself was checked in a real browser and is not pinned by CI.
- The header's height is a minimum: if its chip row ever wraps, the nav will jump when it sticks. Recorded as a follow-up, not fixed.
- The local smoke run failed all 30 full-page baselines by 3,505 pixels, on pages with no side nav too: the Next dev-tools badge (issue 279), not the change.

**How it was caught:** Four tests red before the change; the Chromium script; the identical pixel count on every screen.

**Fix:** As above, on `fix/sticky-side-nav` (`ed383b8`).

**Time saved or lost:** Not measured.

## 2026-11-26: the Link screen's skeletons when the session read never answers, and the auth-lock guess ruled out (issue 225)

**Task:** Issue 225 was still open after PR 249 bounded every browser session read at 10 seconds: the production cause was never confirmed, and the e2e test covered `/plan` but not `/setup/link`, whose two skeletons the issue quotes.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Check the four candidates in the brief (timeout coverage, skeletons giving way, an actionable way out, the Supabase auth lock) against the code and a reproduction before changing anything.

**What it produced:** No source change. `session-read.test.tsx` renders the Link screen with the app's own `QueryClient` and a `getSession()` that never settles: both skeletons still there at 9,999 ms, gone at 10,000 ms with the card alerts, the notice and zero requests to `/accounts` or `/docs`. The auth lock is ruled out in writing: `@supabase/auth-js` 2.118.0 is lockless by default since 2.107.0 and the client passes no `lock` option. PR #276, CI green on the first run, merged November 28.

**What was wrong:**
- The brief's first instinct was a fix; reading `GoTrueClient.js` showed the behaviour the definition of done asks for was already on `main`, so the right change was a test and a closed question.
- The test could not live in the folder's `<Component>.test.tsx` files: `vi.mock` of the Supabase client is file-wide and would have changed every other Link test.
- Server-side `getUser()` and the sign-in requests had no timeout of their own; out of scope here, filed as issue 288.

**How it was caught:** The regression proof: with the `withTimeout` call in `auth-middleware.ts` removed the test fails in 90 ms on the skeleton still being on screen; restored, it passes.

**Fix:** The test only, on `fix/session-read-timeout` (`23509f6`); the PR body says what stays unconfirmed and closes the issue.

**Time saved or lost:** Not measured.

## 2026-11-26: "No role" and "Not used" read the same, and a loan got an empty picker (issues 242, 265)

**Task:** Each account's role select offered "No role" and "Not used" with nothing to tell them apart, and a loan got a select with only those two. The rest of issue 242 (per-charge button names, menu and dialog roles, per-account select names) was already on `main` from PRs 247 and 249.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Words from the specs, not invented; the client follows the API's `allowed_roles` table; failing tests first.

**What it produced:** `roleOptions` words the two "none" choices by what the kind feeds ("No role (counted in spending and net worth)", "Not used (left out of net worth)" for investment and retirement); a kind with no roles renders one checkbox named "Count Plaid Mortgage in net worth" with "Money owed, counted against net worth" beside it, sending exactly what the old picker sent. Spec 002 rules 31b and 31d. PR #277, merged by hkwan16 on November 28; closes both issues.

**What was wrong:**
- The first version replaced the loan's picker with plain text, which took away a real choice (leave the loan out of net worth) with no way back for a loan already marked not used. The checkbox version came after the test for the inactive words failed.
- With a space inside the visually hidden span the computed name was "Count Plaid Mortgagein net worth"; the spaces moved to the surrounding text.
- CI's first run failed `link-desktop-linux.png` and `account-desktop-linux.png` by 858 pixels each: the selects are wider for the longer option. Expected, and the only pixels that differed.

**How it was caught:** Six tests red before the change; the Testing Library name query; the CI diff images.

**Fix:** As above (`4f1af97`), then CI's own screenshots committed as the two Linux baselines in their own commit (`de5f5cd`).

**Time saved or lost:** Not measured.

## 2026-11-26: Spending tiles did not add up to "Left over", and the diagram's details disagreed with the table (issue 268)

**Task:** The four summary tiles stopped at savings while "Left over" also subtracted the Other bucket; the popover let the amounts behind it show through; "Scale: 1 px is about $17" was jargon; the popover's source words looked different from the table's.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** No client arithmetic (the API already sends `other_cents`); one set of words for the source badges; baselines only in their own commit after looking at the diff.

**What it produced:** A fifth "Other" tile over `summary.other_cents`; `SOURCE_TEXT` and `OTHER_BUCKET_TEXT` as the one set of words; an opaque popover (`bg-surface`, `shadow-pop`, no backdrop blur); the scale badge gone and `FlowScale` reduced to `pxPerCent`; spec 010 rule 5c. The "disagreement" the issue saw was two different transactions on either side of the 70% confidence rule, not two vocabularies. PR #278, merged November 28.

**What was wrong:**
- `spending.spec.ts` located the Other bucket with `getByRole('button', { name: /^Other \$/ })` inside the diagram's region, and on the sandbox month that matched two nodes: the Other bucket and the `other` category drawn under it, whose label is also "Other". The sample data has no other-category rows, so neither the smoke job nor the local run hit it; only "playwright against the API" did.
- The two Linux spending baselines changed as predicted (2475 to 2441 px tall; the popover 686 to 652 px).
- The darwin full-page baseline was left stale: regenerating it here would have baked in the Next dev-tools badge.

**How it was caught:** Seven unit tests red first; CI's strict-mode violation on the first run; the CI diff images.

**Fix:** Every node button carries `data-flow-node` with the API's node id and the spec finds each bucket by that id, then checks its name (`0b12f05`); CI's screenshots committed as the Linux baselines (`5f74ece`). Twelve of twelve checks on the re-run.

**Time saved or lost:** Not measured.

## 2026-11-26: the eval baseline test errored instead of skipping without tesseract (issue 272)

**Task:** `test_free_suites_pass_against_the_committed_baseline` runs the `free` alias, which since the extraction-smoke suite joined it OCRs 34 pay stubs; on a laptop without the `tesseract` binary it raised `TesseractNotFoundError` instead of skipping like every other OCR test, so `make test` was red on an otherwise set-up machine. Filed the same day as issue 272.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Two options in the brief: a shared pytest fixture, or the suite raising `SuiteUnavailable`. Pick one and say why.

**What it produced:** The `tesseract` fixture moved from `test_extraction_suites.py` into `evals/tests/conftest.py`, built on `tesseract_available` like the API's; the baseline test takes it. Skip locally with a reason, `pytest.fail("tesseract must be installed in CI")` under `CI`. 20 insertions, 12 deletions, three test files. PR #273, merged by hkwan16 on November 28.

**What was wrong:**
- Option two was rejected because `run.py` exits 2 on an unavailable suite and stops the run, which would have made `make eval` fail on the same laptop; that half of the problem became issue 280.
- The tesseract-present path of the fixture could not be run on this machine; it is the same `return` the removed fixture had, and CI installs the binary.
- The PR body was written with `Fixes #<n>` before the issue existed.

**How it was caught:** The same command before and after: `1 failed, 24 passed` became `24 passed, 1 skipped`; with `CI=1` the test errors with the fixture's message instead of skipping.

**Fix:** As above, on `fix/eval-skip-without-tesseract` (`fb18a4c`).

**Time saved or lost:** Not measured.

## 2026-11-26: Delete account sat one stray click from Sign out (issue 267)

**Task:** The account menu held Sign out and Delete account as two full-size buttons one above the other, so a pointer that slipped started a deletion.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Apart, and not one click away; keep every role right and the keyboard path as short as the mouse path; the dialog that asks to type `delete` stays the last gate.

**What it produced:** An "Account" `menuitem` with `aria-haspopup`, `aria-expanded` and `aria-controls` that unfolds a nested `role="menu"` holding Delete account as a small destructive button; click, Enter or ArrowRight unfolds it, ArrowLeft folds it, and it is folded again whenever the menu reopens. Three smoke tests rewritten; axe passes on the unfolded menu. PR #291, CI green on the first run, merged November 28.

**What was wrong:**
- Playwright's `name` is a substring match, so "Delete account" also matched "Account"; the Account locators needed `exact: true`.
- The arrow keys walk a flattened list (Sign out, Account, Delete account) rather than scoping Up and Down to the submenu as the APG menubar does; fine for a one-item section, recorded as a follow-up.
- The cached Playwright Chromium was build 1243 and Playwright 1.64.1 wanted 1248, so the smoke run needed `playwright install chromium` first; `next dev` also stopped once on the Next advisory.

**How it was caught:** 14 of 20 `UserMenu` tests red before the change; the Playwright strict-mode error on the first smoke run.

**Fix:** As above, on `fix/delete-account-apart` (`bc57ef2`).

**Time saved or lost:** Not measured.

## 2026-11-26: decision pages said "4 of 4 saved" while decisions needed review (issue 257)

**Task:** The chip beside "Decision 2 of 4" counted every item of `GET /decisions`, so a step read "4 of 4 saved" while its card said "Needs review" and the side nav ticked one of four. The Plan page already worded it right.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** One derivation that the chip, the card, the nav and the Plan badge all read, rather than a fourth copy of the review check; words, not pixels.

**What it produced:** `decisionProgress`, `needsReview`, `savedCountText` and `savedCountTone` in `lib/decisions.ts`; the chip reads "4 of 4 saved, 2 need review" (or "1 needs review"); `useSetupFacts` and `plan-format.ts` delegate to the same helpers. Spec 018 rule 5. PR #292, merged November 28.

**What was wrong:**
- The first commit rendered the chip as a plain string and lost the `tabular-nums` span the old chip's `Num` put around the saved count. CI's smoke job failed all five decisions baselines by exactly 136 pixels each. Locally the five darwin baselines were off by 3,678 to 3,703 pixels, the 3,505-pixel badge plus 173 to 198 pixels inside the chip's box.
- Nothing in the unit tests looked at how the chip rendered, only at what it said.

**How it was caught:** Seven tests red before the change; CI's 136 pixels; a raw crop of the chip's region (x 358 to 443, y 75 to 97) showing 505 to 625 differing pixels before the second commit and 0 after.

**Fix:** `SavedCountBadge` draws each count through `Num` again, the total as plain text as before, and its test asserts both the words and the one `.tabular-nums` span (`e1ef92a`). No baseline change; twelve of twelve checks on the re-run.

**Time saved or lost:** Not measured.

## 2026-11-26: the confirmed pay stub step was a dead end, and an old stub claimed the plan used it (issue 263)

**Task:** Once a stub was confirmed, `/setup/confirm` showed only a banner with no stub, no amounts and no link; every confirmed stub's page said "Your plan now uses the amounts you checked", the April one too, while the plan used the Oct 15 stub.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The client orders nothing and compares no dates: the plan's stub is whatever the API lists first (spec 016 rule 7 and spec 005 rule 24 give the same order).

**What it produced:** `planPayStub(stubs)` (the first of `GET /pay-stubs`), `payStubSubject` shared with the Link rows, the step showing "Your plan uses this pay stub: Acme Corp, paid Oct 15, 2026." with its values in the existing read-only card and a link to Link; an older paycheck's page says "Your plan uses a newer pay stub:" with a link to it. Spec 005 rule 22i. PR #294, CI green on the first run, merged November 28.

**What was wrong:**
- Two guards had to be added to keep the words honest while the list is pending or does not yet contain the page's stub (right after a confirm); without them the page would have named a stale "newer" stub for a moment.
- The sample client seeds `GET /pay-stubs` empty, so no smoke baseline covers the new card; the step itself has no sample screen.
- The spec file was not Prettier-formatted at HEAD and the web check covers only `web/`, so it was edited in place.

**How it was caught:** Six tests red first (two "is not a function", four missing texts); reading the MSW fixture.

**Fix:** As above, on `fix/confirmed-stub-step` (`0fce9b5`).

**Time saved or lost:** Not measured.

## 2026-11-26: check-in cash flow called extra saving "Over plan" and measured essentials against the emergency fund input (issue 269)

**Task:** Savings of $139.83 against a $100.00 plan read "Over plan", the same words as overspending, and Essentials was judged against `monthly_essentials_cents`, a figure the person entered to size a fund, not a spending target.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec 015 first; the API says what each side of the plan means, the client only words it; failing calc, route and Vitest tests.

**What it produced:** `plan_status` returns a directed status (`ahead` or `behind` on savings and the 401(k), `over` or `under` on the health premium, `on_plan` within the tolerance) from `PLAN_DIRECTIONS` in `calc/cashflow.py`; the essentials line has no plan; the web's per-line side table is gone. `make types` adds the two enum values. PR #295, merged November 28.

**What was wrong:**
- The tone was already right on the web (`NEEDS_A_LOOK` knew saving more was good); only the word was wrong, which is why a client-side table had hidden the API's missing distinction.
- The target was dropped, not kept with a caption: a caption would still have drawn a bar and a signed difference against a number the person never chose.
- CI's first run failed the two check-in Linux baselines by about 12,500 pixels each: the Essentials row lost its bar, badge and difference, and the 401(k) badge reads "Behind plan". The diff images showed only the cash flow card.

**How it was caught:** One collection error and two failures in the API tests, five Vitest failures, all before the change; the Hypothesis symmetry test over both directions; the CI diff images.

**Fix:** As above (`0c55fe8`), then CI's screenshots as the Linux baselines (`8e3c1d2`).

**Time saved or lost:** Not measured.

## 2026-11-26: test counts, coverage and the eval scorecard on one page

**Task:** The rubric asks the project to document coverage and evaluate against the success metrics. Nothing in the repo stated a coverage number, and nothing compared `evals/baseline.json` with the nine targets in the technical spec's section 5; the web app had no coverage provider at all.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Measure, do not estimate: every number with the command that produced it and the commit it was taken at.

**What it produced:** `docs/quality.md` (test layers with counts, API 98% and web 97.57% statement coverage with the uncovered modules named, a nine-row scorecard with seven targets met and two not measured, how to reproduce); `@vitest/coverage-v8` and a `test:coverage` script; `make coverage`; one line in the root `CLAUDE.md`. PR #296, merged November 28.

**What was wrong:**
- CI's `api-test` job failed on `test_cursor_rule_body_is_the_root_claude_md`: the root `CLAUDE.md` gained the `make coverage` line and `.cursor/rules/first-paycheck.mdc` must carry the same text after its front matter. The subagent did not know the mirror existed.
- The Playwright counts (19 spec files, 133 test blocks, 68 screenshots) are static counts; the e2e projects were not run.
- The recurring target is met on two cases (recall 21 of 22), which is thin, and two LLM baselines are stale against `categorize/v4` and the current explain fixtures; the page says so.

**How it was caught:** The mirror test in CI on the first run; the rest by reading the numbers against `evals/CLAUDE.md`.

**Fix:** The same line in the cursor rule (`b45dc3a`); twelve of twelve checks on the re-run.

**Time saved or lost:** Not measured.

## 2026-11-26: Mockup B's Spending page kept four tiles and the scale badge (issue 287)

**Task:** After issue 268 the product shows five tiles and no scale badge; `docs/mockup/Spending.dc.html` still drew four and the badge. The issue allowed either editing the mockup or recording in the README that the product is the reference for this card.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Decide which outcome and say why before touching a file.

**What it produced:** A "Divergences from the product" section in `docs/mockup/README.md` with a two-row table (the tiles, the cash-flow card), and a pointer in the intro. The artboards are untouched: the README says they are verbatim copies of a live Design artifact, and `Spending.dc.html` is a `{{...}}` template whose tile values are computed by a script that is not in the folder, so a fifth tile would have been a dead literal beside four live bindings. PR #297, merged November 28.

**What was wrong:**
- The pre-commit hooks were not installed in that worktree, so the commit ran none; the em-dash script and a grep were run by hand instead.
- A reader clicking through the live artifact still sees four tiles; the README is the only thing that says the product is the reference.

**How it was caught:** Reading the diff line by line (10 insertions, 1 changed line) and the HTML's bindings.

**Fix:** As above, on `docs/mockup-spending-tiles` (`941dc2c`).

**Time saved or lost:** Not measured.

## 2026-11-26: `make eval` without tesseract died with a traceback (issue 280)

**Task:** The runner side of the tesseract problem: `make eval` ran four suites, then `extraction-smoke` raised `TesseractNotFoundError` from inside pytesseract, and `recurring`, which comes after it, never ran. The issue also asked for a decision on whether a free suite that cannot run exits 2, like an LLM suite without a key, or is reported and skipped.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** One rule for every suite that cannot run here, free or LLM, recorded in `evals/CLAUDE.md`; failing tests first.

**What it produced:** `Suite.missing_requirement`, a hook returning one plain sentence; `extraction-smoke` returns "tesseract is not installed; extraction-smoke needs it (brew install tesseract on macOS, apt-get install tesseract-ocr on Debian)". An unavailable suite is one line, the run goes on, the report lists it under `unavailable`; exit 2 when it was asked for by name or `CI` is set, else the exit code of the suites that ran. Six new tests. PR #298, merged November 28.

**What was wrong:**
- The old rule stopped the whole run at the first unavailable suite, so `--suite all` without a key ran nothing, since `benefits-extraction` is first in the registry; the new rule changed LLM suites' behaviour too, on purpose.
- `evals/nightly.py` renders `stopped` but not `unavailable`, so a suite that could not run is absent from the nightly table; recorded, not fixed.
- The tesseract-present path could not be run on this machine.

**How it was caught:** All six tests failed first with `'Suite' object has no attribute 'missing_requirement'`; `git merge-tree` against the eval-skip branch exits 0, so the two did not collide.

**Fix:** As above, on `fix/eval-missing-tesseract-message` (`bcb758a`).

**Time saved or lost:** Not measured.

## 2026-11-26: a goal funded 99.6% would read "100% of the target" (issue 285)

**Task:** Once the funded share is shown as a whole percent (issue 270), half-up rounding turns `"99.60"` into "100% of the target" on a card whose "Still to save" row is $21.88.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** A formatting choice for this one figure, nothing in the client decides by it; tests at 99.4%, 99.6% and 100% from results the API's own calculator produced.

**What it produced:** `formatFundedShare` in `lib/money.ts`: a whole percent that rounds down, "100%" only at the API's own `"100.00"`; used by `FundResultRows`, the card's bar, `EmergencyGoal` and the plan's `GoalsCard`. Two new fixture cases (balances of 543,693 and 544,787 cents against the 546,975-cent target) regenerated with the API's calculator. PR #299, merged November 28.

**What was wrong:**
- An API edge the fix cannot close: a balance one cent short rounds half up to `funded_pct` `"100.00"` with `shortfall_cents` 1 and `funded` false, so no client rounding can tell it from reached. Recorded as a follow-up for the API.
- CI's first run failed the three predicted smoke baselines: `decisions-emergency-fund` by 242 pixels, `plan` by 340, `why-emergency-fund` by 66 ("39.12%" is now "39%").
- Issue 270's branch moves the same figure with `formatPct`; the plan file carries the merge instruction for whichever lands second.

**How it was caught:** Fourteen assertions red before the helper existed; the CI diffs.

**Fix:** As above (`5140773`), then CI's screenshots as the Linux baselines (`0625169`).

**Time saved or lost:** Not measured.

## 2026-11-26: a non-2xx answer with no body read as success (issue 289)

**Task:** `openapi-react-query`'s `queryFn` throws only when the parsed `error` is truthy; `openapi-fetch` gives `undefined` for a non-ok response with `Content-Length: 0` and `''` for one with no length header, both falsy, so a proxy's bare 502 resolved as success with `undefined` data and a screen rendered an empty state. Never seen in production (Render's 502 pages have bodies), but nothing guarded it.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Throw for any `!response.ok` whose body is not the API's `{ error: { code, message } }` shape, and for nothing else; a unit test for an empty-body 502.

**What it produced:** `answer-middleware.ts`: `NoApiAnswer` (an `ApiError` with the status and no code) and an `onResponse` middleware registered before the auth middleware, because `openapi-fetch` runs `onResponse` in reverse order of `use()`, so a bodiless 401 is still refreshed and retried before the guard judges the answer. `download.ts` keeps the status instead of reporting 0. PR #300, merged November 28.

**What was wrong:**
- The registration order is load-bearing and nothing but a comment and a test (`access-1` then `access-2` on a bodiless 401) holds it.
- `tokens.test.ts` reads `#258` in a comment as a hex color, so the comment had to say "issue 258".
- `apiErrorMessage` still reads FastAPI's bare `{ detail: [...] }` shape, which this guard now turns into `NoApiAnswer` first; dead code, left for a follow-up.

**How it was caught:** Two test files failed to resolve the module before it existed; the tokens test failed once on the comment.

**Fix:** As above, on `fix/api-client-non-2xx` (`f543b9b`). It composes with issue 258's `isUnanswered` without a shared line.

**Time saved or lost:** Not measured.

## 2026-11-26: the final report draft

**Task:** The December 10 deliverable is a 4+ page technical and business report with a Business Context and Requirements Brief and lessons learned. Put the Markdown source in the repo so the submitted PDF and the repository match.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Every number from a file in the repo or a GitHub query run that day; five "Prompt or skill" lines quoted verbatim from this log with what changed; HTML comments where a fact must be confirmed by a person.

**What it produced:** `docs/final/report.md` (5,644 words, 4,260 of prose, eight sections in the course outline's order), `docs/final/README.md`, a README docs-table row. GitHub read-only on November 26: 63 PRs (50 merged, 0 reviews on the merged ones), 233 issues, no branch protection. PR #301, merged November 29.

**What was wrong:**
- The brief said 38 log entries and about 1,965 web tests; `grep -c "^## 2026" docs/ai-log.md` gave 36 and `docs/quality.md` measured 1,963, and the draft uses the measured figures.
- The brief named three production passes; the issue creation dates show four (the November 1 usability pass, 16 issues), so the draft says four and 79 issues.
- The brief attributed a "tone change" catch on the issue 257 chip to the coordinating review; the plan file records a 136-pixel CI catch from a lost `tabular-nums` span and says nothing about a tone. The draft kept the brief's wording with a note to confirm it.
- The prose is above the 2,500 to 3,500 word aim, in the section with the five prompts.
- Once merged on November 29 the report still described every PR as open; its process section and PR table need a follow-up commit.

**How it was caught:** Counting against the files named; `git log`; reading the report on `main` after the merges.

**Fix:** The draft on `docs/final-report` (`f244e5b`); `main` merged into it twice (`a8d7b59`, `2e6d8c8`) to keep the README docs rows beside #296's and #302's.

**Time saved or lost:** Not measured.

## 2026-11-27: the demo day script and slide outline

**Task:** A 5 to 8 minute presentation in the handout's four parts, graded by the teaching team as they circulate. The deck and the words should come from the repository and match the final report.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The talk track with a 7-minute budget and a 5-minute cut per part, the click path on production with what to notice at each step, an "if something breaks" table, eight slides with speaker notes; every number from the report draft.

**What it produced:** `docs/demo/script.md` (2,963 words) and `docs/demo/slides.md` (1,365 words), a three-line README and a README docs-table row. A table of the four click-path steps that depended on then-open PRs (#278, #292, #295, #291) with live and fallback wording. PR #302, merged November 28.

**What was wrong:**
- The script quotes "25 of 25 numbers and 3 of 3 citations" from the alpha's `09-why-verified.jpg`; the Why page on `main` shows a sentence, not a count, so it must be said as a fact about the alpha or dropped.
- The script does not know the room, the table layout or whether a screen is available; the 125% zoom assumes our own laptop.
- The README row landed at the same place as #296's and #301's rows, so the PR turned CONFLICTING once #296 merged and `main` had to be merged into the branch (`da6f6d9`), keeping every row.

**How it was caught:** Reading the current Why screen's wording; GitHub's mergeability check after #296 landed.

**Fix:** As above, on `docs/demo-script` (`70494ed`); the fallback column comes out of the table for each PR that merged.

**Time saved or lost:** Not measured.

## 2026-11-27: server-side session reads and sign-in requests had no timeout (issue 288)

**Task:** Issue 225 bounded the browser's session reads. The server-side `getUser()` (the `(app)` guard, `HeaderAccount`, `/`), `exchangeCodeForSession` in the callback and the form's three Auth calls had none, so an Auth that never answered left a blank main column or a button busy forever. Never observed in production.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Decide first what a timed-out `getUser()` should do; the proxy has already verified the JWT, so rendering is defensible and redirecting to sign-in is not.

**What it produced:** `AUTH_TIMEOUT_MS` (10 s) around every Auth call; the proxy sets `x-first-paycheck-user` from the claims it verified (ASCII JSON) or deletes whatever the browser sent, and `getCurrentUser()` reads it only in the catch path after a timeout, with one warning; a hung exchange redirects to `/sign-in?error=link`; a hung sign-in ends in the form's network sentence with the buttons free. Tests with fake timers at 9,999 and 10,000 ms. PR #303, merged November 29.

**What was wrong:**
- A local `getClaims()` re-verification looked like a safer fallback but is not: auth-js caches the JWKS per runtime for 10 minutes, the proxy and the Server Components are separate instances, so a cold cache means another wait on the same unresponsive Auth.
- A header value cannot carry characters above U+00FF, so the encoder escapes every non-ASCII character; the first test with an emoji in the name showed it.
- The e2e Auth stand-in has no `getUser` or exchange fault, so a live Auth that hangs was not run.

**How it was caught:** Tests red first (two modules missing, `authErrorMessage` returning the generic sentence); reading auth-js.

**Fix:** As above, on `fix/server-side-session-timeouts` (`b65a9e6`), with the design point left for hkwan16 to confirm on review.

**Time saved or lost:** Not measured.

## 2026-11-27: Next 16.4.2's advisory stopped `next dev` and drew a badge into every screenshot (issue 279)

**Task:** Every subagent on November 26 reported the same two things: `next dev` exited on its first start with an upgrade reminder (killing Playwright's web server once per run), and every local full-page baseline differed by exactly 3,505 pixels.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Find the mechanism in Next's own code before changing a dependency; no baseline regenerated.

**What it produced:** The mechanism, read from `server/lib/router-server.js`: on every dev start Next queries npm's advisory endpoint when `experimental.agentUpgrade` is its default; under a coding agent (`CLAUDECODE` in the environment, inherited by Playwright's web server) it prints the reminder and exits 1 with a five-minute retry receipt, and it sends `hasVulnerabilityInsight: true` over the HMR socket, which draws the "1 Insight" badge that `devIndicators: false` does not hide. Seven moderate advisories cover `>=16.0.0 <=16.4.4`. Next and `eslint-config-next` pinned to 16.4.6; `agentUpgrade: false` under the `e2e` feature flag only, so `pnpm dev` keeps the check. PR #304, merged by hkwan16 on November 28.

**What was wrong:**
- Masking the corner in the smoke spec was rejected: `mask` paints a box into the screenshot, which would have meant regenerating every baseline.
- The gate was checked on the still-vulnerable 16.4.2 as well: with the new config and the agent environment present, Playwright's first `next dev` start survived and the sign-in baseline passed.
- The real-API projects were not run; nothing in the change touches them.

**How it was caught:** `pnpm e2e --project desktop` before (30 failed, every one by 3,505 pixels) and after (143 passed, 0 failed); a fresh `next dev` under the agent environment with the retry cache removed.

**Fix:** Two commits on `fix/next-advisory-dev-indicator` (`4cea854`, `a1faa2e`). #296, the one open PR touching `package.json`, was merged on top locally and `pnpm install --frozen-lockfile` stayed clean.

**Time saved or lost:** Not measured.

## 2026-11-28: the local stack on every PR, and twenty merges in batches

**Task:** hkwan16 merged #304, #273 and #277 on November 28 and said the rest could go in. The other seventeen were the user's to merge, in the order the rebase map gives, with a way to see each change working before pressing the button.

**Tool:** Claude Code (Fable 5.1), the coordinating session.

**Prompt or skill:** Write down how to run any branch with no secrets (`scripts.e2e_stack up`: a fresh migrated Postgres, the Auth stand-in with synthetic users, the real API and worker with `LLM_FAKE=true`), and add a "Verify by eye" block to every plan file: where to look, what you should see, the command that proves it, then the merge command.

**What it produced:** `Plan.md` section 4b (the stack, tested that day, with the CSV, pay stub and decision steps that build a person's data from the repo's synthetic fixtures) and section 11a (the per-PR procedure); the blocks in all twenty-seven plan files. The merges, run by the coordinating session with `gh pr merge --merge` on the user's instruction ("merge the ones you know will not cause problems first", then "Hayden said we can merge all of them"), in batches with `main`'s CI, web and e2e checked green between them: #274, #275, #276, #278; #291 to #295; #296 to #300; #302. `main` stayed green after every batch.

**What was wrong:**
- #302 and #301 each add a README docs-table row at the same place as #296, so GitHub reported both CONFLICTING once #296 landed. `main` was merged into each branch keeping every row (`da6f6d9`, `a8d7b59`, `2e6d8c8`), no force push, and #302 merged after its checks passed again; #303 and #301 followed on the morning of November 29.
- The plan PDF needs pango, which the laptop lacks, so on the stack the export job fails and the page says so; harmless for review but not a full check of the Plan page.
- Twenty PRs merged with zero formal reviews; the report's process section had said cross-review would start on November 26.

**How it was caught:** GitHub's mergeability check after each batch; the stack's own log.

**Fix:** The merge commits above; the report's follow-up is still owed.

**Time saved or lost:** Not measured.

## 2026-11-29: seven branches rebased on `main` and opened as PRs 312 to 318 (issues 258, 261, 259, 260, 264, 266, 270)

**Task:** The seven branches that conflicted with a merged partner (`web/CLAUDE.md`, `hooks/setup.ts`, `DecisionStepScreen.test.tsx`, spec 015, spec 005, `lib/documents.test.ts`, `DecisionStepScreen.tsx`) had waited since November 26. With every partner on `main` at `5bb8c9a`, rebase each, re-run the gate, push and open the PR, in the order #258, #261, #259, #260, #264, #266, #270.

**Tool:** Claude Code (Fable 5.1), the coordinating session.

**Prompt or skill:** Resolve each conflict by keeping both sides where both are true; where `main` has a helper the branch reimplemented, use `main`'s; renumbered spec rules follow the merged branch's numbering.

**What it produced:** Seven PRs, gates green, reviewer hkwan16. #312 (#258): one conflict, the `UserMenu` paragraph of `web/CLAUDE.md`, now holding both the Account submenu and the two notices. #313 (#261): `useSetupReads` takes its settled calculators from #257's `decisionProgress(...).settled`. #314 (#259): the import block of the step test. #315 (#260): spec 015's status line. #316 (#264): spec 005 rule 22i is #263's on `main`, so this branch's rules became 22j and 22k, renumbered in 29 lines across 18 files including the migration docstring, `openapi.json` and `schema.d.ts`; `make types` shows no drift. #317 (#266): clean rebase, still `0027_explain_write_job`; it is renumbered to 0028 after #316 merges. #318 (#270): spec 005 and 018, `DecisionStepScreen.tsx` on `decisionProgress`, and four files where `main`'s `formatFundedShare` (#285) replaces the branch's `formatPct` for "of the target".

**What was wrong:**
- Running the seven suites at once gave three load-flakes that passed alone: `CheckInScreen.test.tsx` on #312, `session-read.test.tsx` on #314, and a Hypothesis health-check in `test_k401_properties.py` on #315, which passes three times alone and twice on `main`.
- #318's rebase left one unused import, found by `make lint` and removed before the push.
- #313's first CI run failed `auth.spec.ts` with a strict-mode violation: `getByText('Sample data')` resolved two chips, because `/` now renders a page of its own with the header and, during the home screen's `router.replace`, Next keeps the route being left in the DOM for a moment, hidden, so a text locator saw both headers while only one is in an accessible `banner`.
- #317's first run differed on six Why baselines (205 to 381 pixels: the "Update the Health plan explanation" button, the "All saved decisions" link) and #318's on five decision-step baselines and `why-fallback` (80 to 6,426 pixels: the 401(k) card's two per-paycheck rows, the footer labels, the W-4 headline). Both predicted. CI's expected files were byte-identical to the committed baselines.
- `why-fallback-desktop-linux.png` changes on both #317 and #318; whichever merges second regenerates that one from its next CI run.

**How it was caught:** `make lint`, the seven parallel `make test` runs and their reruns alone; CI's first run on each PR.

**Fix:** The chip read from `getByRole('banner')`, the pattern `not-found.spec.ts` already used (`650ff80`); CI's own `*-actual.png` committed as the Linux baselines on #317 (`bbe934a`: `why`, `why-emergency-fund`, `why-fallback`, `why-index`, `why-replaced`, `why-stale`) and #318 (`294e9d6`: the five `decisions-*` and `why-fallback`).

**Time saved or lost:** Not measured.

## 2026-11-29: four lint suppressions carried no reason, and nothing checked (issue 332)

**Task:** Rule 6 takes no suppressed lint without a reason. The afternoon sweep found four lines with a bare `noqa` or `type: ignore` (`serve.py:97`, `test_recurring_job.py:88`, `test_plaid_client.py:140`, `test_plaid_provider.py:86`) and no check that would stop a fifth.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The check first, failing on the four lines; then remove each suppression that a better test makes unnecessary, and give the rest a reason.

**What it produced:** `scripts/tests/test_suppression_reasons.py`, which scans `api`, `evals` and `scripts` and fails on a `noqa` or `type: ignore` with no code or no reason, with a second test pinning both accepted forms. Two suppressions are gone: the recurring job test's clock is a `def`, so E731 does not fire, and the Plaid client test builds a real `HTTPConnectionPool` and `ConnectionRefusedError`, so the type ignore had nothing left to cover. The `Popen` call in `serve.py` says argv is the operator's; the `to_cents` test says the float is the point, like its siblings. PR #333, merged by hkwan16 on November 30.

**What was wrong:**
- None recorded: the review and the plan file found nothing to change in the 79-line diff. The check is a guard against a fifth line, not a fix for anything that had misbehaved.

**How it was caught:** The new test failed first on exactly the four lines; `ruff check`, `ruff format --check`, `mypy`, the em-dash script and 164 tests across the touched modules and `scripts/tests` green.

**Fix:** As above, on `chore/suppression-reasons` (`a0a19e1`).

**Time saved or lost:** Not measured.

## 2026-11-29: proposal percents rounded half even, and an expired upload kept the model's proposal (issues 320, 322)

**Task:** Two findings from the API sweep. `ingest/proposal.py` quantized the model's contribution rate and match band with `Decimal.quantize` and no rounding mode, so Python's `ROUND_HALF_EVEN` showed 4.125 as "4.12" while every rate the API returns rounds half up. And retention's `_EXPIRE` cleared an unconfirmed upload's blob and `review_draft` but left `documents.proposal` holding the figures the model read and the redacted source lines, which Replace already clears under spec 004 rule 25.

**Tool:** Claude Code (Fable 5.1), one subagent per issue in its own worktree, orchestrated from the main session.

**Prompt or skill:** Spec first (005 rule 16; 004 rule 21), then the failing tests, then the smallest change; check for any other column holding extracted content and keep Replace and expiry consistent.

**What it produced:** Both sites round through `calc.money.CONTEXT`, so 4.125 reads "4.13" and a band's cumulative bound and its note agree with it. `_EXPIRE` sets `proposal = NULL` in the same statement; `proposal` and `review_draft` are the only extracted-content columns, and Replace clears the same two. PRs #334 and #335, merged by hkwan16 on November 30.

**What was wrong:**
- `calc/types.py:_two_places` behind `ResultPercent` still quantizes with the default mode; harmless today, the plan file says, and left as a follow-up.
- Spec 005's status line is touched by #334 and by three other open branches (#316, #318, #344), so the rebase map had to name an order for a one-line conflict.

**How it was caught:** Tests red first: 4.125 to "4.13", 4.135 to "4.14", 4.1249 to "4.12"; the retention test asserting the proposal alone, with a document inside the window keeping its proposal.

**Fix:** As above, on `fix/proposal-percent-half-up` (`682dcc5`) and `fix/expired-proposal-cleared` (`f9d006f`).

**Time saved or lost:** Not measured.

## 2026-11-29: the web tests had no coverage floor, and the floor exposed a timing-fragile test (issue 306)

**Task:** `ci.yml`'s `api-test` fails under 85 percent coverage; `web-test` ran Vitest with no coverage and `vitest.config.mts` had no thresholds, so the 97.6 percent of statements `docs/quality.md` reports could fall with no signal.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The gate is its own test: set a threshold above today's number, watch `pnpm test:coverage` fail, then set the real floor.

**What it produced:** `thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 }` in `web/vitest.config.mts`, a little under the measured 97.6 and 93.8; `ci.yml`'s `web-test` and `web.yml`'s check job run `pnpm test:coverage`; one sentence on the quality page. With the statements floor at 99 the run failed on 97.66 percent; with the real floor it passed. PR #337, open at the time of writing.

**What was wrong:**
- CI's first run passed `ci.yml` and failed `web.yml` on `session-read.test.tsx` (issue 225): the test's fake clock also moves with real time, and it checked the skeletons one millisecond before the ten-second session timeout, so the slower instrumented run crossed the line early. The same test had flaked once that morning with seven suites running at once.
- A timing-fragile test, not a product bug, and it only showed under coverage.

**How it was caught:** `web.yml` on the PR; five plain runs and one under coverage locally after the fix.

**Fix:** `34dae16` for the floor; `bca4bd4` moves the check to halfway through the timeout, then crosses it. Branch `ci/web-coverage-floor`.

**Time saved or lost:** Not measured.

## 2026-11-29: Next and Back left keyboard focus on the document body (issue 329)

**Task:** The footer's Next and Back land the new page at the top (issue 172), but the pressed link leaves with the old page, so focus fell to `body` and a keyboard or screen reader user who pressed Enter on "Next: 401(k)" landed nowhere.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Focus the new page's title once it is in the DOM, with no ring and no second scroll; the side nav's step links open a step the same way.

**What it produced:** `land-at-top.ts` also focuses the new page's `h1` (`tabindex -1`, `main` on a page with no title); `STEP_LINK` shared by `StepFooter` and `SideNav`; spec 018 rule 6a; Vitest cases on the landing, the footer and the nav; the issue 172 Playwright test now presses Enter and asserts the focused heading. PR #338, merged by hkwan16 on November 30.

**What was wrong:**
- The landing chose its focus target from the whole document, and during `router.replace` Next keeps the route being left in the DOM, hidden, so it could pick the old page's title. hkwan16 fixed it before merging (`0b1b296`, co-authored with Factory Droid: ignore prior route content Next keeps hidden), with a test. The same mechanism had broken #313's `getByText('Sample data')` locator two days earlier.
- The Playwright check runs in CI only; it was not run locally.

**How it was caught:** Five Vitest cases failed first; hkwan16's review in substance, with no GitHub review comment.

**Fix:** `7b59e3c` on `fix/step-footer-focus`, then `0b1b296` by hkwan16.

**Time saved or lost:** Not measured.

## 2026-11-29: a failed Load more replaced the rows, and the Why page kept a skeleton title (issues 326, 327)

**Task:** Two error states on the web. A next page of `GET /transactions` that failed set the infinite query's `isError`, which `TransactionsCard` checked before the rows, so the 50 rows on screen were swapped for "Could not load your transactions" and Try again read every page again. And `WhyScreen` handled only a 404 on `GET /decisions/{id}`; a 500 or a read with no answer left the title a nameless `Skeleton` for good, with the explanation rendering under it when its own read succeeded.

**Tool:** Claude Code (Fable 5.1), one subagent per issue in its own worktree, orchestrated from the main session.

**Prompt or skill:** Keep what loaded; the error names the thing that failed and retries only that; an unanswered read uses the words `LoadStatusNotice` already uses.

**What it produced:** `useTransactions` returns `isFetchNextPageError`, and its `isError` means the first page could not be read; a `role="alert"` row under the list, "Could not load more transactions", whose Try again calls `fetchNextPage` for that page alone (spec 003 rule 17a). On the Why page, after the not-found branch any decision error titles the page "Could not load this decision" with the API's sentence, Try again and a link to the saved decisions (spec 008 rule 19b). PRs #339 and #340, merged by hkwan16 on November 30.

**What was wrong:**
- #340 touches the Why paragraph of `web/CLAUDE.md`, which #317 also rewrites; the rebase map put #340 after #317.
- The first-page error on Spending and the not-found branch on Why are as they were; the new tests cover only the new branches.

**How it was caught:** The `SpendingScreen` test failed first on the whole-list copy; the two `WhyScreen` tests failed the read with a 500 and a network error before the branch existed.

**Fix:** `a778230` on `fix/load-more-keeps-rows`, `2e134f3` on `fix/why-page-error-state`.

**Time saved or lost:** Not measured.

## 2026-11-29: the web kept its own category-to-bucket table while the API returned one (issue 305)

**Task:** `lib/categories.ts` still carried the M5 TODO: a hand-kept `BUCKETS` membership, while `GET /spending/summary` has returned `category_buckets` since M5. Three files decided buckets from the local table (`categories.ts`, the Sankey layout, `TransactionTable.tsx`), and `categories.test.ts` checked only that every enum value had a row, not that the rows agreed with the API.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Read the bucket from the summary the screen already has; no new request; a test that fails when the enum gains a category.

**What it produced:** `bucketOf(category, map)`; `categories.ts` keeps the labels and the bucket swatches; the Spending screen hands the cash flow's map to the transaction table, whose swatch and select groups follow it. `categories.test.ts` holds the labels and the MSW fixture's map to the enum in `api/openapi.json`. The Sankey layout already read the map. PR #341, merged by hkwan16 on November 30.

**What was wrong:**
- The agent also wrote an entry in this log; it was dropped from the commit so the branch would not conflict with PR #336, which was adding 22 entries to the same file. This entry replaces it.
- The sample screens and smoke screenshots do not change, since the fixture map matches the old table, so nothing visual proves the swap; the tests do.

**How it was caught:** Eight tests red before `bucketOf` existed.

**Fix:** `a5dbf1b` on `fix/web-category-buckets-from-api`.

**Time saved or lost:** Not measured.

## 2026-11-29: a failed job's error carried the SQL statement and the row's values (issue 321)

**Task:** `jobs/queue.py:error_text` stored `f"{type(error).__name__}: {error}"`, and a SQLAlchemy error's text holds the statement, the bound parameters and Postgres's `DETAIL` with the row's values. It reached `GET /jobs/{id}`, the worker log and Sentry, whose `before_send` scrubbed the request only. Spec 001 rule 28 forbids echoing request bodies; the only test used a `ValueError`.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** A test whose handler raises a real `IntegrityError` on a real insert; assert `last_error`, the captured log record and the route carry the type and no `INSERT`, `[parameters` or the inserted value.

**What it produced:** `error_text` keeps the type and the driver's first line for any `StatementError`; every engine runs with `hide_parameters=True`; `app/logs.py:scrub_database_error` drops the `[SQL: ...]`, `[parameters: ...]` and `DETAIL` fragments from tracebacks in both log formatters and from exception values in Sentry's `before_send`. Spec 001 rule 28 says so. PR #342, merged by hkwan16 on November 30.

**What was wrong:**
- The brief named `last_error`, the engine flag and Sentry; the agent went one step further and scrubbed tracebacks in the log formatters too, because a dead job's ERROR line, logged with its traceback, still carried the statement. Accepted on review as the root cause, not scope creep.
- The agent's entry in this log was dropped from the commit for the same reason as #341's.
- `test_backoff.py` is also changed by #346, so the two had an order in the rebase map.

**How it was caught:** Two worker integration tests against a real unique-key violation and unit tests for `error_text`, the formatters and `before_send` failed first, six in all.

**Fix:** `71e950d` on `fix/job-errors-no-sql`.

**Time saved or lost:** Not measured.

## 2026-11-29: a 2027 pay stub made every tax calculator answer a bare 422 (issue 324)

**Task:** `api/calc/data/` holds 2026 only, so a pay stub dated 2027 made the 401(k), health plan and W-4 calculators answer 422 with "We do not have the federal tax figures for 2027 yet", which said nothing about what the app can do. Spec 007 example 7 already expects a January 2027 stub. Two paths were open: the full 2027 tables, or the message.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The small version: the 422 names the years the calculators cover, the web shows that sentence, the report names the limitation. The 2027 tables wait for the IRS.

**What it produced:** `calc.data.covered_years_message`, built from the years that have both a constants file and Publication 15-T tables: "This calculator has the federal tax figures for 2026 only; it cannot use a 2027 pay stub until the 2027 figures are added." The three validators raise it, the route sends it in the 422 body and at `details.errors[].path ["tax_year"]`, and the decision cards show the API's sentence as they already did. Specs 006, 007, 012 and 014 amended. PR #343, merged by hkwan16 on November 30.

**What was wrong:**
- CI's first run: every job green except `api-test`, which sat 35 minutes on the apt step that installs Tesseract (normally under a minute; the job takes 7 to 9). A runner hang, not the change; the run was cancelled and the job re-run. It became the evidence for issue 347, since no job had a `timeout-minutes`.
- The limitation stands: a 2027 stub still cannot be used, only explained.

**How it was caught:** Eight tests red first; the CI job's own clock.

**Fix:** `d81b478` on `fix/calc-years-covered`.

**Time saved or lost:** Not measured.

## 2026-11-29: the upload step offered an offer letter the app cannot read (issue 310)

**Task:** Spec 005 defers offer letter extraction, yet the upload step's type control said "Pay stub or offer letter" and the API stored an `offer_letter` upload that extraction then refused with 422, so a person who picked it had a file that went nowhere. A stretch issue with two ways to close it.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** The small version before the demo: stop offering the type until extraction exists; a test that the control has two options and that the API refuses the third with a plain sentence; name the full version as future work.

**What it produced:** The control offers a pay stub and a benefits summary; `POST /docs` refuses a new `offer_letter` upload with 422 `unsupported_document_type`, "Offer letters cannot be read yet. Upload a pay stub or a benefits summary.", stores nothing and does not count it against the upload limit. The enum keeps `offer_letter`: no migration, and a row stored before this change still lists and reads. Spec 004 rule 2a. PR #344, merged by hkwan16 on November 30.

**What was wrong:**
- CI's first run failed `playwright smoke`: the `link` and `account` Linux baselines differed by 199 pixels, exactly the words "or offer letter" leaving the select's label (both sample screens render the Link screen's Documents card). Predicted in the plan file; CI's expected files were byte-identical to the committed baselines.
- The full extraction (a prompt, a schema, an eval suite with synthetic letters) stays future work and the report must say so.

**How it was caught:** Tests red first on the select and the route; the CI diff.

**Fix:** `1879709`, then CI's own screenshots as the baselines (`9b8db01`), on `fix/offer-letter-not-offered`.

**Time saved or lost:** Not measured.

## 2026-11-29: a tick that failed five times stopped the scheduler until the worker restarted (issue 323)

**Task:** The next `schedule.tick` is queued only by a tick that succeeds; a failing tick went `dead` after five attempts like any job, and `ensure_tick` ran only at worker startup. One exception anywhere in `tick()` rolled back the whole tick, and `/health` could not say when the tick last ran.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Re-arm a dead chain within one poll; each step of the tick in its own savepoint with its own error; `last_tick_at` on health; failing tests first.

**What it produced:** `ensure_tick` on every idle poll (one `EXISTS` read in the common case); per-step savepoints with an `errors` list in the result; `GET /health` gains `last_tick_at`, and the worker reads stale once three tick intervals (180 s) pass without a heartbeat or a tick; `make types` regenerated `openapi.json` and `schema.d.ts`. PR #345, merged by hkwan16 on November 30.

**What was wrong:**
- The re-arm ran on idle polls only, so a worker kept busy by user jobs never noticed a dead tick. hkwan16 fixed it before merging (`f96d857`, co-authored with Factory Droid): the check runs after every completed job too, with a database test of a failed tick followed by queued user jobs.
- Moving the staleness window to three intervals was a judgement made in the branch, not asked for by the issue; spec 002 records it.
- `tick()` is also restructured by #368, which was kept to one function so the two merge side by side.

**How it was caught:** Nine tests red first; hkwan16's review in substance, with no GitHub review comment.

**Fix:** `5cd42b7` on `fix/scheduler-tick-restarts`, then `f96d857` by hkwan16.

**Time saved or lost:** Not measured.

## 2026-11-29: errors no retry can fix were retried five times before the job died (issue 331)

**Task:** `jobs/errors.py` had `RetryLater` only. A malformed sync or check-in payload, an unknown job kind and a worker with no sync provider each took five attempts and the full backoff to die.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** A second error kind the queue dies at once; the three sites raise it with their existing messages; `RetryLater` and ordinary exceptions back off as before; spec 002 names both kinds.

**What it produced:** `PermanentFailure`, which `UnknownJobKind` now subclasses; `queue.fail` marks the job `dead` on the attempt that raised one; the sync and check-in handlers and the no-provider path raise it. Spec 002 rule 34 and the jobs paragraph of `api/CLAUDE.md`. PR #346, merged by hkwan16 on November 30.

**What was wrong:**
- One existing test had been passing for the wrong reason. `test_checkin_job.py`'s `detect` helper queues a `recurring.detect` job and runs a worker with that one handler, but every row in a test's transaction shares `run_after`, so the worker could claim instead the check-in refresh an earlier detect had queued; with no handler for it the old code re-queued the job quietly and the test never noticed that the second detect run had not happened. With an unknown kind now dying at once the test went red; it makes its job the oldest due one and asserts it succeeded.
- `test_backoff.py` is also changed by #342 (see the rebase map).

**How it was caught:** Six tests red first (`dead`, `attempts == 1`, the `PermanentFailure:` prefix); the existing test turning red for a reason unrelated to the change.

**Fix:** `a9541e1` on `fix/permanent-job-failures`.

**Time saved or lost:** Not measured.

## 2026-11-29: a nightly dependency audit, and the 47 known vulnerabilities its first run found (issues 348, 357)

**Task:** No `pip-audit`, no `pnpm audit`, no `dependabot.yml`; the Next advisory of issue 279 had been caught by hand.

**Tool:** Claude Code (Fable 5.1), one subagent per issue in its own worktree, orchestrated from the main session.

**Prompt or skill:** A nightly job running both audits with a way to record an accepted finding; Dependabot weekly for actions, uv and pnpm with grouped minor and patch updates; run the audits locally first and put the results in the PR.

**What it produced:** A `dependency-audit` job in `nightly.yml`: `pip-audit` over the exported uv lock, every advisory failing unless listed in `.github/pip-audit-ignore.txt` with why and until when, and `pnpm audit --prod --audit-level high` over the web lock; `.github/dependabot.yml` with a seven-day cooldown matching `exclude-newer`; a "Dependency audit" section on the quality page. The first local run found 47 advisories in four runtime packages, each with a fixed release on PyPI: pillow 12.3.0 (42; it reads every uploaded image and rasterized PDF page), certifi (2), brotli (2), opentelemetry-api (1). The web lock was clean. Filed as #357 and fixed the same round in PR #369: `uv lock --upgrade-package` for the four (pillow 13.0.0, certifi 2026.11.20, brotli 1.2.1, opentelemetry-api 1.45.2), no other package moved, no `pyproject` or code change, audit clean after. PRs #356 and #369, merged by hkwan16 on November 30.

**What was wrong:**
- Forty-two advisories in the library that draws the redaction boxes on every uploaded page had gone unnoticed; the audit's first run was the finding.
- The 47 ids sat in the ignore file between the two PRs; the file still has to be emptied now that both are on `main`.
- Pillow 13's removals were checked by reading every Pillow call in `api/` and `evals/` and by the suite running with warnings as errors; the OCR path and the PDF export run only in CI's `ingest-in-docker` job, not on this laptop.

**How it was caught:** `pip-audit` itself; the full suite (3,044 passed, 19 skipped for Tesseract and WeasyPrint) and the redaction pixel tests unchanged on the new lock.

**Fix:** `36a56d6` on `ci/dependency-audit`; `51ab11d` on `fix/lock-refresh-audit`.

**Time saved or lost:** Not measured.

## 2026-11-29: the CI secrets block, the commit-message em-dash check, job timeouts and the pnpm cache (issues 350, 351, 347)

**Task:** Three small infrastructure findings from the sweep. `.env.example`'s CI secrets block named `RENDER_DEPLOY_HOOK_WORKER`, which no workflow reads, and omitted four secrets the workflows do read. Rule 5 said pre-commit and CI reject an em dash in a commit message, but only the pre-commit stage existed and CI read no messages. No job in `ci.yml` or `deploy.yml` had a `timeout-minutes`, and the Playwright container jobs installed with no pnpm store cache.

**Tool:** Claude Code (Fable 5.1), one subagent per issue in its own worktree, orchestrated from the main session.

**Prompt or skill:** Each claim held by a test or by the workflow itself: the secrets block equal to every `secrets.NAME` in the workflows; the hook refusing an em-dash commit end to end; timeouts sized from recent `main` runs.

**What it produced:** `.env.example` fixed and `scripts/tests/test_env_example.py` holding the block to the workflows and the web section to `web/.env.example` (PR #358). `scripts/git-hooks/commit-msg` running `check_no_em_dash.py` on the message, installed by the existing `core.hooksPath`; a lint-job step checking every commit message in the PR range and the PR title; rule 5 and its Cursor mirror worded to match (PR #359). `timeout-minutes` on every job at about twice its usual run, minimum 10 (`api-test` 20); `actions/cache` for the pnpm store in the two container jobs, keyed on the lockfile (PR #360). #358 and #360 merged by hkwan16 on November 30; #359 open at the time of writing.

**What was wrong:**
- The two env tests failed first on exactly the six names, which is the whole evidence that the block had drifted: nothing had held it for weeks.
- #360 and #361 both edit `deploy.yml`'s job headers; the plan files say to keep #361's structure plus the two timeouts.
- The timeouts were sized from three runs of `main`; a slow runner day could still trip one.

**How it was caught:** The failing tests; the hook refusing a deliberate em-dash commit; the PRs' CI runs green within the new limits.

**Fix:** `d326f2f` on `docs/env-example-ci-secrets`, `745cede` on `chore/commit-message-em-dash`, `d507f9f` on `ci/job-timeouts-and-pnpm-cache`.

**Time saved or lost:** Not measured.

## 2026-11-29: the deploy was gated on CI alone and never checked that `/health` reported the new commit (issue 349)

**Task:** `deploy.yml` fired on CI's completion only, so a commit whose e2e or web run failed still deployed; its migrate job pinned neither uv nor Python; nothing verified that Render rolled the new commit out.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Keep the `workflow_run` trigger (listing several workflows fires it once per completion); a first job that waits for every check on the commit; the pins and `--locked`; a last job that polls `/health` until the commit and the migration head match, failing after a bounded wait.

**What it produced:** A `checks` job that lists the commit's workflow runs through the Actions API, waits for CI, e2e and web and fails unless each concluded success (a missing web run passes, since `web.yml` has path filters; a missing CI or e2e run is an error); the migrate job pinned like `ci.yml`, exporting the Alembic head from `alembic heads` as a job output; a `verify` job polling `/health` every 30 seconds for up to 15 minutes until `git_sha` and `alembic_revision` match. `docs/plan.md` and the `render.yaml` comment describe the flow. PR #361, merged by hkwan16 on November 30; its first real run, on `512ff5e`, passed end to end.

**What was wrong:**
- A fast second push to `main` cancels the first commit's web run, and the gate then fails that deploy; flagged for hkwan16 as a decision rather than changed.
- Only a dry run against `5bb8c9a` was possible before the merge; a workflow of this kind is proved by its first real run.
- It shares `deploy.yml` with #360.

**How it was caught:** The dry run; the first Deploy on `512ff5e` after the merges.

**Fix:** `b4b0aee` on `ci/deploy-waits-and-checks-health`.

**Time saved or lost:** Not measured.

## 2026-11-29: spec 001 read "Draft for M0" while 26 migrations implemented it (issue 352)

**Task:** The specs index and the file still said Draft, M0; migrations 0001 to 0026 implement the data model; five of its open questions had never been closed.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** A status line naming the milestones and amendments; each open question answered from the code and the spec that settled it, or pointed at its issue; no rule changes meaning.

**What it produced:** The status line (Implemented, M0 through M10, with the issues the file's rules already carry); five revisions the migrations table was missing (0008, 0011, 0009, 0013, 0019) and a note on why 0009 revises 0011; questions 2, 3 and 5 settled by spec 004 rule 21, spec 009 rule 16 and spec 010 rule 15; question 4 pointed at #355 and a new question 6, the text of `last_error`, at #321. PR #362, merged by hkwan16 on November 30.

**What was wrong:**
- The enum catalog listed a `document_status` value, `extracted`, that the code has never had; it is `proposed` (spec 004 rule 22). It also lacked `document_status_reason`, `goal_status` and three `calendar_kind` labels the migrations had added. Found along the way, not by the issue.
- Rule 9 still names old module and function names; recorded as a follow-up, not changed here.
- A docs-only change with no test; the migration graph test of #363 is what holds the table's chain from now on.

**How it was caught:** Reading each row of the table against `api/alembic/versions/` and each enum against `api/db/enums.py`.

**Fix:** `c3ce758` on `docs/spec-001-status`.

**Time saved or lost:** Not measured.

## 2026-11-29: nothing asserted a single Alembic head, and the migrations were numbered out of order (issue 354)

**Task:** CI ran upgrade, downgrade, upgrade and `alembic check` but never counted heads, so two open PRs each carrying a `0027` would both pass until one merged. `0011` revises `0008`, `0009` revises `0011` and there is no `0010`.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** A unit test on the script directory with no database: one head, each revision numbered after its parent except the recorded exception, ids matching file names; renumbering steps in `api/CLAUDE.md`.

**What it produced:** `api/tests/unit/test_migration_graph.py`, four tests reading the revision files with `ScriptDirectory`; `ORDER_EXCEPTIONS` with the history of each; a migrations section in `api/CLAUDE.md` telling the same story and how a second `0027` is renumbered to `0028`. PR #363, merged by hkwan16 on November 30, the first of the night's merges.

**What was wrong:**
- Run without an allowlist, the order test named three inversions, not the one the issue knew: `0003_documents` revises `0006_webhook_fn`, `0004_decisions` revises `0007_lock_alembic_version` and `0009` revises `0011`. All three date from October 21, 2026, when spec 001 had assigned 0003 to 0005 ahead of M1 and a fix on `main` took the next number while a milestone branch was open. They stay, since deployed `alembic_version` rows hold their ids; a fourth test checks each exception is still real.
- Spec 001's own note (#362) tells the 0009 story only; the two earlier inversions are recorded in the test and `api/CLAUDE.md`.

**How it was caught:** The test itself, run before the allowlist was written.

**Fix:** `318d19f` on `test/migrations-single-head`. hkwan16 renumbered #317's migration to `0028` himself the same night, and `main` is green with the test in place.

**Time saved or lost:** Not measured.

## 2026-11-29: eval baselines did not name the prompt versions they measured, and a new metric passed unchecked (issue 353)

**Task:** `baseline.json` held metric values only, so the categorization and explain entries measured on `categorize/v3` and `explain/v4` passed against a gateway running v4 and v5. `regressions()` looped over the baseline's metrics, so a metric a suite added later was never compared, and `--update-baseline` could write under the spec targets.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Prompt versions per LLM suite in the baseline, a mismatch reported as a regression; a missing baseline metric fails; per-metric floors from the specs that refuse a run or an update below them.

**What it produced:** Each entry is `{"metrics", "prompts"}`; an LLM suite declares the gateway prompts it calls in `Suite.prompts`; `run.FLOORS` holds each spec's target by suite and metric (spec 003 rule 29, spec 005 rules 26 and 27, spec 008 rules 24 and 24c, spec 013 rule 17, the technical spec's section 5 for calc, check-in and recurring); a run under a floor fails even at its baseline. Spec 003 rule 29a. PR #366, merged by hkwan16 on November 30.

**What was wrong:**
- The agent recorded `categorize/v4` and `explain/v5`, the versions the gateway runs today, as the baseline's prompts, with a note in `evals/CLAUDE.md` that no live run had measured them (#145). hkwan16 reversed that before merging (`d6362d7`, `d9ad2c2`, co-authored with Factory Droid): the baseline names v3 and v4, the versions that produced the committed numbers, and the mismatch stays visible as a regression until a live run replaces them. The agent's choice was deliberate, and wrong for a provenance record.
- The floors are the spec's numbers with no tolerance, so a live run that lands a point under a target fails CI; flagged for hkwan16 as a decision, and merged as is.

**How it was caught:** Ten tests red first; hkwan16's review in substance, with no GitHub review comment.

**Fix:** `8220994` on `fix/evals-baseline-prompt-versions`, then hkwan16's two commits.

**Time saved or lost:** Not measured.

## 2026-11-29: succeeded and dead jobs were never pruned (issue 355)

**Task:** Spec 001 open question 4 had never been decided; the tick pruned only its own finished `schedule.tick` rows. Constraints: `plan_exports` cascades from `jobs`, the month's `checkin.monthly` key must stay because the monthly enqueue dedupes on it, and `llm_calls.job_id` is `SET NULL`.

**Tool:** Claude Code (Fable 5.1), a subagent in its own worktree, orchestrated from the main session.

**Prompt or skill:** Settle the question in the spec first; one DELETE in a retention step of the tick with its count in the result; kept to one function so it merges beside #345's restructuring of `tick()`.

**What it produced:** Spec 001 rule 30: terminal jobs go 30 days after `finished_at`, after the export retention has had its 7 days, except a `checkin.monthly` job keyed to a month that is still the current month in some zone (UTC-12 to UTC+14, so two candidate keys) and a job an export still points at. `prune_finished_jobs` in `jobs/scheduler.py`; `pruned_jobs` in the tick's result; `export/store.py:still_exported`, a condition built in that module because `api/tests/unit/test_boundaries.py` already forbids any other module from naming `plan_exports`. PR #368, merged by hkwan16 on November 30.

**What was wrong:**
- The first draft's `NOT (kind = checkin.monthly AND key IN (...))` is three-valued in SQL: for a job with a null `idempotency_key` the inner condition is null, `NOT` null is null, and the row is kept forever. A test caught it, and `idempotency_key IS NOT NULL` sits inside the condition now. The plan file does not record which test.
- The boundary test shaped the design: the scheduler could not write `EXISTS (SELECT 1 FROM plan_exports ...)` itself.
- Seven tests, all integration; none runs without Postgres.

**How it was caught:** Seven tests red first; the boundary test; the full suite against a local Postgres.

**Fix:** `a00f7ec` on `fix/prune-finished-jobs`.

**Time saved or lost:** Not measured.

## 2026-11-29: three fixes stacked on open PRs: a failed refresh kept the page, Saved dates as the person's day, a dead extract job (issues 325, 328, 330)

**Task:** Three issues whose files were being changed by PRs still open, so each was built on its parent's branch with the PR's base set to that branch, to be retargeted to `main` when the parent merged: #325 on #312, #328 on #318, #330 on #316.

**Tool:** Claude Code (Fable 5.1), one subagent per issue in its own worktree, orchestrated from the main session.

**Prompt or skill:** Branch from the parent, touch nothing of the parent's that the fix does not need, failing tests first.

**What it produced:** #364 (#325): `PlanScreen`, `CheckInScreen` and `NetWorthCard` tested `isError` before `data`, so a refetch that failed after the page had loaded blanked it; TanStack keeps the data, so a shared `RefreshFailedNotice` (`role="status"`, "Could not refresh. Showing what loaded before.", Try again) now sits over the kept page; specs 015 and 016. #365 (#328): the Why page, the Why index, a step's save badge and "Since you saved this on" formatted `created_at` in the browser's zone while the Plan page read `saved_on`; only `GET /plan` carries `saved_on`, so `savedDateText(decision, timeZone, style)` reads it where given and otherwise dates `created_at` in the profile's zone; spec 019 rule 6. #367 (#330): only an `LLMError` on the last attempt handed a document to manual entry, so any other crash, or a stale-heartbeat requeue on attempt five, left it `extracting` under a dead job with `can_read_again` false; now any last-attempt failure hands over with `extraction_failed` before re-raising, and `can_read_again` is true for an extracting document whose job is dead or missing; spec 005 rule 13a, spec 004 rules 33 and 34.

**What was wrong:**
- #364's first CI run failed `web-test` on `session-read.test.tsx`, the timing-fragile test #337 had fixed: the branch was based on #312, which predates the fix. `bca4bd4` was cherry-picked with `-x` (`74e8ecb`), an identical hunk, so it merges cleanly whichever lands first.
- The Issue-Plans README says hkwan16 merged #364 and #367 into their parents' branches before the parents; `git log` shows both as merge commits on `main` (`26bc143`, `512ff5e`) minutes after their parents', and `512ff5e`, #367's merge, is `main`'s head.
- #365 is still open, stacked on #318, which is itself open; it is retargeted when #318 merges.

**How it was caught:** Five, eight and three tests red first; CI's first run on #364.

**Fix:** `fdd2e3c` on `fix/refetch-keeps-page`, `1699015` on `fix/saved-dates-persons-day`, `e921bb9` on `fix/dead-extract-job`.

**Time saved or lost:** Not measured.

## 2026-11-30: PR 317 explanation-job review and migration reconciliation

**Task:** Review the explanation written after saving a decision, fix verified races, and merge after PR 316's document migration.

**Tool:** Factory Droid, with local Postgres, Vitest and GitHub CI.

**What was wrong:** The worker checked replacement and a current explanation only before its model call. A save or manual explanation during that call made it store an obsolete or duplicate row. On a fresh Why page, the Write button was briefly available before the first job poll answered.

**How it was caught:** Two integration tests made a save and a manual explanation during the model call; both failed before the worker's second-session check. A Vitest test held the first job poll and found the button not busy. The document PR's `0027_remove_documents` migration also gave this branch a second `0027` head until renumbered.

**Fix:** Recheck the decision and current verified explanation before the worker writes, keep the button busy from the moment a job id is known, and make `0028_explain_write_job` revise `0027_remove_documents`. Update the migration tests, spec and generated API contract.

**Validation:** The focused backend, migration graph and Why screen tests pass after reconciliation; CI checks the full branch.

## 2026-11-30: 29 merges by hkwan16 overnight, and `main` merged into the two branches that conflicted

**Task:** Thirty-four PRs were open and green at the end of November 29, every one with hkwan16 requested as reviewer and none with a review. Get `main` moving and keep the open branches mergeable.

**Tool:** hkwan16, with Factory Droid, for the merges on GitHub; Claude Code (Fable 5.1), the coordinating session, for the two merges of `main` into branches.

**Prompt or skill:** None for the merges. For the two conflicting branches: keep both sides where both are true.

**What it produced:** hkwan16 merged 29 of the 34 as merge commits, with no review comment, between 23:38 on November 29 and 00:47 on November 30 Pacific by `git log` (`f822bbc`, #363, to `512ff5e`, #367): #312, #313, #315, #316, #317 (he renumbered its migration to `0028_explain_write_job` himself), #333 to #336, #338 to #346, #356, #358, #360 to #364 and #366 to #369. He also pushed follow-up commits, co-authored with Factory Droid, onto five branches before merging them: #316 (`e09e345`, `248858f`), #317 (`e90216e`), #338 (`0b1b296`), #345 (`f96d857`) and #366 (`d6362d7`, `d9ad2c2`); the entries above record what three of those changed. `main` moved to `512ff5e` (910 commits, 83 by Rosman-Carino); CI, web, e2e and the first gated Deploy passed on it. The coordinating session then merged `main` into #314 (`57906aa`: the footer keeps `STEP_LINK` and adds the leave guard) and #318 (`8018215`: both spec amendments kept; the `why-fallback` baseline follows `main` until CI regenerates it), gates green, pushed. Open after that: #314, #318, #365 on #318, #337 and #359.

**What was wrong:**
- `Plan.md` records the merge window as "07:38 to 08:47 Pacific"; those are the UTC times. hkwan16's commits are stamped +0800 (15:38 to 16:47 his local time), which is 23:38 to 00:47 Pacific.
- Still zero GitHub reviews: 49 of Rosman-Carino's PRs are merged (3 by hkwan16 on November 28, 17 by Rosman-Carino with his agreement, 29 by hkwan16 tonight). Five branches carry hkwan16's own fix commits, which is review in substance and leaves no review record; the report's process section has to say so plainly (#309).
- The Issue-Plans README's line about #364 and #367 merging into their parents' branches does not match `git log` (see the stacked-PR entry above).

**How it was caught:** `git log origin/main --since=2026-11-29` with the raw author dates; GitHub's mergeability check on #314 and #318.

**Fix:** The two merge commits above; the corrections to `Plan.md` and the Issue-Plans README are owed.

**Time saved or lost:** Not measured.

## 2026-11-30: About-even W-4 explanation verifier review

**Task:** Ensure an explanation cannot be verified as an exact refund where the W-4 result says about even.

**Tool:** Factory Droid (GPT-6 Sol), review skill, then an isolated implementation worktree.

**Prompt or skill:** Review PR 390's Plan, PDF and explanation propagation, then fix the verified defect with a failing test first.

**What it produced:** Spec 008 rule 14b, a W-4 outcome-claim check in `api/verify/outcome.py`, setup of about-even amounts in `api/retrieval/context.py`, and unit and API integration regressions for spec 014 example 7.

**What was wrong:** Omitting the 8-cent refund from the model's facts did not remove it from the stored result's allowed numbers. A scripted model answer saying "$0.08 refund" passed verification and could be stored as verified.

**How it was caught:** PR review traced the stored-result number allowlist through `verify_explanation`; six unit variants failed before the fix.

**Fix:** Keep a coincidentally equal monetary value available for legitimate uses, but reject a claim that attaches an about-even result's exact amount to a refund or balance due. Both failed drafts fall back to the code-written about-even explanation.

**Time saved or lost:** Not measured.

**Revised before merge:** The original outcome check rejected only the exact
8-cent token. The ordinary number allowlist also accepts whole-dollar rounded
forms, so a draft could say "$0 refund" for the same about-even result. A
failing unit case reproduced it. The verifier now rejects both exact and
whole-dollar rounded outcome claims, while still allowing a matching amount
when it describes another fact such as pay-stub withholding.

## 2026-12-02: MSW 3 test migration after shared lockfile upgrades

**Task:** Bring the MSW 3.0.7 dependency PR onto current main without losing the jsdom 31 and jest-dom 8 updates, and restore frontend checks.

**Tool:** Factory Droid (GPT-6 Sol), worker session; no additional subagents.

**Prompt or skill:** Migrate the mock server and fix the web suite without suppressing tests.

**What it produced:** The merged `web/pnpm-lock.yaml`, MSW 3 setup option, test synchronization fixes and a profile-save focus handoff in `web/src/lib/api/hooks/profile.ts` and `web/src/components/screens/decisions/PlanDetailsForm.tsx`.

**What was wrong:** The old `onUnhandledRequest` option no longer typechecked. With MSW 3's asynchronous interception, tests sometimes asserted a stale progress element, clicked Save before the calculator was ready, or reset the shared mock database while a review save was still running. A mutation-level callback for the plan editor could be dropped when its profile update unmounted that editor. Initial local tests also used Node 22.14 (too old for jsdom 31's undici dependency) and the machine's Asia/Shanghai zone, which changed expected fixture dates. Thirteen Darwin screenshots were stale after earlier UI changes on main, not after the MSW change: Link's document types and account roles, Spending's category buckets, rounded emergency fund percentages, Why's navigation and update controls, and check-in wording.

**How it was caught:** TypeScript, the full Vitest suite, isolated failing tests and desktop Playwright smoke.

**Fix:** Use `onUnhandledFrame: 'error'`; await mock writes and enabled controls at the relevant test boundaries, re-query the live progress element, and notify the profile editor before replacing its cached profile. Validate with Node 24 and `TZ=America/Los_Angeles`. After reviewing expected against actual images, refresh only the 13 changed Darwin baselines. All 30 Linux baselines remain pixel-identical when generated in `mcr.microsoft.com/playwright:v1.64.1-noble`; no Linux images change.

**Time saved or lost:** Not measured.

## 2026-12-02: PR 389 explanation attempt retention

**Task:** Keep the explanation backfill from retrying a decision whose failed job was pruned.

**Tool:** Factory Droid (GPT-6 Sol), worker subagent with disposable local PostgreSQL.

**Prompt or skill:** Fix the review finding on the scheduler's explanation backfill without retaining the job's payload or error indefinitely.

**What it produced:** Migration `0029_explanation_job_attempts`, a compact owner-scoped marker inserted with each explanation job, plus a scheduler change and regression and migration tests.

**What was wrong:** Before the fix, the tick deleted a 31-day-old dead or succeeded job and queued its decision again in the same tick when no explanation had been written.

**How it was caught:** A failing integration test exercised the save and old-decision backfill paths through the retention tick in a disposable local database.

**Fix:** Seed markers for existing jobs during migration; save and backfill create a marker in the job's transaction and backfill excludes marked decisions. The marker carries only decision and owner IDs, not the job's text or result.

**Time saved or lost:** Not measured.

## 2026-12-02: Dead scheduler tick rearm delay

**Task:** Repair the full API test failure that appeared after reconciling the about-even verifier branch.

**Tool:** Factory Droid (GPT-6 Sol), disposable local PostgreSQL.

**Prompt or skill:** Reproduce the failure before changing the scheduler.

**What it produced:** A regression assertion for the rearmed tick's delay and a worker change that queues a replacement tick one interval out after a tick dies.

**What was wrong:** A dead tick was immediately replaced. Its timestamp tied queued user work, so Postgres could choose the replacement first and run the known-broken scheduler again instead of serving the waiting jobs.

**How it was caught:** The full CI API suite failed `test_a_dead_tick_is_rearmed_while_other_jobs_keep_worker_busy`; the focused scheduler suite passed after resetting the disposable database and applying the delay.

**Fix:** Keep initial worker startup immediate, but schedule a replacement for a dead tick after the normal 60-second interval.

**Time saved or lost:** Not measured.

## 2026-12-04: the December 4 survey of `main`, seven issues, and eight PRs built one subagent per issue (issues 393 to 399, 290, 408)

**Task:** Four days after the last round, read `main` at `2127023` (1,025 commits; 122 PRs merged, 3 open; 9 issues open) for what still needed fixing, file an issue for each thing verified against the code, and raise a PR per issue.

**Tool:** Claude Code (Fable 5.1), the coordinating session, for the survey, the issues and the PRs; one subagent per issue, each in its own worktree with its own test database, orchestrated from the main session.

**Prompt or skill:** For each agent: the issue body, the binding `CLAUDE.md` files, spec before test before code, the failing test first, the gate command, no push and no GitHub action; report the diff, what failed first and the gate's real output.

**What it produced:**
- Seven issues (#393 to #399), each re-checked against the code before filing: the report and quality page a week behind `main`; five drifted docs; Node pinned in three places with three values; six fixed waits in the e2e specs and axe only on sample screens; two list-join styles and formatters outside `lib/`; live regions mounted with their text and calculator headlines announced on every recalculation; a monthly check-in whose job died never queued again that month. Plus the backlog YAML half of #290 (the board write needs the `project` scope the session's token lacks).
- #400 (#394): the plan's M10 row, the technical spec's upload rows, spec 001 rule 9 (`api/db/rls.py`, `public.current_user_id()`), the pre-commit header, the scripts list in `CLAUDE.md` and its mirror; then, from a finding of the #399 agent, the migration list in `api/CLAUDE.md` and spec 001's table and head line, which still ended at `0028` though `0029_explanation_job_attempts` had merged on December 2.
- #401 (#395): `web/.nvmrc` at `22.23.5`, read by `node-version-file` in `ci.yml`, `web.yml` and `nightly.yml`; hkwan16 confirms Vercel's Node major.
- #402 (#290): `docs/backlog.yaml` from 204 to 274 entries, 70 added and 5 fixed, one per GitHub issue.
- #403 (#397): `lib/text.ts:joinList`, `formatDate` styles (`full`, `month-day`, `long-month-year`, `month`, `month-short`) and `formatMoney(cents, { compact: true })`, every inline formatter replaced.
- #404 (#398): three status regions always rendered (`sr-only` while empty) and filled later; `decisions/ResultStatus.tsx` with `useSettledText` announcing one headline per settled result; the visible headlines lost `aria-live`; spec 018 rule 18. The PR body says what a VoiceOver reviewer should hear.
- #405 (#396): five of six `waitForTimeout` calls became conditions (animations settled, `scrollend`, no row left to confirm); the sixth is `viewerPause`, the demo recording's reading hold, named and justified; `support/a11y.ts` and `support/settled.ts`; `alpha.spec.ts` audits nine real-API screens with axe, none with a finding.
- #406 (#399): spec 015 rule 14 keys the month's jobs by attempt (`checkin.monthly:YYYY-MM`, `:2`, `:3`); the tick's single INSERT per month skips users with a check-in and inserts the next key when no keyed job is live and fewer than three are dead; pruning keeps every attempt key of a current month; no migration, because a month's job is only queued during that month.
- #407 (#393): the report and `docs/quality.md` re-measured at `2127023` (3,221 tests collected, API 98%, web 97.66% statements, calc 50 of 50, both audits clean, one GitHub review on 122 merged PRs), a paragraph on that review and `008996f0`, a Round 6 table, the 23 December 2 merges with UTC times.

**What was wrong:**
- The scratchpad worktrees from November 30 were gone (routine cleanup); `git worktree prune` and fresh worktrees from the origin branches.
- Playwright 1.65.1 wants Chromium build 1255; after `playwright install chromium` the 15 darwin visual baselines differ by about 0.01 on pristine `main` too. Local only (CI compares Linux baselines), left for a baseline commit of their own.
- `api/CLAUDE.md` and spec 001 named `0028_explain_write_job` as the migration head six days after hkwan16's `0029` merged; the #399 agent noticed it while choosing not to add a table of its own. Fixed on #400.
- #399's first design question: an attempt table like `0029`'s, or key suffixes. The explain backfill needs a marker because its jobs are pruned while the decision stays a candidate forever; a month's check-in is only queued during that month and pruning already exempts the current month's keys, so the jobs table holds the whole state.

**How it was caught:** Each candidate was re-checked against the code before filing (two from the November 30 list had already been fixed by hkwan16's December 2 commits and were dropped). Tests red first on #403 to #406; `grep -rn waitForTimeout web/e2e` on #405; `make coverage` and `make eval` re-run for #407. CI's first run on every one of the eight PRs was green, #405's including the real-API Playwright job where the two Plaid-dependent axe audits run; #400 re-ran after the two migration-head commits.

**Fix:** The eight PRs above, each with hkwan16 requested as reviewer, none merged by the session.

**Time saved or lost:** Not measured.

## 2026-12-10: the user test, run paperless, and its results in every deliverable

**Task:** Run the moderated user test from `docs/user-test/` on the submission day with three participants and no printer, score it, and put the two measured metrics into the results page, the final report, the deck, the demo script and the presenter briefing.

**Tool:** Claude Code (Fable 5.1), one session, no subagents; `score.py` from the course folder's kit for the numbers.

**Prompt or skill:** "Let's start the test user, give me instructions"; then the answers and task outcomes typed into the chat as each session finished; then "Are there any additional things we need for our final report?"

**What it produced:** Per-participant PDF folders (persona card with its own test account, two consent copies, Before and After quizzes, observation sheet, each pre-filled with the participant number and date); a `sessions.csv` filled row by row from the chat; the scoring sheet (gain +2.7, 3 of 3 in one sitting); `docs/user-test/results.md` written from the template; the two scorecard rows and a paragraph in the report, slide 6, the script's part 4 and nine passages of the briefing; the three test accounts deleted through `DELETE /me` afterwards.

**What was wrong:** The agent assumed task 8 was done because a participant mentioned the plan PDF, and marked it before asking; it also first wrote the accounts as deleted when they had been kept. One participant went past the scripted tasks into the health plan step and signed in to a real insurer account, outside the consent's synthetic-data rule; the kit has no benefits document for the persona, so the step invites that.

**How it was caught:** Both assumptions were put to the facilitator as questions and corrected before the results page was written; the account deletion was then done through the app's own route and confirmed by the sign-in check. The protocol slip was reported by the facilitator in the debrief.

**Fix:** The results page records the day as it ran (verbal consent, no times, no recordings, three participants under the kit's five to eight) and the slip as a finding: add a "what to have ready" line before setup, and a benefits summary fixture to the kit so the health plan step can be scripted next time.

**Time saved or lost:** Not measured. The scoring, the results page and the five rebuilt deliverables took about an hour of session time after the last participant.

**Follow-up, evening of December 10 (Claude Code):** the deck gained a slide between the scorecard and the four failures, "Three people who had never seen it: what they learned": a native before-and-after chart of the three quiz scores, one card per participant number with what they said, and the proposal's promise that users leave with the understanding to make the next decision themselves. The same pass found three stale figures in `docs/demo/script.md` and `slides.md` that the user-test commit had missed (781 commits, about 5,000 tests, 36 log entries; "seven met"; "fifty PRs without a review") and replaced them with the figures the report uses (1,052; 5,432; 87; nine met; 132 of 133). The results page now says the test accounts were deleted through the app's own route rather than that they would be.

**Correction, later on December 10 (Claude Code):** seven more sessions had been run on the evening of December 9 and were entered into the facilitator's CSV on December 10, first as rows marked "practice only" with another participant's notes pasted into each, then confirmed by the facilitator as real. The agent refused to count them until the pasted notes were removed and the rows' own observations restored, then rescored all ten with `score.py`: setup in one sitting 9 of 10 (met), understanding gain +1.6 against +2.0 (not met), with the two taught questions going from 3 of 10 to 9 of 10. The results page, both report copies, the slides, the script and the briefing were rewritten from "nine of nine met" to "eight of nine met" with the reason. The lesson for the kit is in the results page: the quiz covers three steps the tasks never reach, and the December 9 accounts were not recorded.

**Second correction, the same evening:** the facilitator reported that P09 had completed tasks 6 and 7 and that the failure in the first entry was a data-entry mistake; the row, the results page and every deliverable now read ten of ten in one sitting. The understanding-gain figure is unchanged at +1.6.

**Third correction, the same evening:** asked to double-check the scores, the agent rescored every participant from the raw quiz answers against the key instead of the recorded totals and found the facilitator had since corrected six December 9 after-round answers in the CSV (P04 two, P07 one, P09 two, P10 one). The gain is +2.2 (before 2.3, after 4.5) against +2.0, so the understanding-gain criterion is met and the scorecard reads nine of nine. The results page records the corrections and the caveat that questions the tasks do not reach rose too; the report, deck, script, slides and briefing were updated and rebuilt.

**Cross-check, the same evening:** asked to double-check the task outcomes and the report, the agent recounted from the raw rows and the repository: the hint count was eight, not six (P08 took three); the final screenshots folder holds 13 screens, not 14; Rosman's non-merge commit count at `4848b59` is 100, not 86; the kit has eight tasks, the eighth run when time allowed. Every other figure checked (quiz scores, ease means, confidence means, one-sitting count, test counts per layer, Playwright counts, PR counts and dates, ai-log entries, spec and amendment counts, recording length) matched its source.
