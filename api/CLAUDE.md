# api/

FastAPI backend and background worker. Python 3.12, managed by uv from the repo
root (`uv sync --all-packages`). `api/` is the import root: `app`, `calc`, `db`,
`jobs`, `llm`, ... are top-level packages (add new ones to `pyproject.toml`
`[tool.hatch.build.targets.wheel] packages`).

## Layout

```
app/        main.py (create_app), config.py (Settings), auth.py (JWT), db.py (engines,
            user_session), deps.py (UserSession, DbBind), errors.py, openapi.py, routers/
calc/       calculators: f(Input) -> Result, Pydantic models, integer cents, Decimal rates;
            data/<year>.json (federal constants), data/pub15t_<year>.json (withholding
            tables), registry.py, pay_dates.py, spending.py,
            cashflow.py, recurring.py (amount arithmetic for detection)
db/         models.py (Base), rls.py (enable_rls), enums.py, seed/ (load.py, data files),
            calendar.py (open and overdue dates, the one day count)
alembic/    env.py, versions/NNNN_name.py
sync/       provider.py (protocol), pipeline.py, crypto.py, categorize.py, categories.py,
            plaid/ (client, provider, webhook), csv_provider.py, recurring.py
ingest/     store (document_blobs), chunk, proposal (API-safe); reader, ocr, redact,
            layout, pipeline (worker only)
llm/        gateway.py (the only anthropic import), schemas.py, cost.py, prompts/<name>/vN.md
retrieval/  IRS citations, benefits full-text search, context.py (what explain sends)
verify/     numbers, allowed, verify (checks), flow (draft-verify-retry-fallback), fallback
jobs/       queue.py, worker.py, scheduler.py, registry.py, services.py, context.py,
            handlers/ (sync, categorize, recurring, ingest_extract, checkin, plan_export,
            explain_write)
checkin/    findings (one pure function per finding kind), facts (RLS reads), engine
export/     calendar (.ics), store (plan_exports) (API-safe); html, pdf, templates/ (worker only)
tests/      unit/ (no DB, no network), integration/ (real Postgres), rls/ (cross-user
            route cases), support/ (fakes, factories), fixtures/ (plaid, llm)
```

## Request lifecycle and RLS

1. `CurrentUser` (`app/auth.py`) verifies the Supabase access token with
   `PyJWKClient` against the project JWKS: ES256 or RS256 only, audience
   `authenticated`, the project issuer, 30 s leeway. Failures are 401; a JWKS
   outage is 503 (the token may be fine).
2. `UserSession` (`app/deps.py`) opens one transaction on the `app_api` engine
   and runs `SET LOCAL ROLE authenticated` plus
   `set_config('request.jwt.claims', <claims>, true)`, so `auth.uid()` and every
   policy see the user. Both are transaction-local: commit or rollback returns a
   clean pooled connection. The dependency uses `scope="function"`, so the
   commit happens before the response is sent.
3. Job handlers have no JWT: they use `user_session_for(user_id)`.

Rules:

- Routers never import `app.db` or create engines; they take `UserSession`.
  `tests/unit/test_boundaries.py` enforces this and the `calc/` and `anthropic`
  boundaries.
- `get_privileged_engine()` (the `postgres` role) is for `jobs/queue.py`
  (dequeue across users), `jobs/scheduler.py`, the seed loader
  (`db/seed/load.py`, which writes the ownerless seed rules) and Alembic only.
  Cross-user SQL outside those places goes through a reviewed
  `SECURITY DEFINER` function granted to `app_api` only:
  `enqueue_sync_for_plaid_item(text)` (the webhook) and
  `delete_user_account(uuid)` (`DELETE /me`).
- A row owned by someone else is invisible under RLS, so the route returns 404.
  A path id that does not parse is a 404 `not_found` as well (`errors._names_no_row`,
  spec 001 rule 12a); `tests/integration/test_malformed_path_ids.py` sends one to every id route.
- `app_api` is `NOINHERIT` and owns nothing; without the role switch it cannot
  read user data. Turn off Supabase's Data API exposure of `public` (Project
  Settings, API): `authenticated` holds table grants, so PostgREST would
  otherwise let a signed-in user write rows past the API's validation.

## Database and migrations

- Every user-owned table has `user_id uuid NOT NULL REFERENCES auth.users(id)
  ON DELETE CASCADE` and gets `enable_rls("table")` (from `db.rls`) in the
  migration that creates it: RLS enabled and forced, grants reset, one owner
  policy on `public.current_user_id()`.
- Money columns are `bigint` named `*_cents`; Pydantic uses
  `Annotated[int, Field(strict=True)]`. Timestamps are `timestamptz` in UTC;
  due dates and periods are plain `date`s. A date taken from the clock is the
  person's day, never the UTC date (see "The person's day" below).
- New revision: `make revision id=0002_core msg="core tables"`. Hand-check
  autogenerate output; RLS, grants, triggers and functions are written by hand.
  Every revision has a working `downgrade()`.
- Migrations never create Supabase's `auth` schema; tests install a shim
  (`tests/support/auth_shim.py`) on plain Postgres.
- CI runs upgrade, downgrade to base, upgrade and `alembic check`.
  `tests/unit/test_migration_graph.py` reads the revision files without a
  database and holds the graph to one head, every id equal to its file name,
  and every number greater than its parent's.
- **Three revisions are numbered before their parent**, and stay so because
  deployed `alembic_version` rows hold their ids: `0003_documents` revises
  `0006_webhook_fn`, `0004_decisions` revises `0007_lock_alembic_version` and
  `0009_w4_calendar_kind` revises `0011_no_model_reason` (there is no `0010`).
  Spec 001 assigned 0003 to 0005 to the M2, M3 and M8 tables on October 21,
  2026, before M1 was done, and each gap was then filled by a fix on `main`
  while a milestone branch was open: `0006` landed before `0003`; the M3
  branch wrote `0004` revising `0003` while `0007` landed on `main` revising
  `0003` too, and the merge pointed `0004` at `0007`; a worker fix took
  `0011`, the W-4 (M7) and check-in (M8) branches then wrote `0009` and
  `0012`, each revising `0011`, M7 merged first and the M8 merge pointed
  `0012` at `0009`. The test lists the three in `ORDER_EXCEPTIONS`; nothing
  new goes there.
- **When two open PRs both carry the next number** (two `0027`s), the one that
  merges second renumbers its revision to `0028`: rename the file
  (`0028_<slug>.py`), set `revision = "0028_<slug>"` and `down_revision` to the
  merged `0027`'s id, update the `Revision ID` and `Revises` lines of the
  docstring and any reference to the old id in specs or this file, then run
  `uv run pytest api/tests/unit/test_migration_graph.py
  api/tests/integration/test_migrations.py` (the first catches the second
  head and a file whose name and id differ; the second runs the chain
  forward and back). Issue #354.

## Errors and the API contract

- Raise `AppError` (or `NotFound`, `Unauthorized`); every error leaves as
  `{"error": {"code", "message"}}`. Document error statuses on a route with
  `responses=error_responses(404, 422)`.
- A 422 `validation_error` from a request body also carries `details.errors`,
  `[{path, message}]`, `path` the field's place in the body without `body`
  (spec 007 rule 2a), so a form shows each message beside its field. A route
  that validates more itself raises the same shape: `errors.field_error(path,
  message)` for one field (`PUT /profile`'s birth year), `errors.validation_error(
  exc.errors(), prefix=...)` for a pydantic `ValidationError` (`POST /decisions`
  prefixes `inputs`). A model validator that refuses one field raises
  `ValidationError.from_exception_data` with that field's `loc` (calc's HSA limit:
  calc cannot import `pydantic_core`, so the error details are plain dicts).
- Operation ids are route function names. After a route or schema change run
  `make types` and commit `api/openapi.json`; a unit test and CI fail on drift.

## LLM gateway (from M1)

- `llm/gateway.py` is the only module that imports `anthropic` (spec 003
  rules 19-27). Each call: budget check over the user's current UTC day
  (blocked calls write a `budget_blocked` row before any HTTP), then
  `client.messages.create` with the system prompt as one cached text block and
  `output_config={"effort": ..., "format": {"type": "json_schema", "schema":
  anthropic.transform_schema(Schema)}}`, then `stop_reason == "refusal"` is
  checked before any output is read (`LLMRefused`), then the text is validated
  with `Schema.model_validate_json` (`LLMSchemaError`). `messages.parse` is not
  used: it validates inside the call, so a refusal's non-JSON text raises before
  `stop_reason` is readable and the call's usage is lost.
- API errors: 429, 5xx, timeouts and connection failures raise
  `LLMUnavailable` (worth retrying); 401, 403 and 404 (a rejected key, a key
  without permission, an unknown model id) log at ERROR and raise
  `LLMMisconfigured`, which callers treat as no model, like a missing key
  (`LLMNotConfigured`); other 4xx raise plain `LLMError`.
- Every call writes one `llm_calls` row in its own committed user session
  (counts, cost, status; never prompt or output text). Prices live in
  `llm/cost.py`; a model without a price fails before the call.
- Prompts: `llm/prompts/<name>/vN.md` with YAML front matter (`version`,
  `model` = settings purpose, `effort`, `max_tokens`, `schema`), loaded and
  validated by `llm/prompts/__init__.py`. A released prompt file is never
  edited; a change is a new version.
- One public method per prompt: `categorize` (`categorize/v4`: v3 with `cash` defined and
  ATM withdrawals out of `transfer`, spec 003 rule 9d, issue 250),
  `extract_pay_stub` (`extract_pay_stub/v2`: a dash or `0.00` printed on a line is 0
  tied to that line, not null; spec 005 rule 1a, issue 195), `extract_benefits`
  (`extract_benefits/v2`), `explain` (`explain/v6`), `judge_rate_claim`
  (`judge_rate_claim/v1`, schema `RateClaimVerdict`; spec 008 rule 24a), the
  explain eval's judge of whether a final explanation calls the chosen 401(k)
  rate the one in effect, and `judge_withholding_claim`
  (`judge_withholding_claim/v1`, schema `WithholdingClaimVerdict`; rule 24d),
  the explain-w4 eval's judge of whether a final W-4 explanation calls the
  entries' withholding or their projection what happens now. Nothing in
  `app/` or `jobs/` calls a judge; their front matter names the `explain`
  purpose, so they run on `LLM_MODEL_EXPLAIN` with no setting or
  `llm_purpose` label of their own.
- `LLM_FAKE=true` swaps in `FakeGateway`, which shares the budget, validation
  and ledger code and answers from `tests/fixtures/llm/` (categorize, extract: a
  pay stub from the `extract_pay_stub.*.json` whose `employer_name` source line the
  redacted text contains, else `extract_pay_stub.json`, so the e2e's no-401(k) Birch
  stub reads as itself);
  it writes an explanation from the facts and judges every draft "no claim".
  Every API and worker test runs with it. Live calls are marked `llm_live` and never
  run by default.
- The SDK is built on `httpx2`, which `respx` cannot patch: gateway tests pass
  `http_client=httpx2.Client(transport=httpx2.MockTransport(...))`.
- Model ids come from settings (`LLM_MODEL_*`), never literals in code. Every
  purpose runs on `claude-sonnet-5-5` (categorize moved off Haiku in #136).
  `render.yaml` pins each id, so `tests/unit/test_config.py` checks that it and
  `.env.example` match the `Settings` defaults.

## Sync, Plaid and jobs (from M1)

- `sync/provider.py` is the provider protocol; `sync/pipeline.py:run_sync` is
  its only caller (spec 002). Network calls run with no transaction open; the
  cursor is written last, in the same transaction as the data.
- A `/transactions/sync` answer with an empty `next_cursor` means Plaid has no
  transactions to give yet, whatever `transactions_update_status` says: the
  sandbox answers `INITIAL_UPDATE_COMPLETE` or `HISTORICAL_UPDATE_COMPLETE`
  with no rows and no cursor for a few seconds after a link (issue #213), and
  for good on an item with no transactions. The provider raises
  `TransactionsNotReady`; `run_sync` retries (`RetryLater`, 120 s) while the
  item is under `TRANSACTIONS_READY_WINDOW` (5 minutes) old, then syncs it
  without transactions and keeps the cursor null (spec 002 rules 9a, 11a).
  Every page logs `transactions page` with its counts and Plaid's status
  (rule 11b), so `.e2e-stack/api.log` shows what Plaid answered.
- `sync/plaid/client.py` is the only module that imports `plaid` (no type
  stubs; the exemption is scoped to that file). It parses money as `Decimal`
  and raises `PlaidError` without request bodies. Access tokens are `SecretStr`
  everywhere and encrypted with `sync/crypto.py` before they touch the database.
- `POST /sync/items` (`link_item`) takes a Link `public_token`, or, while
  `PLAID_ENV=sandbox` (`SandboxAllowed`), a `sandbox_institution_id` for which
  it makes the public token itself through `sandbox_public_token_create`
  (spec 002 rule 27). With the latter, `sandbox_username` (1-64 characters)
  and `sandbox_password` (a `SecretStr` of up to 65,536 characters, only with
  the username) pick Plaid's sandbox user, sent as `override_username` and
  `override_password`: `user_good` when absent, `user_transactions_dynamic`
  (checking, a credit card and five loans with a history dated relative to
  today), `user_custom` with a JSON configuration as its password, or a
  Sandbox Studio user. The password is a Plaid test configuration, still never
  logged, stored or echoed. Plaid refuses a request body over 100,000 bytes, so
  a configuration much over 64 KB cannot go this way.
- The webhook route verifies the signature in a dependency declared before
  its database session, then calls `enqueue_sync_for_plaid_item` through
  `ServiceSession` (`SET LOCAL ROLE app_api`), the one granted function.
- `jobs/services.py:default_services` builds the worker's Plaid provider
  factory and gateway (`Services.labeler`, `extractor` and `explainer` are the
  one gateway). Missing Plaid credentials fail sync jobs,
  never the worker; a rejected model key is "no model" (spec 003 rule 12a),
  and so is a missing one outside production: categorize runs its rules,
  extraction goes to manual entry and `explain.write` writes nothing.
  `APP_ENV=production` without
  `ANTHROPIC_API_KEY` is a settings error at startup, like `LLM_FAKE`
  (`app/config.py:_production_guards`). Handlers are registered in
  `jobs/registry.py`.
- A handler steers the queue with two error kinds from `jobs/errors.py` (spec
  002 rule 34). `RetryLater(after_seconds=...)` is a failed attempt that waits
  at least that long; any other exception backs off `min(2^n * 30 s, 1 h)` and
  the job is `dead` after five attempts. `PermanentFailure` is an error no
  retry can fix (a malformed payload, `UnknownJobKind`, a worker with no sync
  provider): `queue.fail` marks the job `dead` on the attempt that raised it,
  with `last_error` naming the cause (issue 331). Raise it, not `ValueError`,
  when a payload cannot be read.
- `sync/categorize.py`: normalization, the `RuleBook`, the `categorize.run`
  job (rules, reuse of earlier LLM labels, then 50 merchants per gateway call)
  and `record_user_label` for `PATCH /transactions/{id}` (spec 003). The
  rules pass also relabels an earlier LLM guess that a rule now decides (rule
  7, issue #226: a seed rule added after the guess reaches it on the next
  sync); a guess no rule decides keeps its label, and user labels are never
  touched. A budgeting app's plan is `subscriptions` by seed rule (rule 9c).
  Matching takes the amount and the precedence depends on the direction
  (rule 4): money out goes user exact, user prefix, seed exact, seed prefix;
  money in goes user exact, user prefix, seed `contains` (income and transfer
  only, seed only), seed exact, seed prefix. So a paycheck named like a
  restaurant is income and a refund keeps its merchant's category. A seed
  `prefix` rule names one merchant (rule 3d): an ordinary word that other
  businesses also begin their names with (`rent`, `shell`, `spectrum`) is an
  `exact` rule plus prefix rules on the longer forms that name the merchant
  (`shell oil`), and a brand's own store in another category gets a longer
  rule (`target optical`). `tests/unit/test_seed_rules.py` lists the names
  each way; check a new seed row against them. The model
  labels each merchant and direction separately (`CategorizeItem.direction`,
  `categorize/v4`) and may call money in a refund. Cash withdrawn is spending:
  `cash`, a `flexible` category (spec 003 rule 9d, issue #250), by seed prefix
  rules on the bank language (`atm withdrawal`, `cash withdrawal`, ...; never
  the bare `withdrawal`, which banks put before card purchases, nor `atm`), so
  an earlier `transfer` guess for one is relabeled by the rules pass; only money
  between the person's own accounts, peers and cash deposits stay `transfer`. A
  new category goes in `sync/categories.py` (list and `CATEGORY_BUCKETS`), a new
  prompt version that names it, `web/src/lib/categories.ts` and `make types`; a
  released prompt keeps the categories it had (`test_prompts.py:ADDED_AFTER`).
  What a category means
  (a membership to a public radio station or another nonprofit is
  `gifts_donations`, issue #146) is the prompt's; which merchant a
  description names is the seed rules' (spec 003 rule 9a), and the two agree
  on a merchant of the same kind (rule 9b: a warehouse club is `shopping`, a
  credit card payment `transfer`, a tax refund `income` by the seed
  `contains` rules `tax ref` and `tax refund`). `tests/support/
  sandbox_history.py:DYNAMIC` replays Plaid's `user_transactions_dynamic`
  user (a paycheck named like a restaurant, five loan ledgers).
- Migration names follow spec 001: `0006_webhook_fn` revises `0002_core`, and
  the next revision (`0003_documents`) revises `0006_webhook_fn`;
  `0007_lock_alembic_version` revises `0003_documents`, `0004_decisions`
  revises `0007_lock_alembic_version`, and `0005_checkins` revises
  `0004_decisions`. After that the chain runs `0008_goals_and_birth_year`,
  `0011_no_model_reason`, `0009_w4_calendar_kind`, `0012_checkin_findings`,
  `0013_plan_export_job`, `0014_delete_account_fn`, `0015_loan_account_kind`,
  `0016_rule_match_contains`, `0017_document_replaced_by`,
  `0018_check_in_last_run_at`, `0019_explanation_context_digest`,
  `0020_pay_stub_superseded_by`, `0021_paycheck_change`, `0022_deadline_dates`,
  `0023_salary_pay_stub`, `0024_document_review_draft`,
  `0025_account_role_fits_kind`, `0026_the_persons_day`, `0027_remove_documents`,
  `0028_explain_write_job` and `0029_explanation_job_attempts` (each revises the
  one before it); the head is `0029_explanation_job_attempts`.
- Adding an enum label is `ALTER TYPE ... ADD VALUE IF NOT EXISTS` (with
  `AFTER` when the order means something, as `by_kind` does for
  `account_kind`); the downgrade maps the rows that use it and rebuilds the
  type from its old labels (`0011_no_model_reason`, `0015_loan_account_kind`,
  `0016_rule_match_contains`). A check that names the new label in the same
  migration compares `column::text`, since Postgres refuses a new enum value
  inside the transaction that added it.
  Keep the `StrEnum` in `db/enums.py` in the database's order.
- Supabase grants every new table and function in `public` to `anon` and
  `authenticated` by default. `enable_rls` revokes that per table; a function
  needs its own `REVOKE ALL ... FROM PUBLIC, anon, authenticated` plus the
  intended grant (see 0007). The test auth shim copies those defaults, and
  `test_migrations` fails on any object left granted to `anon`.

## Documents, extraction and confirm (from M2)

Specs 004 and 005. The flow: `POST /docs` stores the bytes, `POST
/docs/{id}/extract` queues `ingest.extract`, the worker reads, OCRs, redacts
and asks the gateway, `GET /docs/{id}` shows the proposal, `POST
/docs/{id}/confirm` stores what the user sent and deletes the bytes.

- **The API process never parses a document.** `app/` must not import
  `ingest.reader`, `ingest.ocr`, `ingest.redact`, `ingest.pipeline`,
  pdfplumber, pypdfium2, pytesseract or PIL; `tests/unit/test_boundaries.py`
  enforces it and checks `import app.main` loads none of them. The upload
  route sniffs magic bytes only.
- **Replace** (spec 004 rules 24-31): `POST /docs` with the form field
  `replaces` stores the upload and, in the same transaction, retires the named
  document (same user and type, locked, not already replaced): it gets
  `replaced_by_id`, loses its blob and proposal, leaves `GET /docs`, and
  extract and confirm answer 409 `document_replaced`; the extract handler
  skips it. What was confirmed from it (pay stub, plans, chunks, the profile's
  match) stays. `documents.proposal` is `JSONB(none_as_null=True)`, so
  clearing it writes SQL NULL (the check refuses JSON null).
- `ingest/store.py` is the only module that touches `document_blobs` (also
  enforced). Retention is `store.expire_unconfirmed(now)` in the scheduler tick
  (7 days): the blob goes and, in the same statement, `proposal` and
  `review_draft` (issue 322), so an expired document keeps nothing the model
  read, as a replaced one does. The tick also prunes `rate_limit_counters`
  (`app/ratelimit.py`) and, with `scheduler.prune_finished_jobs(connection, now)`,
  `succeeded` and `dead` jobs 30 days after `finished_at` (spec 001 rule 30,
  result `pruned_jobs`), keeping the current month's keyed `checkin.monthly`
  job in any zone and any job a `plan_exports` row still points at;
  `llm_calls.job_id` goes null.
- **Everything the model reads is redacted first** (`ingest/pipeline.py`):
  text-layer pages through `redact_text`, other pages as images through OCR and
  `redact_image` (black boxes), pages under OCR mean confidence 60 withheld.
  `tests/integration/ingest/test_extract_job.py` asserts the gateway never
  receives the SSN, re-OCR'ing the image it was sent.
- **The model's answer is a proposal.** `ingest/proposal.py` turns it into
  reviewable fields (kind, role, note), computes `other_deductions_cents` in
  code from line items with no column, and links fields to redacted source
  lines. `documents.proposal` holds it; `jobs.result` holds ids and counts only.
  Confirm validates the body with `PayStubValues` / `PlanValues`, runs the
  arithmetic gate in `calc/pay_stub.py` (422 `pay_stub_unbalanced` with
  `details`), and stores the body's values, never the proposal's.
- `PayStubOut` (`GET /pay-stubs`, the confirm response) adds the computed
  field `annual_salary_cents` (spec 005 rule 24a): gross times the pay periods
  a year, from `calc/pay_stub.py:annual_salary_cents` over
  `calc.pay_dates.PERIODS`, exact, null without a frequency, never stored. The
  web offers it as the starting salary in the plan details form, which saves
  it with `PUT /profile`; the API never writes the profile from a stub.
  It also adds `retirement_contribution_pct` (rule 24b): the retirement line as
  a share of gross, two places half up, from
  `calc/pay_stub.py:retirement_contribution_pct` over `calc.money.rate_pct`
  (the same arithmetic as spec 015's `actual_pct`), null without a positive
  gross, never stored. The 401(k) card starts from it when nothing is saved,
  and `POST /explain` states it beside the chosen rate (spec 008 rule 7a).
  `db/pay_stubs.py:newest_pay_stub` is the newest stub in that order.
- **The salary check** (spec 005 rule 24c, issue 221, migration `0023`):
  `profiles.salary_pay_stub_id` (a same-user composite key, `ON DELETE SET NULL
  (salary_pay_stub_id)`, written by hand) names the stub the saved salary was
  compared with; `PUT /profile` takes it (404 for a stub that is not the
  user's, `db/pay_stubs.py:find_pay_stub`). `ProfileOut.salary_review`
  (`app/salary_review.py`, computed on read) is set while the newest current
  stub's `annual_salary_cents` differs from `salary_cents` and from that
  stub's, all three to the nearest dollar (`calc/money.py:whole_dollars_cents`,
  issue 270), and `SalaryReview.annual_salary_cents` is the whole-dollar figure
  the person would save. The API never changes the salary; the web asks which to use.
- **One current stub per paycheck** (spec 005 rules 22a-22e, issue 190, migration
  `0020`). Confirm goes through `db/pay_stubs.py:add_confirmed`, which takes a
  per-user advisory lock and marks as superseded (`superseded_by_id`) the current
  stub of the same paycheck (same `employer_key`, pay date and period) and any
  current stub of a document the confirmed one replaced, along the replace chain.
  Read pay stubs only through `db/pay_stubs.py` (`current_pay_stubs()`,
  `NEWEST_FIRST`, `latest_pay_date`, `paid_between_count`, `confirmed_from`, the stub
  confirmed from each document, which gives `DocumentOut.superseded`, `employer_name` and
  `pay_date` for Link and `DocumentDetail.pay_stub`, rules 22f-22h): `test_boundaries`
  fails on a `select`/`select_from`/`get` of `PayStub` or SQL naming `pay_stubs`
  anywhere else. `uq_pay_stubs_current_paycheck` (partial unique index) is the
  backstop; `superseded_by_id` is a deferred same-user self reference, and the
  `pay_stubs_supersede_only` AFTER trigger plus a column grant keep every other
  value append-only. Tests confirm copies through the route with
  `tests/support/pay_stub_copies.py`; `make_pay_stub` twice with the same dates
  now hits the index, so give a second stub its own pay date.
- **Review progress** (spec 005 rules 23c-23e, issue 229): `PUT /docs/{id}/review`
  (`save_review`, 204) stores the Confirm screen's draft, `{fields: [{key, value,
  confirmed}]}`, in `documents.review_draft` (migration `0024`); `GET /docs/{id}`
  returns it as `review` while the document is reviewable. It is not confirmed data:
  nothing but the Confirm screen reads it, and confirm stores its own body. Confirm,
  replace, read again (`extract_document`) and retention (`store.expire_unconfirmed`)
  set it to null.
- **Confirmed values** (rules 22g and 22h, issue 243): every `DocumentOut` names what
  was confirmed from it (`employer_name`, `pay_date`, `plan_names`), and `GET
  /docs/{id}` of a confirmed document returns its `pay_stub` or `plans`, superseded
  or replaced or not. `routers/docs.py:_Confirmations` reads them for a whole list in
  one query per table.
- **Removing a row** (spec 005 rule 22j, issue 264; migration `0027_remove_documents`
  grants `authenticated` `DELETE` on `documents`, which `0003` left out):
  `DELETE /docs/{id}` (`remove_document`, 204) deletes a `failed` document with its
  blob, and retires a confirmed copy whose stub a newer confirm superseded the way a
  Replace does (`_retire`, with `replaced_by_id` the superseding stub's document from
  `db/pay_stubs.py:superseding_document`). The `pay_stubs` row stays: an older copy's
  `superseded_by_id`, the profile's `salary_pay_stub_id` and the check-in's
  `paycheck_id`s point at it, and deleting it would rename findings. Anything else is
  409 `document_in_use` (a current stub, the newest benefits summary) or
  `document_in_progress` (not confirmed yet); `DocumentOut.can_remove`
  (`routers/docs.py:can_remove`) is the one place the rule lives, and the web offers
  Remove from it. A benefits summary a newer confirmed summary superseded is retired the
  same way, as replaced by the newest (`db/benefits.py:newest_confirmed_summary`), and
  its `benefits_plans` rows stay (spec 013 rule 14a, issue 311).
- **One spelling per employer** (rule 20a, issue 264): `add_confirmed` stores the
  employer name as the user's earliest stub with that `employer_key` spelled it
  (`db/pay_stubs.py:known_employer_name`), inside the confirm's advisory lock, so
  "ACME CORP" confirmed after "Acme Corp" reads "Acme Corp" on every screen; a blank
  name, or a name with another key ("Acme Corp."), is stored as sent.
- Refusal, a spent budget, no readable page or no model (no gateway, or
  `LLMMisconfigured`: the API rejected the key or the model id) make the
  document `manual_entry_required` on the first attempt; schema and other API
  errors retry and the last attempt falls back to manual entry. The handler
  writes its outcome only while the document is still `extracting` under its
  job. Any other error on the last attempt (spec 005 rule 13a, issue 330) writes
  `manual_entry_required` (`extraction_failed`) first and then re-raises, so the
  job dies with the error on record and the document is never left `extracting`
  with nothing to read it again; `can_read_again` is also true for an
  `extracting` document whose job is dead or missing, and `POST /docs/{id}/extract`
  queues a new one.
- **Reading again** (spec 004 rules 32-37, issue #163): `no_model`, `budget`
  and `extraction_failed` say the reading was unavailable, so `POST
  /docs/{id}/extract` reads such a document again (same limit, same redacting
  pipeline from the stored bytes); `refused` and `no_readable_page` are what
  reading it gave, so it is 409 `document_already_read`. `DocumentOut.
  can_read_again` (`routers/docs.py:can_read_again`, over `READ_AGAIN_REASONS`)
  is the one place the rule lives; the web offers Read again from it.
- `AppError` takes `details` (machine-readable, e.g. the confirm diff) and
  `headers` (e.g. `Retry-After`). Money types and two-place percentages shared
  by calculators and request models live in `calc/types.py`.
- **Entry limits** (spec 007 rules 2a and 2b, issue 238): what a person may
  type is bounded tighter than `Cents`, so a typo is a 422 naming the range,
  never an overflow's 500. Put the limit on the field's type as an
  `EntryLimit` (`yearly(what)`, `monthly(what)`, `per_paycheck(what)`, or one
  of its own like W-4 Step 3's), whose sentence is the message and whose
  maximum lands in `openapi.json` (the web mirrors it in `lib/entry-limits.ts`
  and a test reads it back). Stored inputs are read with
  `model_validate(..., context=STORED)`, which skips entry limits, so a version
  saved under an older limit still reads; `tests/unit/test_stored_inputs.py`
  fails on a read without it outside `POST /calc/*` and `POST /decisions`.
  `tests/unit/calc/test_entry_limits.py` checks every input within the limits
  computes.
- Swagger UI is at `/api-docs`: `/docs` is the documents API.
- The request clock is the `Now` dependency (`app/deps.py:get_now`); tests
  override it to freeze time (the upload rate limit is per clock hour, UTC).
  A route that needs a date takes `Day` (`get_day`), never `now.date()`.

### The person's day (spec 019, issue 232)

- `profiles.time_zone` (migration `0026_the_persons_day`) is the IANA zone the
  browser last reported through `PUT /profile/time-zone` (`put_time_zone`;
  the web's `TimeZoneSync`), validated against `zoneinfo.available_timezones()`
  (the `tzdata` package, so every host knows the same zones) and at most 64
  characters. `PUT /profile` neither takes nor changes it. Unset or no longer
  known (logged without the name) means `DEFAULT_TIME_ZONE`,
  `America/New_York`.
- `db/person_day.py` is the one answer to "what is today": `person_day(session,
  user_id, now)` reads the zone under RLS and returns `PersonDay(zone, today)`
  with `.month`, `.day_of(moment)` and `.start_of(day)` (the day's first
  instant, in UTC); `person_day_at(now, zone_for(name))` when the zone is in
  hand; `day_in(moment, zone)` for a stored timestamp (a decision's
  `decided_on`). Routes take the `Day` dependency; job handlers and the sync
  pipeline call `person_day` in their user session. `GET /profile` answers
  `today` so the web never reads its own clock for a date.
- Every clock-derived date goes through it: the plan's `as_of` and
  `calendar_through`, `overdue` and `days_until`, the Spending and cash flow
  default periods, the check-in period and its `as_of`, recurring detection's
  today, a holding's fallback date, net worth's newest snapshot per day, the
  PDF's preparation date and file name, each decision's `saved_on` on the plan
  and the PDF, the birth year's upper bound. `build_plan` takes the `PersonDay`.
- Still UTC on purpose: the LLM budget day and the rate-limit hours (cost
  guards over every user alike), the `.ics` `DTSTAMP` (RFC 5545), retention
  and export expiry ages (durations), and stored timestamps.

## Calculators, decisions and explain (from M3)

Specs 006, 007 and 008. The flow: `POST /calc/401k-match` computes and saves
nothing, `POST /decisions` recomputes and saves the user's pick as a new
immutable version, `POST /explain` drafts, verifies and stores an
explanation, `GET /calendar` shows the check it implies.

- **Calculators** (`calc/`) are pure functions `f(Input) -> Result`: stdlib,
  `decimal`, `pydantic` and `calc` only, no floats (a test walks the AST),
  integer cents, `Decimal` rates under `calc.money.CONTEXT`, one
  `round_half_up` per output. Federal constants live in `calc/data/<year>.json`
  behind `tax_year(year)`; a year without a file is a validation error, never
  a silent fallback. Every calculator gets a spec example test per row and
  Hypothesis properties. Register a new one in `calc/registry.py` (keys are
  `calculator_kind` values) so `POST /decisions` can recompute it.
- **Decisions are immutable.** `POST /decisions` (`app/routers/decisions.py`)
  is the only writer: it validates the inputs, reruns the calculator, compares
  field by field with the client's result (422 `result_mismatch` with
  `details.fields`) and stores the server's `model_dump(mode="json")`. A new
  version supersedes the current one; conflicts are 409 `decision_conflict`
  from the unique indexes. The `decisions_immutable` trigger refuses every
  UPDATE and DELETE except the cascade from deleting the owner's
  `auth.users` row (`pg_trigger_depth() > 1` and the owner gone). Side effects
  (the `election_check` calendar event, dismissing the superseded one) run in
  the same transaction.
- **A decision that needs review** (spec 007 rules 19a-19e, issue 222).
  `app/decision_review.py:review` compares the inputs a step reads rather than
  asks (`CONTEXT_INPUTS`: the pay schedule, salary, tax year, filing status,
  age, match tiers, and for the W-4 the saved 401(k) rate and health premium),
  as stored, with what the step would send now (`load_context`, one read per
  request under RLS), and words each difference once with `verify.format`;
  an open salary question adds a `salary_unconfirmed` reason to every
  calculator that reads the salary. `DecisionOut.review` (current versions
  only), `PlanDecision.review` and `PlanCompleteness.needs_review` carry it;
  the PDF prints the reasons and `export/html.py:REVIEW_NOTE` in place of the
  figures. Computed on read, never stored: decisions are immutable.
- **Explain never shows an unchecked number.** `verify/` is plain code:
  `extract_numbers`, `AllowedNumbers.from_decision(inputs, result)` (keys with
  a `_cents` part are money, `_pct`/`_rate` parts are percentages) and
  `verify_explanation`. `verify/flow.py:run_explain` drafts, verifies, retries
  once with the verifier's feedback, then falls back to
  `verify/fallback.py`'s code-written text; every attempt is an
  `explanations` row. The context the model sees comes from
  `retrieval/context.py` (facts formatted with `verify/format.py`, which the
  verifier reads back), the seed IRS passages and the user's redacted benefits
  text.
- **The rate chosen is not the rate in effect** (spec 008 rule 7a, issue
  132). A decision's `contribution_pct` is what the person picked;
  `POST /explain` reads the newest stub in its first session
  (`db/pay_stubs.py:newest_pay_stub`, then `pay_stub_rate`) and passes
  its rate as `pay_stub_pct` to `retrieval/context.py:explain_setup`, which
  builds the context (facts `Contribution rate you chose` and `401(k)
  contribution rate your latest pay stub shows`), the allowed numbers
  (`context_numbers`) and the fallback, for the route and the eval suites
  alike. Which of the three cases holds is `calc/pay_stub.py:stub_rate`
  (`StubRate.CHOSEN`, `OTHER`, `NONE`), decided once; the context's note and
  the fallback's sentences are looked up by it. It never goes into the
  decision, which is immutable. The verifier checks numbers and citations
  only; whether drafts call the chosen rate the one in effect is the explain
  eval's `rate_framing` metric, read by `Gateway.judge_rate_claim`, not a
  check. The gateway sends `explain/v6` (v4, issue 204: shorter, whole
  dollars at $100 and over, no quoted passages; v5, issue 223: the costs
  below; v6, issue 284: about even, under W-4 withholding); fallback rows are
  `fallback/v6`.
- **Every 401(k) cost names its move, and none is zero** (spec 008 rule 7c,
  issue 223). `calc/k401.py:rate_change(data, from_pct)` (spec 006 rule 15) is
  what the chosen rate takes from each paycheck against another rate, signed,
  at the decision's marginal rate; `rate_costs(data, pay_stub_pct)` picks the
  two moves an explanation states, against the stub's rate and for the part
  above the full-match rate, None when a move does not apply or changes
  nothing. The facts say which move each cost prices (`More taken per paycheck
  before tax at the rate you chose than at the rate your latest pay stub
  shows`, `... to raise the rate you chose to the full-match rate` only when
  that is above zero, `... by the part of the rate you chose above the
  full-match rate`), and notes say why a cost is absent. So no 401(k) cost
  fact is ever zero, and `explain_setup` sets `AllowedNumbers.zero_cost` false
  for a 401(k) decision: `verify/zero_cost.py:zero_cost_claims` finds the
  sentences that say a cost is zero ("would cost no extra per paycheck") and
  `verify_explanation` fails the draft with `Verification.zero_cost_claims`
  (rule 14a), stored in the row's `verification` and on `VerificationOut`.
  This is the one wording the verifier reads; everything else about framing
  stays the eval's.
- **The entries' withholding is not the withholding in effect** (spec 008
  rule 7b, issue 181), the same pattern for a W-4 decision. The same read of
  the newest stub gives `pay_stub_withholding_cents`
  (`routers/pay_stubs.py:pay_stub_withholding`: its `federal_withholding_cents`
  when `calc/pay_stub.py:withholding_on_schedule` says it is on the decision's
  pay schedule, else None), read at explain time and never from the
  decision's own `current_withholding_per_paycheck_cents`.
  `calc/pay_stub.py:stub_withholding` (`StubWithholding.ENTRIES`, `OTHER`,
  `NONE`) is the one case; the facts (`Federal income tax these entries would
  withhold per paycheck`, `Federal income tax your latest pay stub withholds
  per paycheck`, and for `OTHER` the year and the refund or balance due at the
  stub from `calc/w4.py:at_withholding`), the notes, the allowed numbers and
  the fallback follow from it. The explain-w4 eval's `withholding_framing`,
  read by `Gateway.judge_withholding_claim`, measures the drafts.
- **An explanation goes out of date** (spec 008 rule 19a, issue 161). Every
  row of a run stores `context_digest`, the SHA-256 of the `ExplainContext` it
  was written from (`retrieval/context.py:context_digest`, `ExplainSetup.digest`).
  `GET /decisions/{id}/explanation` and `GET /plan` rebuild the context the
  decision would be explained from now (`routers/explain.py:current_setup`:
  citations, benefits passages, the newest stub's rate and withholding; reads only) and report
  `stale` (`is_stale`) when the digest differs, is null (rows before `0018`) or
  the row's `prompt_version` is not what a run writes now. `POST /explain`
  without `force` returns the latest verified row only while it is current. A
  row written in a test that should read as current needs the current digest
  and versions (`tests/support/plan_user.py:current_digest`).
- **An explanation is written when the decision is saved** (spec 008 rule
  20a, issue 266). `POST /decisions` queues the `explain.write` job
  (`app/decision_effects.py:queue_explanation`, idempotency key
  `explain.write:<decision id>`, payload `{"decision_id"}`) in the save's
  transaction for every calculator `is_explainable` says the route explains,
  and answers with `DecisionSaved.explain_job_id`; every `DecisionOut` names
  the job too (`explain_job_id`, looked up by the key), so the Why page follows
  it with `useJob` after a reload. `jobs/handlers/explain_write.py` runs the
  route's flow under `user_session_for`: `app/explanations.py` holds what the
  two share (`is_explainable`, `current_setup`, `is_stale`,
  `latest_explanation`, `explanation_rows`); the handler reads in one user
  session, calls `verify/flow.py:run_explain` with `Services.explainer` and no
  session open, and stores the attempts in a second. It writes only when a run
  is due by rule 20 (`{"status": "current"}` otherwise), skips a decision a
  newer version replaced, one that is gone or a calculator it does not
  explain (`{"status": "skipped", "reason"}`), and with no gateway writes
  nothing (`{"status": "no_model"}`), as the route is 503. It does not count
  against `ratelimit.EXPLAIN_RUNS`; the save's own limit and the gateway's
  daily budget bound it. Migration `0028_explain_write_job` adds the label.
  Tests that save decisions through the API and then run a `Worker` once get
  these jobs first: `tests/support/plan_user.py` drops them after seeding
  (it writes the explanations by hand), and a test's worker without an
  `explainer` ends them as `no_model`. Decisions saved before the job existed
  (issue 283): each scheduler tick runs `scheduler.queue_explanation_backfill(connection, limit)`,
  which queues the same job (key from `app/explain_jobs.py`, the one light
  module the save and the scheduler both import) for up to
  `EXPLAIN_BACKFILL_PER_TICK` (20) current explained decisions with no
  `explanations` row and no job under the key, oldest first (result
  `explanations_queued`); a fallback or stale row is the person's to redo.
  Migration `0029_explanation_job_attempts` keeps a compact owner-scoped marker
  per enqueued decision after 30-day job pruning. Save and backfill create it
  atomically with the job; backfill also excludes it, so a dead job without an
  explanation is never queued again after retention.
- **Error messages are for people** (spec 008 rule 22a): no `snake_case` or
  `SCREAMING_CASE` words, no enum `.value` or `!r` in an f-string;
  `tests/unit/test_error_messages.py` walks every `AppError` call. Name a
  calculator or document type in words; put a provider code in `details`. A
  validator's `ValueError` leaves as the whole message (`errors.validation_message`), so
  write it as a sentence too.
- **No transaction across a model call.** `POST /explain` takes `UserSessions`
  (a factory, `app/deps.py`): read in one session, call the gateway with none
  open, write in a second. `LlmGateway` is lazy, so a 404 or a stored current
  verified explanation needs no model; an unconfigured model is 503 `llm_unavailable`.
  A run that reaches the model counts against `ratelimit.EXPLAIN_RUNS` (30 per
  clock hour, 429 with `Retry-After`); stored answers, 404s and 503s are free.
- **IRS passages** are curated in `db/seed/irs_citations/<prefix>.yaml`,
  quoted exactly from irs.gov (under 80 words, `...` for omissions, every part
  verified against the live page; `verified: false` entries are not loaded).
  `make seed` upserts them; `irs_citations` is read-only to users.
- Tests that need the passages take the `seeded_citations` fixture. Flow and
  route tests script the model with `llm.gateway.ScriptedGateway` (a
  `FakeGateway` that answers from a list of replies, errors or `None` for the
  default fake answer) through `app.dependency_overrides[get_llm_gateway]`.
- `GET /spending/summary` is one `GROUP BY category` under RLS rolled up by
  the pure `calc/spending.py:summarize`; buckets are
  `sync/categories.py:CATEGORY_BUCKETS`. Each category's money out and money
  in come back as separate magnitudes (`CategorySum.out_cents`, `in_cents`,
  `out_count`) because income counts money in only (spec 007 rule 22a): an
  `income` row that is money out (the Plaid sandbox's GUSTO PAY) is left out
  of every total and reported as `income_outflows_ignored_cents`, so
  `income_cents` is never negative. Spending buckets still net refunds.
  Only `checking`, `savings` and `credit` rows are read (rule 21a,
  `SPENDING_ACCOUNT_KINDS` in `db/accounts.py`, with the join and predicate
  helpers `transaction_account()` and `active_account_of(kinds)`): a loan's,
  investment's or retirement account's own ledger (a loan books the payment
  that left checking as money in, and interest as money out) is in no total
  and reported as `ledger_rows_skipped` (`count`, `net_cents`); a new
  `AccountKind` must join one of the two sets. Recurring detection (spec 009
  rule 1a) and `GET /transactions?cash_accounts_only=true` (the Spending
  screen's list, spec 003 rule 17) read the same accounts.
  A share of income is null with no income or when its size would exceed
  1,000.0 (`calc.spending.MAX_SHARE_PCT`, rule 25).
  `tests/support/sandbox_history.py:link_sandbox` runs a recorded sandbox
  item through `run_sync` and the seed rules for tests that need that shape:
  `RECORDED` (`user_good`) or `DYNAMIC` (`user_transactions_dynamic`, five
  loans; `tests/fixtures/plaid/recorded/dynamic`).

## Logging and operations (from M4)

- `app/logs.py` is the one logging setup: JSON lines on stderr (`ts`, `level`,
  `logger`, `message`, then fields), plain text only when `APP_ENV=development`
  on a TTY. `configure_logging()` for CLIs and the worker; `app.serve api`
  hands `logging_config()` to uvicorn, whose own lines then share the format;
  a bare `uvicorn app.main:app` gets it from `ensure_logging()` in the lifespan.
- Log fields with `extra={...}` or bind them with `log_context(...)`; ids,
  counts and durations only. Never tokens, headers, request bodies, document
  bytes, extracted values or secrets.
- `app/request_log.py` writes one `app.request` line per request (`method`,
  `path` without the query, `status`, `duration_ms`, `request_id`, `user_id`
  once the token verified) and returns `X-Request-Id` (kept from the request
  when it is a plain token, else generated), also on unhandled 500s. The worker
  logs each run (`job_id`, `kind`, `user_id`, `attempt`, `outcome`,
  `duration_ms`) and binds them for the handler's own lines; a job that goes
  `dead` logs at ERROR with its traceback. A database error is cut to the
  driver's first line everywhere it shows (spec 001 rule 28, issue 321):
  `jobs/queue.py:error_text` for `last_error` and the `error` field, the
  formatters' tracebacks and Sentry's `before_send` through
  `app/logs.py:scrub_database_error` (no `[SQL: ...]`, `[parameters: ...]` or
  `DETAIL:`), and every engine has `hide_parameters=True`.
- Sentry (`app/sentry.py`) runs only when `SENTRY_DSN` is set (Render's env
  group; blank everywhere else, and tests blank it), from `create_app` and
  `jobs.worker.main`, tagged `component=api|worker`. No PII, no request
  bodies, no frame locals; `before_send` drops bodies, cookies and
  `Authorization`. Without a DSN `sentry_sdk` is never imported.
- `GET /health` adds `worker: ok | stale` and `last_tick_at` from
  `jobs/scheduler.py:worker_health` (a running job's heartbeat or a succeeded
  tick in the last three tick intervals, 180 s, and when the last tick
  finished, null before any; read on the privileged connection; spec 002 rule
  38). It stays 200 when the worker is stale or the read fails. Tests point
  `get_queue_bind` at their connection (the `app` fixture does) or override
  `worker_state` with a `WorkerHealth`. Each step of the tick runs in its own
  savepoint and a failing step lands in the result's `errors`; the worker calls
  `ensure_tick` on startup and on every idle poll, so a dead tick restarts
  within one poll (issue 323).
- `app/keepalive.py` keeps the Render Free instance warm (issue 197): when
  `KEEPALIVE_URL` is set (Render only; blank elsewhere) `app.serve` runs a
  `Pinger` thread that requests the service's own public `/health` every 10
  minutes with plain `http.client`, logging `keepalive ping` with its status.
  The GitHub cron (`keepalive.yml`, two schedules off the top of the hour) only
  wakes an instance that did sleep. Tests pass a fake `fetch`.

## Recurring charges, cash flow and CSV import (from M5)

Specs 009 and 010. Migration `0005_checkins` adds `recurring_charges`,
`check_ins`, `check_in_findings` and the deferred keys `decisions.check_in_id`
(no ON DELETE action) and `explanations.finding_id`.

- **Recurring detection** (`sync/recurring.py`): `detect(charges, today)` is
  pure: money-out transactions (posted, on active cash accounts: rule 1a, so a
  loan's monthly interest is no bill) grouped by `merchant_norm`, the series is the
  charges within 15% of the group median, a cadence band (weekly 6-8 d,
  monthly 27-33 d, yearly 350-380 d) must hold three quarters of the gaps, and
  each cadence has a minimum length (4, 3, 2). Amount arithmetic is
  `calc/recurring.py`. `next_status` / `undetected_status` decide `status`;
  `new` and `changed` are sticky until the check-in (M8) sets `active`.
  `run_detection` writes under RLS and a per-user advisory lock; it never
  overwrites `merchant_clean` (the user's rename) or `user_status`, and deletes
  rows whose merchant has no charges left (unlink queues `recurring.detect`).
- Job handlers read time from `Services.clock` (`jobs/context.py`), so tests
  pass a fixed clock to the `Worker`.
- **`GET /cashflow`** (`app/routers/cashflow.py`): stage-1 lines per pay stub
  from the pure `calc/cashflow.py:withholding` (seven fixed lines with roles
  tax, retirement, health, other, plus role and period totals) and the
  spending summary through `spending.summary_for`, the same code as `GET
  /spending/summary`, so the two never disagree. Its `diagram` is the pure
  `calc/cashflow.py:diagram` over that withholding and summary (spec 010
  rules 5b and 5c, issue 236): every node (gross, lines, take-home or income
  deposited, other deposits, refunds, money taken out of savings, spending
  beyond income, not deposited, buckets, left over, categories) and every band
  in cents, balanced (`_pair` lays the sources and the uses side by side as
  two stacks of one height; it raises if their totals differ), so the client
  only draws. A category that nets to money in is no node: it is part of
  `refunds` or `savings_withdrawn`, and its bucket is drawn before it with
  `refunds_cents`. The check-in's cash flow carries the same `diagram`.
- **`GET /spending/months`** (`spending_months` in `app/routers/spending.py`):
  the first day of each month with a posted row on an active counted account
  or a confirmed pay stub (`db/pay_stubs.py:paid_months`), newest first; the
  Spending period picker offers only these (spec 010 rule 5d).
- **`POST /accounts/import`** (`app/routers/accounts.py`, `sync/csv_provider.py`):
  `parse_csv` checks the whole file before any write (422 `csv_invalid` with
  `details.errors` of `{row, column, message}`), converts to positive-is-out
  per the `sign` field, and derives `provider_txn_id` from date, amount,
  description and the occurrence number, so re-imports never duplicate. The
  route runs `run_sync` with `CsvProvider` inside the request's own session (no
  network, so one transaction); a stale cursor is 409 `import_conflict`. Its
  10 MB limit is a `BodyRule` of `BodySizeLimit` in `app/main.py`.
- The import answers `added` (rows new to the account) and `already_present` (rows
  whose `provider_txn_id` it already had, counted before the sync), so a re-import
  says it added nothing (spec 010 rule 15a, issue 231).
- **Roles by kind** (spec 002 rule 31a, issue 241): `db/enums.py:ROLES_BY_KIND` is
  the one table (checking: spending, emergency fund; savings: emergency fund; credit:
  spending; loan: none; investment and retirement: retirement). `AccountOut.
  allowed_roles` gives it to the client, `PATCH /accounts/{id}` refuses another role
  with 422 `role_not_allowed`, `ck_accounts_role_fits_kind` (migration `0025`, built
  from the table by `db/models.py:_role_fits_kind_sql`) holds the rows to it, and the
  sync's account upsert clears a role its new kind does not allow
  (`role_fits_kind`). A role of null with `is_active` true is "No role".
- `AccountOut.transaction_count` and `first_posted_at` (spec 002 rule 30a) come from
  one lateral aggregate in `routers/accounts.py:_accounts_query`; the Link screen
  reads them instead of a page of transactions per account.
- `AccountOut.provider` (`plaid` or `csv`, from the account's sync item) lets
  the client tell an imported account from a linked one: `POST
  /sync/items/{id}/sync` on a CSV item is 422 `not_plaid_item` (its sync job
  could only fail), and unlinking a CSV item is "Remove".
- `tests/support/spending_month.py` holds spec 007's September month, shared by
  the spending and cash-flow tests.

## Emergency fund, health plans and benefits (from M6)

Specs 011, 012 and 013. Migration `0008_goals_and_birth_year` revises
`0005_checkins`: `goal_status` and `goals.status`/`reached_at`, one
emergency-fund goal per user (`uq_goals_user_emergency_fund`), the calendar
kinds `goal_contribution` and `goal_review`, `profiles.birth_year` and
`benefits_plans.position`. No new table or function.

- **Calculators.** `calc/emergency_fund.py` (`POST /calc/emergency-fund`) and
  `calc/health_plans.py` (`POST /calc/health-plans`), both in
  `calc/registry.py` as `emergency_fund` and `health_plans`. The 401(k) takes
  the stub's rate as `pay_stub_contribution_pct` and answers rule 8a's signed
  `per_paycheck_change_from_stub_cents` pair (what the chosen rate takes against
  today's paycheck, `rate_change`; null without a stub rate, and payroll today
  rather than the decision, like the W-4's stub withholding). Essentials come
  in as an input; `calc/` never reads the database. HSA and HDHP constants
  live in `calc/data/2026.json` (`hsa`, Rev. Proc. 2025-19);
  `calc/brackets.py:marginal_rate` is shared with the 401(k) calculator.
  `calc/pay_dates.py:add_months` clamps to the month's end.
- **Decision side effects** live in `app/decision_effects.py`:
  `check_saveable` (a health-plan decision needs `selected_plan_index`, else
  422 `plan_not_selected`) runs before the version check, `apply` after the
  insert, in the same transaction. The 401(k) election check moved there; an
  emergency-fund decision upserts the goal and its `goal_contribution` and
  `goal_review` events; a health-plan decision with an `enrollment_deadline`
  creates that event. A superseded decision's events are dismissed.
- **Goals.** `GET /goals` (progress from the latest balance of the linked
  account) and `PATCH /goals/{id}` (status, contribution, linked account; an
  account the user cannot see is 404). A new contribution re-projects
  `target_date` through `decision_effects.reproject_goal`: the goal's
  decision's inputs at that contribution, the calculator and the first
  contribution date a save uses (spec 011 rule 17a, issue 165); the decision
  and its events stay as they are.
- **Benefits** (spec 013). `extract_benefits/v2` returns
  `BenefitsSummaryExtraction` (plans, match tiers as printed, vesting); v1 and
  `BenefitsExtraction` stay for the ledger. `ingest/proposal.py` turns the
  bands into cumulative tiers with `calc.k401.cumulative_bounds`, so the model
  never adds. Every proposal carries `kind`; read stored ones with
  `Proposal.stored(data, document_type)`. Confirm writes plans with their list
  `position` and, when the body has `retirement`, only the profile's
  `match_tiers` and `vesting_years`. `GET /benefits-plans`
  (`app/routers/benefits.py`) lists the most recently confirmed summary first.
- **Explain for health plans.** Facts are numbers only; plan names and usage
  go in `retrieval/context.py:health_notes`. `name_numbers` lets digits in a
  plan's name pass the verifier, and `AllowedNumbers` matches money by
  magnitude. A negative net cost is written as an amount ahead, `$403.00 ahead`
  (`verify/format.py:net_cost`, spec 012 rule 17), in the facts, the fallback and
  the PDF, where the plan's cost figures have kind `net_cost`. Citations:
  `db/seed/irs_citations/health_plans.yaml`. An emergency-fund decision has no
  IRS citation to give, so explaining one is 422 `explanation_unavailable`.
- **Birth year.** `profiles.birth_year` (1900 to the person's year less 14,
  `latest_birth_year(day.today.year)`, the upper bound checked in `PUT /profile`) settles spec 006 open question 2; the
  401(k) calculator still takes `age`, which the client derives as
  `tax_year - birth_year`.

## W-4 withholding (from M7)

Spec 014. Migration `0009_w4_calendar_kind` revises `0011_no_model_reason` and
adds the `calendar_kind` label `w4_submit`; no new table or function.

- **Calculator.** `calc/w4.py` (`POST /calc/w4`, `w4` in `calc/registry.py`):
  Pub 15-T Worksheet 1A per paycheck, the projected tax from
  `calc/brackets.py:income_tax`, the refund (negative is a balance due), its
  standing (rule 10b: `refund`, `due` or `about_even` within 50 cents a paycheck
  over the year, the rounding Pub 15-T allows payroll; `projected_standing`,
  `current_standing`, `suggested_standing`, from `standing(refund_cents,
  periods)`) and a whole-dollar Step 4(c) or 4(b) suggestion closest to zero. The 401(k) rate
  and the health premium per paycheck are inputs the client copies from the
  saved decisions; `calc/` never reads them. `expected_deductions_cents` keeps
  the projection honest when a Step 4(b) entry is only a withholding
  adjustment; `other_jobs_*` feed the projection, never this job's withholding.
  `current_withholding_per_paycheck_cents` (the newest confirmed stub's
  `federal_withholding_cents`, copied by the client; null for none) gives rule
  10a's `current_annual_withholding_cents` and `current_refund_cents`: the
  refund or balance due if every paycheck withholds that, against the same
  tax, so the two refunds differ only by `(withholding_per_paycheck_cents -
  w0) * P`. It never touches the suggestion. Both result fields default to
  null so results stored before them still validate
  (`json_schema_serialization_defaults_required`, so the schema still lists
  them as required). Stubs store no year-to-date figures, so the comparison
  assumes every paycheck of the year withholds the same. `at_withholding(data,
  result, w0)` is rule 10a on its own, over a stored result; `w4()` and the
  explanation (spec 008 rule 7b) both use it.
- **Constants.** `calc/data/pub15t_<year>.json` behind `calc.data.pub15t(year)`
  (Worksheet 1A line 1g and the annual STANDARD and Step 2 checkbox tables,
  column B implied by the next row). `tests/unit/calc/test_pub15t_data.py`
  rebuilds every row from the year's brackets and standard deduction, so a
  typo in either file fails. A year needs both files.
- **Decision effect.** `decision_effects._w4`: one `w4_submit` event ("Give your
  employer your updated Form W-4") due the next expected pay date; a new
  version dismisses the old one.
- **Explain.** `retrieval/context.py` has W-4 facts (numbers only) and
  `w4_notes` (no digits), both beside what the newest stub withholds (spec 008
  rule 7b, above); `verify/fallback.py` writes the W-4 fallback. **About even**
  (spec 014 rule 10b, issue 284): where the stored result's `projected_standing`
  (or `suggested_standing`, or `calc/w4.py:standing` over `at_withholding`'s
  refund at the stub, read only for a result that carries standings,
  `verify/fallback.py:at_stub_standing`) is `about_even`, `_refund_facts` gives
  no refund fact, the note says about even (`ABOUT_EVEN_NOTE`,
  `STUB_ABOUT_EVEN_NOTE`, `SUGGESTED_ABOUT_EVEN_NOTE`), the fallback says "you
  would come out about even at tax time" and `explain/v6` tells the model to say
  so and work out no figure. A result stored before the rule follows the sign.
  Citations: `db/seed/irs_citations/w4.yaml` (Pub 15-T web edition, the 2026
  Form W-4, IR-2025-103, the 401(k) Resource Guide). The verifier skips Form
  W-4 step numbers ("Step 2", "Steps 3") the way it skips "Form 1040".

## Check-ins, net worth and holdings (from M8)

Spec 015. Migration `0012_checkin_findings` (revises `0009_w4_calendar_kind`)
adds `check_in_findings.key` (`UNIQUE (check_in_id, key)`, index `(user_id,
key)`) and rebuilds `finding_action` as `done`, `dismissed`. No new table or
function. `0018_check_in_last_run_at` adds `check_ins.last_run_at` (rule 9a):
every run that creates or refreshes a check-in sets it to the job's clock, also
when nothing changed, and the screen's "We compared your pay stubs and spending
with your plan on" reads it, never `updated_at`, which moves only when the row
itself changes (issue #171). `0021_paycheck_change` folds the stored
`deduction_change` findings into their paycheck's `pay_change`, merges the
duplicates a newer copy of a stub made, and drops the label (rule 13a, issues
194 and 202). `0022_deadline_dates` adds `overdue_deadline` and keys each date
finding by its day, folding a reminder a newer decision version repeated
(rule 13b, issues 233 and 234).

- **Finders** (`checkin/findings.py`) are pure, one per `finding_kind`,
  `f(Facts) -> list[Finding]`; `all_findings` runs them in rule order. Facts
  and payloads are Pydantic models; the payload union is discriminated by
  `kind` and is what `FindingOut.payload` returns. Amounts come from
  `calc/checkin.py`; finders only compare cents and do date arithmetic.
  `checkin/facts.py` loads the facts (and the plan targets) under RLS.
- **Keys.** A finding's `key` names the event it reports. The engine
  (`checkin/engine.py`) reconciles a refresh by key: a key on another of the
  user's check-ins is dropped (reported once), a key already here is updated
  in place (the user's action stays), a condition (`election_mismatch`,
  `goal_off_pace`, `upcoming_deadline`, `overdue_deadline`) nobody produces any more is retracted
  unless handled, events are kept unless their subject is gone (a recurring
  finding whose charge an unlink removed, a `pay_change` about a stub that is no
  longer current). Pay stub keys name the paycheck, not the row: `paycheck_id`
  is the first copy of a paycheck (`db/pay_stubs.py:paycheck_ids`), so a newer
  copy updates the same finding in place (issue 194). One `pay_change` per
  paycheck carries gross pay and every deduction line that moved
  (`deductions`, issue 202). Date keys name the date, never the event row:
  `{kind}:{calendar_kind}:{due_at}`, so a newer decision version's reminder on
  the same day updates the finding in place (issue 234). Surfacing sets `new`/`changed` recurring
  charges `active`; the engine holds `checkin:{user}` then
  `recurring.detect:{user}` advisory locks so it never interleaves with
  detection.
- **Dates** (`db/calendar.py`, spec 015 rule 24). An event is open while its
  status is `upcoming` and no date finding about its kind and day has a user
  action (`open_events`, `settled_by_finding`); nothing writes the event's
  status from a finding. The facts, `GET /calendar` and the plan's calendar
  read open events only, the facts and the plan with no lower bound, so a
  passed date is an `overdue_deadline` finding (`alert`) and `overdue: true`
  on `CalendarEventOut` (`routers/calendar.py:event_out`). `days_until` is the
  one count of days; callers pass the person's today (spec 019).
- **A saved decision refreshes the dates** (spec 015 rule 25, issue 260).
  `POST /decisions` calls `checkin.engine.refresh_dates(session, user_id,
  now=now)` after `decision_effects.apply`, in the same transaction: under the
  `checkin:{user}` lock, when the person's month has an open scheduled
  check-in, it runs only `upcoming_deadline` and `overdue_deadline` over
  `checkin.facts.load_events` as of the person's today (kept in the month) and
  reconciles against that check-in's date findings only (`DATE_FINDINGS`),
  through the same `_reported_elsewhere` and `_write` the job uses. It sets
  `as_of`, leaves `last_run_at`, consumes no recurring flags and queues no job.
  The W-4 saved again used to leave "Give your employer your updated Form W-4"
  overdue from the old payday next to Coming up's new one.
- **Records** (rule 9b). No run reaches a check-in after its month, so its
  findings are a record of `as_of`, stored on the row by each run
  (`check_ins.as_of`, migration `0026`, kept inside the month by
  `ck_check_ins_as_of_in_period`): the person's day of the run, held to the
  month (`checkin.engine.run_date`); `past` says the month ended. `FindingOut.charge_gone` marks a
  recurring finding whose charge row is gone (`checkin.engine.charge_gone`).
- **Jobs.** `checkin.monthly` (`jobs/handlers/checkin.py`), payload `{"period":
  "YYYY-MM-01", "trigger": "schedule" | "sync"}`, dated `run_date(period,
  person's today)`. `schedule.tick` queues one per `auth.users` row for that
  person's own month (their zone from `profiles`, read on the privileged
  connection; one INSERT per distinct month) with key
  `checkin.monthly:YYYY-MM` (result `checkins_queued`), so near midnight UTC
  one person's November and another's October are both right; a user whose
  month's job died is queued again by the next tick under `checkin.monthly:YYYY-MM:2`,
  then `:3`, and no more (`CHECKIN_ATTEMPTS_PER_MONTH`, `month_keys`; a check-in
  the person built with Check in now ends it; pruning keeps every attempt key of a
  current month; issue 399); `recurring.detect`
  queues a `sync` refresh after writing when the month's check-in is open.
  A `sync` job never creates a check-in, and a completed one is not refreshed.
- **Routes.** `GET /check-ins`, `GET /check-ins/{id}` (findings by severity,
  `cash_flow`: `GET /cashflow`'s body for the month to date via
  `routers/cashflow.py:cash_flow_for`, plus `calc/cashflow.py:against_plan`
  lines, each with a `status` from `plan_status`: `on_plan` within
  `max(5% of plan, $25)`, beyond it what the side means for the line
  (`PLAN_DIRECTIONS`: `ahead | behind` on `savings` and `retirement`, where
  more is better; `over | under` on `health`, whose premium should match),
  null without a plan; the spending buckets have no plan (the emergency
  fund's `monthly_essentials_cents` sizes the fund, it is no spending target,
  issue 269); the deposits
  line is `income`, "Income deposited", and with no stub in the period the
  `retirement` and `health` plans are null with `needs_pay_stub`), `POST
  /check-ins` (`check_in_now`, 202 `{job_id, check_in_id}`: queues the
  month's keyed job, or once it has started a refresh shared by repeated
  requests; `checkin/engine.py:queue_check_in_now`; the scheduler and the
  route share `checkin_key` and `monthly_payload`), `PATCH /check-ins/{id}/findings/{fid}` (`done | dismissed | null`;
  `settle_status` completes or reopens the check-in), `GET /net-worth?months=`
  and `GET /holdings` (`routers/net_worth.py`, sums in `calc/net_worth.py`;
  `credit` and `loan` are the liability kinds, `LIABILITY_KINDS`, and `KINDS`
  follows `AccountKind`'s order, which a unit test checks),
  `GET /calendar?from=&to=`.
- Tests: `tests/unit/checkin/` (finders from the spec table, reconcile),
  `tests/integration/checkin/` (job, tick, refresh, routes, check in now) on
  the November user in `tests/support/november.py`, and `test_check_in_records.py`
  (spec 015's October user: decisions saved through the API, Check in now on
  three days, records, overdue dates, settling a date, a new version's reminder,
  a save refreshing the open check-in's dates), with the worker and job
  readers in `tests/support/checkin_jobs.py`; factories `make_decision` (with a
  chosen `created_at`), `make_goal`, `make_check_in`, `make_finding`,
  `make_calendar_event`.

## The plan and its export (from M9)

Spec 016. Migration `0013_plan_export_job` (revises `0012_checkin_findings`)
adds the `job_kind` label `plan.export`, `jobs UNIQUE (id, user_id)` and the
table `plan_exports` (`enable_rls`, SELECT and INSERT only).

- **`GET /plan`** (`app/plan.py:build_plan`, shared with the worker): the
  current decisions in `calculator_kind` order with `figures` (fields copied by
  their path, `inputs.x` or `result.plans[i].y`; no arithmetic, a test follows
  every key; the W-4's `refund` figure carries `standing` from the stored
  `result.projected_standing`, spec 014 rule 10b, so `verify/format.py:refund`
  and the web's `refundText` print "About even" with no cents where the W-4 card
  does, issue 284), the explanation status from the latest row (`verified`,
  `fallback`, `none`) with its citations and `stale`, `GET /goals`'s goals (`goal_out`),
  open events (`db/calendar.py`) due by today + 90 days, the overdue ones
  included and marked, ordered by `due_at`, `kind`, `id`, the newest pay stub and `completeness`. A total the plan needs belongs
  in `calc/`, not here.
- **`GET /plan/calendar.ics`** (`export/calendar.py`, standard library):
  every event in any status, `UID` = event id, all-day `DTSTART;VALUE=DATE`,
  `STATUS:CANCELLED` for dismissed, TEXT escaping, CRLF, folding at 75 octets
  without splitting a UTF-8 character. Each `calendar_kind` needs a sentence in
  `DESCRIPTIONS` (a test fails otherwise). `.gitattributes` keeps `*.ics`
  fixtures byte for byte.
- **PDF.** `POST /plan/export` queues `plan.export` (`enqueue_unless_queued`,
  payload `{}`); `jobs/handlers/plan_export.py` builds the plan in one user
  session as of the person's day at `Services.clock`, stores that day as the
  job result's `prepared_on` (the download is named
  `first-paycheck-plan-<prepared_on>.pdf`; an export from before has none and
  keeps its UTC `created_at` date), renders `export/templates/plan.html.j2`
  (`export/html.py`, Jinja2, autoescaped, numbers via `verify.format`) with
  `export/pdf.py` (WeasyPrint imported inside the function, URL fetcher refuses
  everything) with no session open, and stores it in a second session; a rerun
  keeps the first PDF. `GET /plan/export/{job_id}` streams it only when the job
  is a succeeded `plan.export` of the user and the row exists, else 404.
- **The Plan page's words** (spec 016 rule 11a, issue 239). The PDF says what the web
  Plan page says: `export/html.py:CALCULATOR_TITLES` is the web's `CALCULATOR_LABELS`
  ("401(k) match", "W-4, federal only"), the paycheck lines are the "Your paycheck"
  card's, each decision shows "Saved <saved_on>" (`PlanDecision.saved_on`, the person's day of
  `created_at`, which the Plan page prints too; no version number), the explanation
  lines are the Plan page's (`EXPLANATION_LABELS`) and, on page 2, the Why page's notes
  (`WHY_LABELS`), and an emergency fund (not `is_explainable`) prints no explanation line.
  A word change on either side changes the other; `web/.../plan/plan-pdf-words.test.ts`
  reads `tests/fixtures/export/plan.html` to catch a name or paycheck label that drifts.
- **Worker only.** `app/` never imports `export.html`, `export.pdf`, `jinja2`
  or `weasyprint`, and `import app.main` loads none of them
  (`tests/unit/test_boundaries.py`). `export/store.py` is the only module that
  touches `plan_exports`; `expire_old` runs in the scheduler tick (7 days),
  before the tick prunes finished jobs, whose DELETE keeps a job with an export
  through the store's `still_exported(job_id)` condition (the FK cascades).
- **Look.** Page 1 is the plan, page 2 starts with the calendar and "Why, with
  sources" (citation URLs printed in full). Ledger ink on white, hairlines, no
  fills or images, US Letter, `DejaVu Sans` first (the image installs
  `fonts-dejavu-core`; `XDG_CACHE_HOME=/tmp/app-cache` gives fontconfig a writable
  cache as the `app` user).
- **Tests.** The plan user (`tests/support/plan_user.py`) saves all four
  decisions through the API at 2026-10-21 15:00 UTC and writes fixed
  explanations. `tests/fixtures/export/plan.html` is the expected page byte for
  byte; review a template change by rendering it and replacing the fixture.
  Postgres stamps `decisions.created_at` with the test transaction's real start,
  so `test_plan_html.py:plan_of` sets every decision's `created_at` (and its
  `saved_on`, in the person's zone) to `NOW` before rendering; without it the printed saved dates change every day the suite runs.
  PDF tests take the `weasyprint` fixture: they skip when pango cannot load and
  fail in CI, which installs pango and runs `tests/*/export` in the image too.
  On macOS run them with `DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib uv run
  pytest ...` (make's shell drops `DYLD_*` variables).

## Account deletion and unlinking (from M10)

Spec 017. Migration `0014_delete_account_fn` (revises `0013_plan_export_job`)
adds `public.delete_user_account(uuid)`; no new table.

- **`DELETE /me`** (`app/routers/account.py`, operation `delete_account`):
  read the user's Plaid tokens in one user session, remove each item at Plaid
  with no transaction open (`sync/revoke.py:remove_at_provider`, best effort:
  errors are logged with the item id, never returned), then call
  `delete_user_account(sub)` in a `ServiceSessions` session (`SET LOCAL ROLE
  app_api`). The function is `SECURITY DEFINER`, executable only by `app_api`
  (`db.rls.restrict_function`), and deletes the `auth.users` row; every user
  table cascades, decisions through spec 007 rule 9, jobs with them. 204, also
  when the account is already gone.
- `OptionalPlaid` / `OptionalCipher` (`app/deps.py`) are None when Plaid or the
  token key is not configured, so deletion and unlinking never 503 on Plaid.
  The `app` fixture overrides `get_optional_plaid_client` with `fake_plaid` too.
- A write under a deleted account's still-valid token fails on
  `fk_<table>_user_id_users`; `app/errors.py` answers 401 `account_deleted`
  instead of a 500 (`is_missing_owner`; a test checks every key's name).
- **Unlinking** (`DELETE /sync/items/{id}`) follows the same read, revoke,
  delete order with two `UserSessions`, then queues `recurring.detect`, which
  drops charges with no transaction left and refreshes the open check-in. It
  returns 200 `{recurring_job_id}` (that job, or the one already queued) for
  the client to poll; a repeat is 404 and queues nothing. The
  engine retracts an unhandled `recurring_*` finding whose
  `recurring_charge_id` is gone (`checkin.engine.subject_gone`), like a cleared
  condition. A sync queued for the item succeeds as `item_missing` even on a
  worker with no provider (the handler builds the provider lazily).
  `tests/integration/test_unlink.py` runs the whole path on the November user.
- `tests/support/full_user.py:populate_every_table` writes a row in every user
  table; `test_account_deletion` lists the tables from `information_schema` and
  fails when a table has no row there, so add one for every new user table.

## Rate limits and body sizes (from M10)

Every route that is not a GET has an entry in
`app/ratelimit.py:WRITE_ROUTE_POLICIES`: a `Limit` or the reason it needs none.
`tests/unit/test_write_route_policies.py` fails on a write route without one,
and on an `api/openapi.json` operation whose `429` response does not match its
policy (declare it with `error_responses(..., 429)` exactly when the route
consumes a `Limit`), and `tests/integration/test_rate_limits.py` checks each limit (one request
counts one; a full window is 429 `rate_limited` with `Retry-After` and writes
nothing). Limits are per user and per clock hour (UTC), counted in
`rate_limit_counters` inside the request's transaction, so a request that fails
(including the 429 itself) does not count. Every request counts, including one
that returns an already-queued job.

| Route (operation) | Per user per hour | Why |
|---|---|---|
| `POST /docs` (`upload_document`) | 10 | stores up to 10 MB (spec 004) |
| `POST /docs/{id}/extract` (`extract_document`) | 20 | each queues a Sonnet call; the daily LLM budget is the second guard |
| `POST /explain` (`explain`) | 30 runs that reach the model | spec 008; stored answers are free |
| `POST /decisions` (`save_decision`) | 60 | each writes an immutable version |
| `POST /plan/export` (`export_plan`) | 10 | each queues a WeasyPrint render and stores a PDF |
| `POST /check-ins` (`check_in_now`) | 10 | each queues a check-in run (finders, reconcile, writes) |
| `POST /sync/link-token` (`create_link_token`) | 30 | a Plaid call |
| `POST /sync/items` (`link_item`) | 10 | Plaid exchange plus an initial sync |
| `POST /sync/items/{id}/sync` (`sync_item`) | 30 | a Plaid `/transactions/sync` per job |
| `POST /accounts/import` (`import_csv`) | 20 | parses up to 10 MB and syncs inside the request |

No limit, with the reason in the table: `POST /docs/{id}/confirm` (once per
document), `DELETE /docs/{id}` (removes one of the user's own rows, bounded by
the upload limit), `DELETE /sync/items/{id}` (deletes what links created),
`DELETE /me` (once per account), `POST /sync/webhook` (no user; signature
first, bounded body, deduplicated queueing), the four `POST /calc/*` (pure
computation on bounded validated bodies) and the small own-row updates
(`PATCH /accounts/{id}`, `/transactions/{id}`, `/recurring/{id}`,
`/goals/{id}`, `/check-ins/{id}/findings/{fid}`, `PUT /profile`, `PUT
/docs/{id}/review`).

Bodies: `app/body_limit.py:BodySizeLimit` refuses a declared `Content-Length`
over the limit before reading, and counts streamed bytes so a chunked body is
cut off too (`BodyTooLarge`, an `HTTPException` FastAPI lets through its body
parsing). `POST /docs` and `POST /accounts/import` allow 10 MB plus multipart
overhead (`file_too_large`); every other body 1 MB (`body_too_large`), which
also bounds the Plaid webhook before its signature check.

## Testing

- `make test-api`. Unit tests need nothing; integration tests need
  `TEST_DATABASE_URL` (a disposable local Postgres) and are skipped without it,
  except in CI where a missing URL fails the run.
- `tests/conftest.py` pins the environment (`APP_ENV=test` ignores `.env`),
  migrates the test database once, wraps each test in a transaction that is
  rolled back, inserts `user_a` and `user_b` into `auth.users`, and provides
  `client_as(user)` (a TestClient sending a signed ES256 JWT) plus `app_api_url`
  for tests that must connect exactly as production does.
- Calculator tests come from the spec's hand-worked examples, plus Hypothesis
  properties (`derandomize=True` in CI). The profiles (`ci`, `dev`, both with
  no deadline) are registered and loaded once by
  `tests/support/hypothesis_profiles.py`; a test module never registers or
  loads one (profiles are global, so it would change every module imported
  after it). A module that wants more examples puts
  `@settings(max_examples=...)` on its tests;
  `tests/unit/test_hypothesis_settings.py` checks what each test runs with.
- Marks: `plaid_sandbox` and `llm_live` call real services and are excluded by
  default (`-m "not plaid_sandbox and not llm_live"`). They read keys through
  `tests.support.env.live_credential` (the pinned environment blanks them) and
  skip when none are set.
- Anything that touches Postgres lives under `tests/integration/` (queue,
  pipeline, gateway ledger, routes), even when the plan calls it a unit test.
- The `app` fixture replaces Plaid with `tests/support/fake_plaid.py`; sync
  tests use `tests/support/fake_provider.py`, rows come from
  `tests/support/factories.py` (written as the owning user, under RLS).
- `tests/rls/test_cross_user.py`: every new route needs a `ROUTE_CASES` entry
  (user B against user A's data); a meta-test fails on any uncovered route.
- Plaid fixtures in `tests/fixtures/plaid/` are hand-written scenarios (pagination, modified and removed rows); `tests/fixtures/plaid/recorded/` holds real sandbox responses, scrubbed, for shape tests. The hand-written ones are in Plaid's
  response shapes; `scripts/record_plaid_fixtures.py` re-records them from the
  sandbox when keys are available. `tests/unit/test_fixture_secrets.py` fails
  on any token, key or configured live credential in a committed fixture.
- OCR tests take the `tesseract` fixture (`tests/conftest.py`): they skip on a
  laptop without the binary and fail when `CI` is set. The `ingest-in-docker`
  CI job runs `tests/unit/ingest` and `tests/integration/ingest` inside the
  image against its pinned Debian tesseract (`api/Dockerfile`, target `test`).
- Documents for ingest tests are built in memory by `tests/support/documents.py`
  (a hand-written text PDF, Pillow-rendered pages, a scanned-PDF wrapper);
  `tests/support/spy_gateway.py` is a `FakeGateway` that records what it was
  sent and can refuse or fail.
- Coverage gate in CI: 85%.

## Running

```
cd api && uv run uvicorn app.main:app --reload     # or `make dev` from the root
cd api && uv run python -m jobs.worker              # or `make worker`
cd api && uv run python -m app.serve                # API plus worker in one process tree (Render Free)
cd api && uv run python -m app.serve api            # the API alone, as Render runs it (JSON logs)
cd api && uv run alembic upgrade head               # or `make migrate`
docker build -f api/Dockerfile -t first-paycheck-api .   # from the repo root
```
