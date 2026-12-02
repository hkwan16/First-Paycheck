# 002: Sync pipeline, Plaid, webhooks and jobs

Status: Implemented, M1; the sandbox user fields of rule 27 added after M10; rules 9a, 11a and 11b (transactions Plaid has not made available yet, and the page log) added after issue #213. Rule 30a (each account's transaction count) and rules 31a-31c (roles by account kind; clearing a role) added for issue 241, replacing rule 31's "a role does not depend on the account's kind". The live Plaid sandbox tests (`tests/integration/test_plaid_sandbox.py`, marked `plaid_sandbox`) pass against Plaid's sandbox with the keys in `.env`, last run on 2026-11-01 for `user_good`, `user_transactions_dynamic` and a `user_custom` item with no transactions; `scripts/record_plaid_fixtures.py` recorded `tests/fixtures/plaid/recorded/`.

## Goal

Bring a user's bank data into First Paycheck and keep it current. A linked institution becomes a `sync_items` row with an encrypted Plaid access token; a background job pulls its accounts, transactions, balances and holdings through one provider interface and writes them with idempotent upserts; a verified Plaid webhook or a manual request queues the next incremental sync. Code: `api/sync/` (`provider.py`, `pipeline.py`, `crypto.py`, `plaid/`), `api/jobs/` (`queue.py`, `worker.py`, `scheduler.py`, `registry.py`, `handlers/`), routes in `api/app/routers/{sync,accounts,jobs}.py`, migrations `0002_core` and `0006_webhook_fn` (spec 001).

## Inputs

| Input | Type | Valid range |
|---|---|---|
| Plaid `public_token` | string from Plaid Link | 1-512 characters; exchanged once |
| `sandbox_institution_id` | string | Only while `PLAID_ENV=sandbox`, for example `ins_109508` (First Platypus Bank) |
| `sandbox_username` | string, optional | 1-64 characters; only with `sandbox_institution_id`; Plaid's sandbox user, `user_good` when absent |
| `sandbox_password` | `SecretStr`, optional | 1-65,536 characters; only with `sandbox_username`; never logged, stored or echoed |
| `institution_name` | string, optional | 1-200 characters, from Link's `onSuccess` metadata |
| Provider pages | `TransactionPage` (below) | Any number of pages; `has_more` false on the last |
| Plaid amounts | JSON numbers in dollars | Parsed as `Decimal`, never `float` |
| Webhook request | raw body bytes plus the `Plaid-Verification` header | Body up to 1 MB |
| `PLAID_TOKEN_KEY` | comma-separated Fernet keys, newest first | At least one key |

## Outputs

- `SyncProvider` DTOs (`api/sync/provider.py`), all money as integer cents:
  `ProviderAccount(provider_account_id, name, kind, mask)`,
  `ProviderTransaction(provider_txn_id, provider_account_id, posted_at, amount_cents, merchant_raw, merchant_clean, pending)`,
  `RemovedTransaction(provider_txn_id, provider_account_id)`,
  `TransactionPage(added, modified, removed, next_cursor, has_more, update_status)`,
  `ProviderBalance(provider_account_id, balance_cents)`,
  `ProviderHolding(provider_account_id, security_id, name, ticker, quantity, value_cents, cost_basis_cents, as_of)`.
- `SyncResult` from `run_sync`: counts of accounts, added, modified, removed, skipped transactions, balance snapshots and holdings, plus `outcome` (`synced`, `stale`, `item_missing`, `login_required`). It is the `sync.*` job's `result`.
- Rows in `sync_items`, `accounts`, `transactions`, `balance_snapshots`, `holdings`, `jobs` (spec 001).
- Routes (all JSON, errors as `{"error": {"code", "message"}}`, another user's row is 404):

| Route | Success | Errors |
|---|---|---|
| `POST /sync/link-token` | 200 `{link_token, expiration}` | 503 `plaid_unavailable` |
| `POST /sync/items` | 201 `{item, job_id}`; queues `sync.initial` | 409 `item_already_linked`, 422, 502 `plaid_error`, 503 |
| `DELETE /sync/items/{id}` | 200 `{recurring_job_id}`; queues `recurring.detect` | 404 |
| `POST /sync/items/{id}/sync` | 202 `{job_id}`; queues `sync.incremental` | 404, 422 `not_plaid_item` |
| `POST /sync/webhook` | 200 `{status: "ok"}` | 401 `invalid_webhook` |
| `GET /accounts` | 200 list with latest balance, role and `provider` | - |
| `PATCH /accounts/{id}` | 200 updated account | 404, 422 |
| `GET /jobs/{id}` | 200 `{id, kind, status, progress, result, last_error, created_at, finished_at}` | 404 |

`GET /transactions` and `PATCH /transactions/{id}` are specified in spec 003.

## Rules

### Provider interface and Plaid mapping

1. `SyncProvider` has four methods: `fetch_accounts()`, `fetch_transactions(cursor)` returning one `TransactionPage`, `fetch_balances()`, `fetch_holdings()`. The pipeline is the only caller; Plaid and the later CSV provider both implement it.
2. **Dollars to cents.** Plaid JSON is parsed with `parse_float=Decimal`; `cents = (dollars * 100).quantize(1, ROUND_HALF_UP)`. `ROUND_HALF_UP` rounds a tie away from zero, so `-0.005` becomes `-1`.
3. **Sign.** Plaid's convention is kept unchanged: `amount_cents > 0` is money out (spec 001 rule 21). Balances are the provider's `current` balance (falling back to `available` when `current` is null); an account with neither is skipped for that sync.
4. **Account kinds** from Plaid `type`/`subtype`:

   | Plaid type | Subtype | `account_kind` |
   |---|---|---|
   | `depository` | `savings`, `money market`, `cd`, `hsa` | `savings` |
   | `depository` | anything else | `checking` |
   | `credit` | any | `credit` |
   | `loan` | any (`auto`, `mortgage`, `student`, `home equity`, `line of credit`, ...) | `loan` (a liability like `credit`; its balance is the amount owed, spec 001 rule 22) |
   | `investment` | `401a`, `401k`, `403B`, `457b`, `ira`, `roth`, `roth 401k`, `sep ira`, `simple ira`, `keogh`, `pension`, `retirement`, `thrift savings plan`, `tsp`, `lif`, `lira`, `rrsp`, `rrif`, `tfsa` | `retirement` |
   | `investment` | anything else | `investment` |
   | `other` or unknown | any | skipped, logged; its transactions are skipped too |

5. **Merchant fields.** `merchant_raw` is Plaid's `name`; `merchant_clean` is `merchant_name` (null when Plaid has none); `merchant_norm` is `normalize_merchant(merchant_raw)` (spec 003).
6. **Masks** keep only a 2-4 digit mask; anything else is stored as null (spec 001 check).
7. **Balances** come from `/accounts/get` (Plaid's cached balances, refreshed with each transactions update), fetched once per sync and shared by `fetch_accounts` and `fetch_balances`. `/accounts/balance/get` (a real-time, per-call billed product) is not used.
8. **Holdings** come from `/investments/holdings/get`. Plaid errors meaning "this item has no investments" (`PRODUCTS_NOT_SUPPORTED`, `NO_INVESTMENT_ACCOUNTS`, `PRODUCT_NOT_ENABLED`, `INVALID_PRODUCT`, `ADDITIONAL_CONSENT_REQUIRED`) return an empty list. `as_of` is the holding's `institution_price_as_of`, else the sync date. `quantity` stays a `Decimal`.
9. **Plaid errors** become typed exceptions: `PRODUCT_NOT_READY` raises `RetryLater`; `TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION` raises `PaginationMutated`; `ITEM_LOGIN_REQUIRED` raises `ItemLoginRequired`; every other error raises `PlaidError(code, type, message, request_id)`. No exception message ever carries an access token or a request body.
9a. **Transactions not available yet.** A `/transactions/sync` answer whose `next_cursor` is the empty string raises `TransactionsNotReady(update_status)`, whatever its `transactions_update_status` says. Plaid documents the empty cursor as "transactions are not yet available", and the sandbox sends it with every status: in the first seconds after a link it answers `NOT_READY`, then `INITIAL_UPDATE_COMPLETE` and even `HISTORICAL_UPDATE_COMPLETE` with no rows and an empty cursor, and only a few seconds later the rows and a cursor (8 of 9 `user_good` links probed on 2026-11-01, issue #213; the ninth went from `NOT_READY` straight to rows). An item that has no transactions at all never gets a cursor: it answers `HISTORICAL_UPDATE_COMPLETE` with an empty cursor for as long as it is asked (observed for 75 s, twice). `update_status` on a page is Plaid's `transactions_update_status` (null for a CSV page), kept for the log of rule 11b and never used to decide anything.

### Pipeline (`run_sync`)

10. **Read, fetch, write.** One short user session reads the item (cursor, encrypted token). Network calls run with no database transaction open. A second user session writes everything and commits once.
11. **Pagination.** Pages are fetched from the item's committed cursor until `has_more` is false. On `PaginationMutated` the pipeline discards every page fetched so far and restarts from the committed cursor, at most 3 restarts; a fourth raises `RetryLater`. (Plaid's documented recovery; it lives in the pipeline rather than the Plaid provider so every provider gets it.)
11a. **Waiting for the provider.** `TransactionsNotReady` (rule 9a) discards the pages fetched so far. While the item was linked less than 5 minutes (`TRANSACTIONS_READY_WINDOW`) before the sync's `now`, the pipeline raises `RetryLater` with a 120 s delay and writes nothing, so a first sync never ends as a successful empty sync while Plaid is still preparing the data. From 5 minutes on, the item is taken to have no transactions: accounts, balances and holdings are written, no transactions, the cursor stays as it was (null after a first sync, so the next sync starts from the beginning) and the outcome is `synced`. The window bounds the wait for an item with no transactions: with rule 34's delays the attempts of a `sync.initial` run about 0, 120, 240, 480 and 960 s after the link, so the fourth attempt is past the window and the job never dies of the wait. Rows Plaid makes available later reach the item through the `SYNC_UPDATES_AVAILABLE` webhook (rule 25) or a manual sync (rule 29).
11b. **Page log.** Each fetched page writes one INFO line, `transactions page`, with `sync_item_id`, the page's number from 1, its `added`, `modified` and `removed` counts, `has_more` and `update_status`. A `TransactionsNotReady` writes one INFO line, `transactions not available yet`, with `sync_item_id`, `update_status` and `retry` (true when the sync waits, false when it goes on without transactions). So `.e2e-stack/api.log` or the worker's log shows what the provider said on every sync.
12. **Cursor last.** The new cursor is written in the same transaction as the data, after every page has been applied, so a crash leaves the old cursor and the next run replays the same pages.
13. **Optimistic concurrency.** The write transaction locks the item (`SELECT ... FOR UPDATE`). If its cursor is no longer the one the fetch started from, another sync already advanced it: nothing is written and the outcome is `stale`.
14. **Upserts.** Accounts by `(sync_item_id, provider_account_id)`, updating `name`, `kind`, `mask`; `role` and `is_active` belong to the user and are never overwritten. Transactions by `(account_id, provider_txn_id)`, page by page in order: added, then modified, then removed. A modified transaction keeps its category when its `merchant_norm` is unchanged or its `category_source` is `user`; otherwise the category, source and confidence are cleared so categorization runs again. Removed transactions are deleted. Transactions for an unknown or skipped account are counted as `skipped`.
15. **Snapshots.** One `balance_snapshots` row per account per sync at `as_of` = the sync time; the table is append-only, so a duplicate `(account_id, as_of)` is skipped, never updated. Holdings upsert on `(account_id, as_of, security_id)`; holdings of a synced account and date that the provider no longer returns are deleted.
16. **Follow-up jobs.** After the write the item gets `cursor`, `last_synced_at = now()` and `status = 'active'`, and the pipeline enqueues `categorize.run` and `recurring.detect` for the user unless one of that kind is already queued.
17. **Missing item.** If the item was deleted before the job ran, the outcome is `item_missing` and the job succeeds. The provider is built only after the item is found, so this holds on a worker with no provider configured too (spec 017 rule 15).
18. **Login required.** `ItemLoginRequired` sets the item's `status` to `login_required`; the job succeeds with that outcome and is not retried.

### Token encryption (`sync/crypto.py`)

19. `PLAID_TOKEN_KEY` holds one or more Fernet keys, newest first. Encryption uses the first key; decryption tries each (`MultiFernet`), so a key can be rotated by prepending a new key, re-encrypting (`TokenCipher.rotate`), then removing the old one.
20. Decrypted tokens are `SecretStr`: they never appear in a `repr`, a log line, an exception message, a job payload or result, or a response. A wrong key or tampered ciphertext raises `TokenDecryptError`.

### Webhook (`sync/plaid/webhook.py`, `POST /sync/webhook`)

21. The `Plaid-Verification` header is a JWT. Its unverified header must have `alg == "ES256"` and a `kid`; any other algorithm (including `HS256` and `none`) is rejected before a key is fetched.
22. The key comes from `/webhook_verification_key/get` for that `kid`, cached for 24 hours. A key with an `expired_at` in the past is rejected.
23. The JWT's signature must verify with that key, its `iat` must be within 5 minutes of now (either direction), and `request_body_sha256` must equal the SHA-256 hex digest of the raw body (constant-time compare).
24. Any failure in rules 21-23 is 401 `invalid_webhook`, and nothing is queued.
25. A verified `TRANSACTIONS` webhook (`SYNC_UPDATES_AVAILABLE`, `DEFAULT_UPDATE`, `INITIAL_UPDATE`, `HISTORICAL_UPDATE`) or `HOLDINGS`/`INVESTMENTS_TRANSACTIONS` `DEFAULT_UPDATE` calls `enqueue_sync_for_plaid_item(item_id)`. Every other verified webhook is acknowledged and ignored. The response is 200 whether or not the item exists, so a webhook never reveals which items are linked.
26. `enqueue_sync_for_plaid_item(text)` is `SECURITY DEFINER`, `SET search_path = public, pg_temp`, revoked from `PUBLIC` and granted `EXECUTE` to `app_api` only (spec 001). The webhook route calls it inside a transaction that runs `SET LOCAL ROLE app_api` and has no other privilege. It inserts one `sync.incremental` job unless one for that item is already queued.

### Routes

27. `POST /sync/items` takes exactly one of `public_token` or `sandbox_institution_id`. The sandbox field is rejected with 422 unless `PLAID_ENV=sandbox`: Plaid's `/sandbox/public_token/create` exists only in its sandbox, so the shortcut can never reach a real bank there, and gating on the Plaid environment (not `APP_ENV`) keeps the deployed stack walkable until Plaid production is approved, after which it closes by itself. The access token is encrypted before it touches the database. A `provider_item_id` that is already linked is 409 `item_already_linked`. The response's `job_id` is the `sync.initial` job, whose idempotency key is `sync.initial:<item id>`. With `sandbox_institution_id` the body may also name the Plaid sandbox user to link: `sandbox_username` and `sandbox_password`, which the route passes to `/sandbox/public_token/create` as `options.override_username` and `options.override_password`. Without them Plaid links `user_good`. The sandbox picks the test data by username at any sandbox institution: `user_transactions_dynamic` (a checking account, a credit card and a loan with a history dated relative to today), `user_custom` (the password is a JSON configuration of the accounts and transactions to create), a user saved in the Plaid dashboard's Sandbox Studio (the username chosen there with any non-empty password) and persona users such as `user_credit_profile_poor`. The password is a Plaid test configuration, not a secret of the user's, but the request model reads it as a `SecretStr` and it is never logged, stored, or echoed in a response or an error message, the same handling as every other credential. Its limit is 65,536 characters because Plaid refuses a request body over 100,000 bytes and a JSON configuration's quotes are escaped again inside that body: the 91,747-character compact form of `evals/fixtures/recurring/custom_user.json` becomes a 105,049-byte request, which Plaid refuses. `sandbox_username` with `public_token` is 422, as is `sandbox_password` without `sandbox_username`.
28. `DELETE /sync/items/{id}` asks Plaid to remove the item (best effort: a Plaid failure, an undecryptable token or an unconfigured Plaid is logged, not returned) with no transaction open, then deletes the row; `ON DELETE CASCADE` removes its accounts, transactions, snapshots and holdings (spec 001 rule 25). The response's `recurring_job_id` is the `recurring.detect` job the unlink queues (or the one already queued), so the client can wait for it and then refresh recurring charges and the check-in. The full unlink path, including the derived data it retracts, is spec 017 rules 11-16.
29. `POST /sync/items/{id}/sync` returns the already-queued `sync.incremental` job for that item when there is one, otherwise a new one. A CSV item is 422 `not_plaid_item` and queues nothing: it has no provider to pull from (its data arrives only through `POST /accounts/import`, spec 010), so a queued sync could only fail.
30. `GET /accounts` lists the user's accounts ordered by institution, then name, each with its latest balance snapshot (`balance_cents`, `balance_as_of`, null when none), institution name and `provider` (`plaid` or `csv`, its sync item's provider), so a client can tell an imported account from a linked one: only a Plaid item can be synced on demand.
30a. **Transactions per account.** Each account in `GET /accounts` (and the `PATCH` and CSV import responses) also carries `transaction_count`, how many transactions it holds, pending ones included, and `first_posted_at`, the date of its oldest one (null with none), counted in the same query. The Link screen's "125 transactions since Sep 2026" reads them. Before this rule it read one page of `GET /transactions` per account (`limit=200`) and counted the rows, so it asked once per account and an account with more than 200 transactions could only say "200+".
31. `PATCH /accounts/{id}` accepts `role` (an `account_role` the account's kind allows, rule 31a, or null) and `is_active`; omitted fields are unchanged. Assigning `emergency_fund` moves it: the user's previous emergency-fund account loses the role in the same transaction (spec 001 allows one).
31a. **Roles by account kind** (issue 241). A role says what the account is for in the plan, so each kind takes only the roles that describe it:

    | Kind | Roles it can have | Why |
    |---|---|---|
    | `checking` | `spending`, `emergency_fund` | Money spent from day to day; some people keep the emergency fund in a checking account of its own |
    | `savings` | `emergency_fund` | Cash set aside: what an emergency fund is |
    | `credit` | `spending` | A card is spent with; it holds no savings |
    | `loan` | none | Money owed: not spent from, saved in or invested |
    | `investment` | `retirement` | Investments can be kept for retirement; their value moves, so they are no emergency fund |
    | `retirement` | `retirement` | |

    `AccountOut.allowed_roles` lists the roles the account's kind allows, in `account_role` order, so a client offers those and no others. `PATCH` with a role the kind does not allow is 422 `role_not_allowed` and changes nothing. The table lives in `db/enums.py` (`ROLES_BY_KIND`); the check constraint `ck_accounts_role_fits_kind` (migration `0025_account_role_fits_kind`) holds the database to it, and a test keeps the two equal. The migration first clears any role an account's kind does not allow: before issue 241 every kind was offered every role, so a loan could be marked the emergency fund, and the emergency fund card would have read its balance as savings. A sync never trips the constraint: when a provider reports an account under a new kind that does not allow its role, the upsert clears the role with it (`pipeline._upsert_accounts`).
31b. **Clearing a role.** `role: null` clears it and keeps the account active. The Link screen's role select offers no role (which sends `{role: null, is_active: true}`), the kind's roles and not used (`{role: null, is_active: false}`), so every choice can be undone; before issue 241 the select's "Choose a role" was a disabled option, so a role once set could only be swapped for another. The two "none" choices say what each does (issue 265), since the words alone did not tell them apart: "No role (counted in spending and net worth)" and "Not used (left out of spending and net worth)" for a checking, savings or credit account, whose transactions Spending reads (spec 007 rule 21a) and whose balance net worth counts (spec 015 rule 20); "No role (counted in net worth)" and "Not used (left out of net worth)" for an investment or retirement account, which Spending never reads. An inactive account is in neither.
31c. Every role select on Link is named for its account ("Role for Plaid Checking ··0000"), as Unlink is named for its institution (issue 242).
31d. **No role to choose, no picker** (issue 265). A kind with no roles (`allowed_roles` empty: a loan, rule 31a) shows no select, since its only choices would be the two "none" ones. Its row has one checkbox named for the account, "Count Plaid Mortgage in net worth", checked while `is_active`: unchecking it sends what "Not used" sends (`{role: null, is_active: false}`), checking it what "No role" sends (`{role: null, is_active: true}`), so the choice the select gave is kept. Beside it the row says where the account stands: "Money owed, counted against net worth" (a liability, spec 015 rule 20) while active, "Left out of net worth" once inactive.

### Jobs (`jobs/`)

32. `enqueue` runs in the caller's user session, under RLS. With an idempotency key, a second enqueue returns the first job instead of inserting (`ON CONFLICT DO NOTHING` on the partial unique index).
33. `dequeue` runs on the privileged connection: it claims the oldest due queued job with `FOR UPDATE SKIP LOCKED`, sets `status = 'running'`, `attempts = attempts + 1`, `started_at` and `heartbeat_at`. Two workers never claim the same job.
34. `complete` sets `succeeded`, `progress = 100`, `result`, `finished_at`. `fail` after the n-th attempt sets `dead` when `n >= 5`, otherwise `queued` with `run_after = now() + min(2^n * 30 s, 1 h)`. `RetryLater(after)` is a failure whose delay is `max(backoff, after)`. `PermanentFailure` (`jobs/errors.py`) is an error no retry can fix: a malformed payload, a kind with no registered handler (`UnknownJobKind`), a worker with no sync provider. A job that raises one is `dead` after the attempt that raised it, whatever `n`, with the error recorded (issue 331). `last_error` is the exception type and message, truncated to 500 characters.
35. The worker (`python -m jobs.worker`) polls every second when idle, runs each handler with `user_session_for(job.user_id)`, writes `heartbeat_at` every 30 s while a handler runs, and on SIGTERM or SIGINT finishes the current job and exits 0.
36. `schedule.tick` is a system job (`user_id` null). Under `pg_try_advisory_xact_lock(42)` it requeues `running` jobs whose heartbeat is more than 10 minutes old (as a failed attempt, so rule 34 applies), deletes succeeded ticks finished more than an hour ago, deletes `succeeded` and `dead` jobs finished more than 30 days ago except those spec 001 rule 30 keeps (reported as `pruned_jobs`), and queues the next tick 60 s later unless one is queued. A tick that cannot take the lock does nothing. Each step of a tick (the requeue, each prune, each retention step, the monthly check-ins, the explanation backfill of spec 008 rule 20a, reported as `explanations_queued`) runs in its own savepoint: a step that raises is rolled back alone and recorded in the tick's result under `errors` (step name to the error's type and message), the other steps still land and the next tick is still queued, so one broken step never stops the scheduler. The worker re-arms the tick whenever none is queued or running: on startup and after every job or idle poll (one query), so a tick that went `dead` restarts even while other jobs keep the worker busy (issue 323).
37. Handlers in M1: `sync.initial` and `sync.incremental` (`run_sync`), `categorize.run` (spec 003), `recurring.detect` (a stub until M5 that succeeds with `{"status": "not_implemented", "detected": 0}`), `schedule.tick`.
38. **Worker liveness** (M4). `jobs/scheduler.py:worker_status` reads, on the privileged connection, the newest `heartbeat_at` of a `running` job and the newest `finished_at` of a `succeeded` `schedule.tick`. The worker is `ok` when either is less than three tick intervals (180 s) before the database's `now()`, and `stale` otherwise, including when there is neither. A running handler heartbeats every 30 s and an idle worker ticks every 60 s, so a live worker is never three intervals quiet. `GET /health` reports it as `worker`, with `last_tick_at` (that newest `finished_at` of a succeeded tick; null before any), and stays 200 either way; when the privileged connection is not configured or fails, `worker` is `stale` and `last_tick_at` null.

## Hand-worked examples

| # | Test | Input | Expected |
|---|---|---|---|
| 1 | `test_cents_from_plaid_amounts` | `89.4`, `12`, `0.005`, `-0.005`, `4.335`, `-1234.567` | `8940`, `1200`, `1`, `-1`, `434`, `-123457` |
| 2 | `test_account_kind_mapping` | `depository/checking`, `depository/cd`, `credit/credit card`, `loan/student`, `loan/mortgage`, `loan/auto`, `loan/home equity`, `loan/line of credit`, `investment/401k`, `investment/brokerage`, `other/other` | `checking`, `savings`, `credit`, `loan`, `loan`, `loan`, `loan`, `loan`, `retirement`, `investment`, skipped |
| 3 | `test_two_pages_added_modified_removed` | Page 1 (cursor null): add t1 $12.00, t2 $5.50; page 2: modify t1 to $13.25, remove t2, add t3 -$1,000.00 | Rows t1 1325, t3 -100000; t2 absent; cursor = page 2's `next_cursor` |
| 4 | `test_cursor_saved_only_after_last_page` | Page 2 raises a provider error | Cursor still null; no transactions written |
| 5 | `test_rerun_is_idempotent` | Example 3 run twice from the same cursor | Same rows and values; one more balance snapshot per account |
| 6 | `test_mutation_restarts_from_committed_cursor` | Page 2 raises `PaginationMutated` once | Pages restart at the committed cursor; final rows as example 3 |
| 7 | `test_backoff_schedule` | Failures after attempts 1, 2, 3, 4, 5 | Delays 60 s, 120 s, 240 s, 480 s, then `dead` |
| 8 | `test_webhook_*` | Valid; body changed after signing; `iat` 6 minutes old; unknown `kid`; `alg: HS256` | 200; 401; 401; 401; 401 |
| 9 | `test_webhook_unknown_item_is_200` | Valid signature, `item_id` not linked | 200, no job queued |
| 10 | `test_an_empty_cursor_means_not_available_yet` | Plaid answers `added: []`, `has_more: false`, `next_cursor: ""` with `transactions_update_status` `NOT_READY`, `INITIAL_UPDATE_COMPLETE`, `HISTORICAL_UPDATE_COMPLETE`, `TRANSACTIONS_UPDATE_STATUS_UNKNOWN` or none | `TransactionsNotReady` carrying that status, for a first sync and for a sync from a cursor |
| 11 | `test_a_new_item_waits_for_its_transactions` | Item linked 1 s before `now`; the first page raises `TransactionsNotReady("INITIAL_UPDATE_COMPLETE")` | `RetryLater(after_seconds=120)`; no accounts, transactions or snapshots written; cursor still null |
| 12 | `test_an_item_past_the_window_syncs_without_transactions` | The same answer, item linked 5 minutes before `now` | `synced`, accounts and balances written, 0 transactions, cursor still null |
| 13 | `test_each_page_is_logged` | Example 3 | Two `transactions page` lines: page 1 added 2, modified 0, removed 0, `has_more` true; page 2 added 1, modified 1, removed 1, `has_more` false; both with the provider's `update_status` |
| 14 | `test_a_just_linked_item_never_syncs_empty` (live, `plaid_sandbox`) | Link `user_good`, run the sync every second until it stops raising `RetryLater` | `synced` with at least one transaction. Before rule 9a a sandbox sync polled every second ended `synced` with 0 transactions in 3 of 6 runs |

Arithmetic for example 1: `89.4 * 100 = 8940`; `0.005 * 100 = 0.5`, a tie, rounds away from zero to `1`; `4.335 * 100 = 433.5` to `434`; `-1234.567 * 100 = -123456.7` to `-123457`. Because the JSON is read as `Decimal`, `4.335` is exactly `4.335`, not `4.33499...` as a binary float.

Arithmetic for rule 11a's attempts (rule 34): after attempt 1 the delay is `max(2^1 * 30, 120) = 120`, after attempt 2 `max(120, 120) = 120`, after attempt 3 `max(240, 120) = 240`, after attempt 4 `max(480, 120) = 480`. So the attempts start at 0, 120, 240, 480 and 960 s; 0, 120 and 240 fall inside the 300 s window and 480 does not, one attempt before the fifth and last.

Arithmetic for example 7: `2^1 * 30 = 60`, `2^2 * 30 = 120`, `2^3 * 30 = 240`, `2^4 * 30 = 480`; the fifth failure reaches the limit of 5 attempts. The 1-hour cap (`2^7 * 30 = 3840 > 3600`) is never reached with 5 attempts but bounds a later change to the limit.

## Edge cases

- A page whose `added` list repeats a transaction already stored (a replay after a crash) updates it in place.
- A transaction removed by Plaid that was never stored is ignored.
- An item whose institution returns no investments yields zero holdings and no error.
- An item with no transactions at all retries for 5 minutes (rule 11a), then syncs its accounts and balances with no transactions and no cursor; each later sync finds it past the window and goes straight on without transactions.
- A cursor stored as the empty string before rule 9a (the first sync of issue #213) is sent to Plaid as is, which Plaid reads as a first call; the item is past the window, so it syncs whatever Plaid has.
- Plaid's first page may hold only its initial pull (the last 30 days) with the rest arriving on a later call, even when it says `HISTORICAL_UPDATE_COMPLETE` (5 of 6 `user_good` links followed on 2026-11-01 got the last 30 days first and the two months before on the next call, 3 of them under `HISTORICAL_UPDATE_COMPLETE`). The rows are real, so the sync takes them; the history reaches the item with the next sync (rule 11a).
- A webhook with no `Plaid-Verification` header, an unparsable JWT, or a body that is not JSON is 401 (signature first, then parsing).
- `POST /sync/items` with both or neither of `public_token` and `sandbox_institution_id` is 422.
- `POST /sync/items` with `sandbox_username` and `public_token`, or with `sandbox_password` but no `sandbox_username`, is 422, and Plaid is not called. A `sandbox_password` over 65,536 characters is 422. No 422 message contains the password: validation errors carry the field and the rule, never the value.
- A `user_custom` password that is not a configuration Plaid can read is Plaid's `INVALID_CREDENTIALS` (`ITEM_ERROR`), so the route answers 502 `plaid_error`. Plaid's message ("the provided credentials were not correct") does not repeat the password, and the route logs only Plaid's code, type, message and request id.
- `PATCH /accounts/{id}` with an empty body returns the account unchanged.
- A Plaid loan synced as `credit` before `0015_loan_account_kind` becomes `loan` on its item's next sync, because rule 14 updates `kind`; its role and active flag stay the user's. The migration cannot tell such an account from a credit card, so it changes no rows.
- A job whose kind has no registered handler is `dead` after its first attempt with `last_error` naming the kind (`UnknownJobKind`, a `PermanentFailure`, rule 34): no retry can give it a handler.

## Out of scope

- The CSV provider (M5) and Plaid update mode for re-authenticating a `login_required` item.
- Plaid production access, `/accounts/balance/get`, investment transactions.
- Pruning terminal jobs (spec 001 open question 4).
- Recurring detection beyond the stub (M5).
