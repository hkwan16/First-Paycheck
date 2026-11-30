# 016: The plan, its calendar file and the PDF export

Status: Implemented, M9 (backend). The web Plan screen reads `GET /plan` and downloads the two files. Issue 209 rewrote rule 3's labels that a first-time employee could not read ("Funded today", "Projected refund (negative is owed)", "Suggested Step 4(c) extra withholding per paycheck") and added the `refund` kind, so the W-4's refund or balance due reads "$0.02 refund" or "$3,918.70 due" instead of a signed amount under "Projected refund (negative is owed)". Issue 222 added rule 3a: a decision that needs review (spec 007 rules 19a-19e) is marked on the page and in the PDF, and its figures are not shown as current. Issue 233: the calendar lists the open dates that have passed, marked `overdue` (rule 6). Issue 239: the PDF's words disagreed with the Plan page and with themselves ("401(k) contribution" and "Form W-4" where the Plan page says "401(k) match" and "W-4, federal only", "Not explained yet" under an emergency fund, which is never explained, and "Saved so far 51.79%" in the decision beside "Saved so far No linked account" in its goal), so rule 11a gives the PDF the Plan page's words, and rule 3's last emergency fund figure became "Already saved when you decided". Issue 284: the W-4 card said "About even at tax time" (spec 014 rule 10b) while the Plan page and the PDF printed "$0.08 refund" for the same decision, so rule 3's `refund` figure carries the stored standing as `standing`, and about even prints "About even" with no figure.

## Goal

Show the user their whole plan in one read: the current version of every saved decision with the figures the calculator produced and whether its explanation was verified, their goals, what is due in the next 90 days and the pay stub the plan was built on. Give them the same plan as a printable PDF and their decision calendar as an iCalendar file they can import into any calendar app. Nothing here computes money: every figure is a field a calculator already produced, copied by its path. Code: `api/app/plan.py` (assembly and response models), `api/app/routers/plan.py` (routes), `api/export/` (`calendar.py` for the `.ics` text, `store.py` for `plan_exports`, `html.py` and `templates/plan.html.j2` for the page, `pdf.py` for WeasyPrint), `api/jobs/handlers/plan_export.py` (the `plan.export` job) and migration `0013_plan_export_job`.

## Inputs

| Route | Input |
|---|---|
| `GET /plan` | None. Today is the person's today at the request clock (`Day`, spec 019). |
| `GET /plan/calendar.ics` | None. `DTSTAMP` is the request's time (`Now`). |
| `POST /plan/export` | None (no body). |
| `GET /plan/export/{job_id}` | `job_id` (uuid): the job `POST /plan/export` returned. |

The data read, all under the user's RLS session: `current_decisions` and `decisions`, `explanations`, `irs_citations`, `goals` with the linked account's latest `balance_snapshots` row, `calendar_events`, `pay_stubs`, `jobs` and `plan_exports`.

## Outputs

### `GET /plan` returns `PlanOut`

| Field | Type | Meaning |
|---|---|---|
| `as_of` | date | The person's today (spec 019). |
| `calendar_through` | date | `as_of + 90 days`, the last due date `calendar` includes. |
| `completeness` | `PlanCompleteness` | `saved`, `missing` and `needs_review`: lists of `calculator_kind`, each in enum order (`emergency_fund`, `k401_match`, `health_plans`, `w4`). |
| `decisions` | list of `PlanDecision` | One per saved calculator, in enum order: `id`, `calculator`, `version`, `created_at`, `saved_on` (the person's day of `created_at`, spec 019 rule 3), `inputs`, `result` (as stored, spec 007 rule 3), `figures`, `explanation` and `review` (spec 007 rule 19b). |
| `goals` | list of `GoalOut` | Exactly what `GET /goals` returns (spec 011 rule 15). |
| `calendar` | list of `CalendarEventOut` | Open events (spec 015 rule 24) due on or before `calendar_through`: the overdue ones (due before `as_of`, `overdue` true) and those due from `as_of` on. |
| `pay_stub` | `PlanPayStub` or null | The newest current confirmed pay stub (spec 005 rule 22d): `id`, `employer_name`, `pay_frequency`, `pay_date`, `gross_cents`, `federal_withholding_cents`, `social_security_cents`, `medicare_cents`, `state_tax_cents`, `retirement_contribution_cents`, `medical_premium_cents`, `other_deductions_cents`, `net_cents`. |

`PlanFigure`: `key` (where the value comes from: `inputs.<field>` or `result.<field>`, with `[i]` for a list item), `label` (plain words), `kind` (`money`, `net_cost`, `refund`, `percent`, `count` or `text`), `value` (integer cents, a two-place percentage string, an integer, a string, or null) and `standing` (`refund`, `due`, `about_even` or null: spec 014 rule 10b's standing of a `refund` figure, copied from the stored `result.projected_standing`; null for every other kind and for a result stored before the rule).

`PlanExplanation`: `status` (`verified`, `fallback` or `none`), `id`, `concept`, `text`, `created_at` (all null for `none`), `citations` (`CitationOut`: `key`, `title`, `url`, `passage`, `source`; empty for `none`) and `stale` (spec 008 rule 19a; false for `none`).

### `GET /plan/calendar.ics`

`200`, `Content-Type: text/calendar; charset=utf-8`, `Content-Disposition: attachment; filename="first-paycheck-calendar.ics"`, the body per rules 12-17.

### `POST /plan/export`

`202` with `PlanExportQueued`: `job_id`. The client polls `GET /jobs/{job_id}` (spec 002) until `succeeded`.

### `GET /plan/export/{job_id}`

`200`, `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="first-paycheck-plan-<YYYY-MM-DD>.pdf"` (the job result's `prepared_on`, the plan's `as_of`; an export without one is named by the UTC date of its `created_at`, spec 019 rule 12), the PDF bytes. `404 not_found` otherwise (rule 22).

## Rules

### `GET /plan`

1. **One read, no arithmetic.** The route opens one RLS session and copies fields. It adds, subtracts, multiplies and divides no amount; a total the plan needs belongs in the calculator that owns it, with its own tests. Dates are moved only by `calendar_through = as_of + 90 days`.
2. **Decisions.** The rows of `current_decisions`, in `calculator_kind` order, with `inputs` and `result` exactly as stored. `completeness.saved` lists their calculators; `missing` lists the rest; `needs_review` lists the saved ones whose `review` is not empty.
3. **Figures** are chosen per calculator. The stored `result` (and `inputs`) are validated with the calculator's registered models (`calc/registry.py`) and the listed fields copied. Each figure's `value` equals the field its `key` names, so a test can check every figure by following its key. A figure's `kind` says how to write it: `money` is integer cents with their sign; `net_cost` is integer cents of a yearly net cost, where a negative value is written as an amount ahead ("$403.00 ahead", spec 012 rule 17), so a client picks the words by kind, never by key or label; `refund` is integer cents of a refund (positive) or a balance due (negative), written "$0.02 refund", "$3,918.70 due" or "Nothing due, no refund" (the PDF's `export/html.py:figure_value` through `verify/format.py:refund`, the web's `w4-format.ts:refundText`, the W-4 card's words), and when its `standing` is `about_even` (spec 014 rule 10b, issue 284) "About even" with no figure, as the W-4 card's headline says it: cents inside payroll's rounding band would claim a precision the projection does not have, and the page that saved the decision does not name them; `percent` is a two-place percentage string; `count` an integer or null; `text` a string.

    | Calculator | Figures, in order (`key`: label, kind) |
    |---|---|
    | `emergency_fund` | `result.target_cents`: Target, money; `inputs.monthly_contribution_cents`: Monthly contribution, money; `result.per_paycheck_contribution_cents`: Per paycheck, money; `result.months_to_target`: Months to reach it, count (null when not reachable in `horizon_months`); `inputs.current_balance_cents`: Already saved when you decided, money |
    | `k401_match` | `inputs.contribution_pct`: Your contribution, percent; `result.full_match_pct`: Contribution for the full match, percent; `result.employer_match_cents_current`: Employer match a year, money; `result.missed_cents`: Match you miss a year, money (the 401(k) card's own words) |
    | `health_plans` | for the selected plan `i = result.selected_index`: `result.plans[i].name`: Plan, text; `result.plans[i].<usage>_cost_cents` with `<usage> = inputs.expected_usage`: Expected cost a year at <usage> use, net_cost; `result.plans[i].annual_premium_cents`: Premiums a year, money; `result.plans[i].worst_case_cents`: Worst case a year, net_cost |
    | `w4` | `result.withholding_per_paycheck_cents`: Federal tax withheld per paycheck with your new W-4, money; `result.projected_tax_after_credits_cents`: Federal income tax for <tax_year>, money; `result.projected_refund_cents`: At tax time with your new W-4, refund, with `standing` from `result.projected_standing`; then, when `result.suggestion` is `increase_extra_withholding` or `decrease_extra_withholding`, `result.suggested_extra_withholding_cents`: Extra withholding per paycheck, W-4 Step 4(c), money; when it is `increase_deductions`, `result.suggested_deductions_cents`: Deductions, W-4 Step 4(b), money |

    The emergency fund's last figure is the balance the decision was worked out from, as it stood when the decision was saved. Its goal (rule 5) reports the linked account's balance now as "Saved so far" (spec 011 rule 16), a different number, so the figure says when it is from. Before issue 239 it was `result.funded_pct` under "Saved so far", and the PDF printed "Saved so far 51.79%" in the decision beside "Saved so far No linked account" in its goal.

3a. **A decision that needs review** (spec 007 rules 19a-19e, issue 222). Each `PlanDecision` carries the `review` reasons `GET /decisions` reports for it, and `completeness.needs_review` lists the calculators that have any. `figures` are still copied (rule 3: they are what was saved), but no surface presents them as current: their per-paycheck amounts were figured for a paycheck that may no longer exist (issue 222's health plan premiums read $104.00, $4.00 x 26, under a stub paid 24 times a year). The Plan page shows such a decision with a "Needs review" badge, the reasons' texts and a link to its step in place of its figures (spec 018 rule 5c), and its completeness badge reads "3 of 4 decisions saved, 3 need review" ("1 needs review"), never in the confirmed tone while any does; the side nav's "Plan and calendar" is done only when nothing is missing and nothing needs review. The PDF prints, in place of the decision's figures, "Needs review:" followed by the reasons' texts and "Its numbers were worked out before this changed, so they are not shown here. Open First Paycheck to review it and save it again." (`export/html.py:REVIEW_NOTE`: the Plan page's sentence, then the PDF's way back to the step).

4. **Explanation status** comes from the decision's latest `explanations` row by `(created_at, attempt)` (spec 008 rule 19): `verified` when it is verified, `fallback` when it is the fallback, `none` when there is no row (or, which a finished run never leaves, a row that is neither). `citations` are that row's keys resolved against the decision's calculator and `tax_year` (`retrieval.citations.for_calculator` and `by_key`): unknown keys are skipped, the row's order is kept. `stale` is spec 008 rule 19a's, read the way `GET /decisions/{id}/explanation` reads it (`app/routers/explain.py:is_stale` over `current_setup`), so the Plan page and the Why page never disagree.
5. **Goals** are built by the same function as `GET /goals`, oldest first.
6. **Calendar.** Open events (spec 015 rule 24) with `due_at <= calendar_through`, ordered by `due_at`, then `kind` (enum order), then `id`, each with `overdue` (due before `as_of`). Done and dismissed events, and those the person settled from a check-in finding, are left out. Before issue 233 the list started at `as_of`, so a W-4 hand-in nobody had marked done left the plan the day after it was due.
7. **Pay stub.** The confirmed pay stub with the greatest `pay_date` (ties: the newest `created_at`), or null when there is none.
8. **RLS.** Every read is the user's; another user's rows are invisible, so a user with none sees an empty plan.

### PDF export

9. **Queue.** `POST /plan/export` enqueues `plan.export` for the user with payload `{}` (spec 001 rule 28) through `jobs.queue.enqueue_unless_queued`, so a second click while one is waiting returns the same job.
10. **The job** (`jobs/handlers/plan_export.py`) reads the plan with `app.plan.build_plan` in one user session (`ctx.user_session()`, RLS), as of the person's today at the job clock (`Services.clock`, spec 019), renders it with no session open, and stores the bytes in a second user session. Its result is `{"size_bytes": n, "prepared_on": "YYYY-MM-DD"}`, the plan's `as_of`. A rerun of the same job (a stale requeue after the bytes were stored) keeps the first export and renders nothing.
11. **Template.** `api/export/templates/plan.html.j2` (Jinja2, autoescaped) renders `PlanOut`; the preparation date it prints is the plan's `as_of`. Page 1 is the plan: the title, the employer and preparation date, the pay stub's figures, each saved decision with the date it was saved, its figures (or, for one that needs review, rule 3a's note) and its explanation status, the calculators still to decide, and the goals. Page 2 starts with the next 90 days (rule 6's events, an overdue one marked "Overdue") and then "Why, with sources": for each decision with an explanation, its concept and text and, for every citation, the title, the IRS document name and the full URL printed as text. A stale explanation (spec 008 rules 19a and 19b) is labeled "Written before some of your information changed. Open Why in First Paycheck to update the explanation." on both pages, and page 2 prints only that label for it, no concept, text or sources. Money is written `$1,234.56` (`verify.format.dollars`), a `net_cost` figure the same way unless it is negative, then as `$403.00 ahead` (`verify.format.net_cost`, spec 012 rule 17), a `refund` figure as `$0.02 refund`, `$3,918.70 due` or `Nothing due, no refund`, percentages `4%` (`verify.format.percent`), dates `Oct 31, 2026`. The page carries no ids and no times of day. Its dates are the person's days (spec 019): the preparation date is the plan's `as_of`, each decision's saved date is `PlanDecision.saved_on` (the person's day of its `created_at`, `PersonDay.day_of`), and the calendar's due dates are plain dates. So the same plan renders to the same HTML.

11a. **The Plan page's words** (issue 239). The PDF is the Plan page on paper, so where the two say the same thing they use the same words, and every label is one a person in their first job can read (no version numbers, no "calculator" or "verified"):

    | Where | The PDF prints | As the Plan page says |
    |---|---|---|
    | Calculator names (decision heads, "Why, with sources", the calendar, the ones still to decide) | Emergency fund, 401(k) match, Health plan, W-4, federal only (`export/html.py:CALCULATOR_TITLES`) | `web/src/lib/decisions.ts:CALCULATOR_LABELS` |
    | A decision's head | "Saved Oct 21, 2026" (`saved_on`, the person's day of `created_at`), never "Version 2" | the "Saved Oct 21, 2026" badge, from the same `saved_on` |
    | "Your paycheck" | Pay date, Gross pay, Federal withholding, Social Security, Medicare, State tax, 401(k), Medical premium, Other deductions, Take-home pay | the "Your paycheck" card's tiles and lines (`plan-format.ts:PAYCHECK_LINES`) |
    | Explanation, verified | "Explained under Why, with sources. We checked every number in it against the decision you saved." | "Read the explanation" |
    | Explanation, fallback | "We could not write this explanation. Open Why in First Paycheck to try again." | "We could not write this explanation. Try again on its page" |
    | Explanation, none | "No explanation yet. Open Why in First Paycheck to write one." | "No explanation yet. Write the explanation" |
    | Explanation, stale | rule 11's label | "Written before some of your information changed. Update the explanation" |
    | An emergency fund's explanation | nothing: it is never explained (spec 011, spec 008 rule 19b) | nothing |
    | Missing calculators | "Still to decide: Health plan, W-4, federal only." | the "Still to decide:" notice |
    | The calendar | "Next 90 days", then "Through Jan 19, 2027." or "Nothing is due by Jan 19, 2027." | the "Next 90 days" card |
    | A goal with no balance (no linked account, or none read yet) | no "Saved so far" row | no progress line |

    On page 2 a current explanation's line is the Why page's note: "We checked every number here against the decision you saved." for a verified one, and "We could not write an explanation that matches your numbers, so here are the numbers you saved." for a fallback, whose text is those numbers. The footnote reads "First Paycheck worked out every amount from your confirmed pay stub and what you entered. It covers federal income tax only, not state tax. Not tax advice." A web unit test (`web/src/components/screens/plan/plan-pdf-words.test.ts`) reads `api/tests/fixtures/export/plan.html` and fails when its calculator names or paycheck labels differ from the Plan page's.
12. **Print-safe Ledger look.** Ink `#16181D` text on white, secondary text `#3F4650` and `#5B6370`, hairlines `#D0D3D9`; no background fills, shadows, images or screenshots; US Letter with 0.6 in margins; `"DejaVu Sans"` first in the font stack (the Docker image installs `fonts-dejavu-core`); a footer with "Page n of m".
13. **Rendering** is `export/pdf.py:render_pdf(html) -> bytes`, which imports WeasyPrint inside the function. Only the worker calls it; the API process never imports `weasyprint`, `export.pdf` or `export.html` (`tests/unit/test_boundaries.py`).
14. **Storage.** `plan_exports` (migration `0013_plan_export_job`): `job_id uuid` primary key, `user_id` (as convention), `bytes bytea NOT NULL` with `CHECK (octet_length(bytes) > 0)`, `content_type text NOT NULL` with `CHECK (content_type = 'application/pdf')`, `created_at timestamptz NOT NULL DEFAULT now()`; foreign key `(job_id, user_id) -> jobs(id, user_id) ON DELETE CASCADE`, for which `jobs` gains `UNIQUE (id, user_id)`; index `(created_at)` for retention. `enable_rls("plan_exports", privileges=("SELECT", "INSERT"))`. `export/store.py` is the only module that touches the table.
15. **Retention.** The scheduler tick deletes exports older than 7 days (`export/store.py:expire_old(connection, now)`, on the scheduler's privileged connection), as it expires unconfirmed uploads (spec 004 rule 21). The tick then prunes finished jobs (spec 001 rule 30) and keeps any job an export row still points at (`export/store.py:still_exported(job_id)`, an `EXISTS` condition the store builds so it stays the only module that names the table), so a PDF is never lost to the cascade before its 7 days; the job goes on the tick after its export.
16. **Download.** `GET /plan/export/{job_id}` returns the bytes when, under RLS, the job exists, is a `plan.export` job, has `succeeded`, and its export row still exists. Anything else, including another user's job, is `404 not_found`.
17. **The job kind.** `job_kind` gains `plan.export` (migration `0013_plan_export_job`, which also creates the table). The downgrade drops the table, deletes `plan.export` jobs and rebuilds `job_kind` with its earlier labels.

### `GET /plan/calendar.ics` (RFC 5545)

18. **All events.** Every `calendar_events` row of the user, in any status, ordered by `due_at`, `kind`, `id`, so a re-import updates or cancels what an earlier import added.
19. **Calendar.** `BEGIN:VCALENDAR`, `VERSION:2.0`, `PRODID:-//First Paycheck//Plan calendar//EN`, `CALSCALE:GREGORIAN`, `METHOD:PUBLISH`, `X-WR-CALNAME:First Paycheck`, the events, `END:VCALENDAR`.
20. **Event.** `BEGIN:VEVENT`, `UID:<event id>@first-paycheck`, `DTSTAMP:<now, UTC, YYYYMMDDTHHMMSSZ>`, `DTSTART;VALUE=DATE:<due_at, YYYYMMDD>` (an all-day event; with no `DTEND` it lasts that one day, RFC 5545 section 3.6.1), `SUMMARY:<title>`, `DESCRIPTION:<the kind's sentence>`, `STATUS:CANCELLED` for a dismissed event and `STATUS:CONFIRMED` otherwise, `END:VEVENT`. Each `calendar_kind` has one fixed sentence in `export/calendar.py`; a kind without one is an error, so a new kind cannot ship without its text.
21. **Text values** escape `\` as `\\`, `;` as `\;`, `,` as `\,` and a newline as `\n` (section 3.3.11).
22. **Lines** end in CRLF. A content line longer than 75 octets of UTF-8 is folded: CRLF and one space are inserted before octet 76 and then every 74 octets, never inside a multi-octet character (section 3.1). Nothing else is generated: the standard library writes it, so the API gains no dependency.

## Hand-worked examples

The plan user (`api/tests/support/plan_user.py`), with the request clock at 2026-10-21 15:00 UTC: a semimonthly profile with a $65,000.00 salary; the Confirm mockup's pay stub (Acme Corp, paid 2026-10-15, gross $2,708.33, net $1,996.04) plus an older one paid 2026-09-30; an emergency-fund savings account holding $2,140.00; and four decisions saved through `POST /decisions`:

- `emergency_fund`: essentials $1,823.00 a month, 3 months, balance $2,140.00, $300.00 a month, 24 periods. Target `182,300 * 3 = 546,900`; shortfall `546,900 - 214,000 = 332,900`; `11 * 30,000 = 330,000 < 332,900 <= 12 * 30,000`, so 12 months; funded `214,000 / 546,900 = 39.129...%`, 39.13; per paycheck `30,000 * 12 / 24 = 15,000`.
- `k401_match`: v1 at 3%, then v2 at 4% (salary $65,000.00, 24 periods, 100% of the first 4%, single, age 25). v2's full-match percentage is 4.00, its match `6,500,000 * 4% = 260,000` and nothing is missed.
- `health_plans`: spec 012's Bronze HSA and Gold PPO at 24 periods, medium use, Bronze selected, enrollment deadline 2026-11-14.
- `w4`: single, 24 periods, 4% to the 401(k), $25.00 premium per paycheck.

Explanations are written directly: the 401(k) v2 has an unverified attempt 1 and then a verified attempt 2 citing `k401.employer_match` and `k401.deferral_limit`; the health decision has a fallback citing `health.hsa_limit`; the W-4 has a verified row citing `w4.percentage_method`; the emergency fund has none.

The next pay date is 2026-10-31 (semimonthly, anchored on the 15th, spec 007 rule 16), so the calendar holds: goal contribution 2026-10-31, election check 2026-10-31 (v2's; v1's is dismissed), W-4 submit 2026-10-31, enrollment deadline 2026-11-14, and the goal review `add_months(2026-10-31, 3) = 2027-01-31`, which is after `calendar_through = 2026-10-21 + 90 days = 2027-01-19`.

### `GET /plan` (`api/tests/integration/test_plan.py`)

| # | Test | Setup | Expected |
|---|---|---|---|
| 1 | `test_plan_for_a_new_user_is_empty` | No data | `decisions`, `goals`, `calendar` empty; `pay_stub` null; `missing` is all four calculators; `calendar_through` 2027-01-19 |
| 2 | `test_plan_lists_current_decisions_in_calculator_order` | Plan user | Four decisions, `emergency_fund, k401_match, health_plans, w4`; the 401(k) is version 2 with `contribution_pct` "4.00"; `missing` empty |
| 3 | `test_every_figure_is_the_field_its_key_names` | Plan user | Each figure's value equals the field at its key; the emergency fund's are 546,900, 30,000, 15,000, 12 and 214,000; the 401(k)'s "4.00", "4.00", 260,000, 0 |
| 4 | `test_health_figures_follow_the_selected_plan_and_usage` | Plan user | Keys `result.plans[0].name`, `result.plans[0].medium_cost_cents`, ...; the first value is "Bronze HSA" |
| 5 | `test_w4_suggestion_figure_matches_the_suggestion` | W-4 decisions with each suggestion | Step 4(c) figure for the withholding suggestions, Step 4(b) for deductions, neither for `none` |
| 5a | `test_w4_refund_figure_carries_the_standing` (`api/tests/unit/test_plan_figures.py`, issue 284) | Spec 014 examples 7 (8 cents at 24 paychecks), 8 ($2,400.08) and 5 ($2,360.08 due), and example 7 stored without `projected_standing` | The refund figure's `standing` is `about_even`, `refund`, `due` and null; every other figure's is null; `test_w4_refund_figure_reads_the_standing` (`GET /plan`, the plan user's 8 cents) says `about_even` |
| 6 | `test_explanation_status_from_the_latest_row` | Plan user | 401(k) `verified` with two citations in row order and their irs.gov URLs; health `fallback`; W-4 `verified`; emergency fund `none` with no citations; none stale (the plan user's rows carry the current digests and versions) |
| 7 | `test_calendar_is_the_next_90_days_of_upcoming_events` | Plan user | Four events: 2026-10-31 election check, goal contribution, W-4 submit (kind order), 2026-11-14 enrollment deadline; no review, no dismissed v1 check |
| 8 | `test_pay_stub_is_the_newest` | Plan user | `pay_date` 2026-10-15, gross 270,833, net 199,604 |
| 9 | `test_goals_match_get_goals` | Plan user | `goals` equals `GET /goals`: target 546,900, balance 214,000, progress "39.13" |
| 10 | Cross-user (`tests/rls/test_cross_user.py`) | A is the plan user | B's `GET /plan` is empty |
| 10a | `test_plan_marks_decisions_that_need_review` (rule 3a) | Plan user, then a newer stub paid every two weeks (2026-10-30, gross 250,000, so 6,500,000 a year: the same salary, no question) | Every decision's `review` is the one reason "Your pay schedule changed from 24 to 26 paychecks a year."; `needs_review` is all four; `figures` unchanged |

### Calendar file (`api/tests/unit/export/test_calendar.py`, `api/tests/integration/test_plan_calendar.py`)

| # | Test | Setup | Expected |
|---|---|---|---|
| 11 | `test_calendar_file_matches_the_fixture` | Four events inserted with fixed ids: an upcoming election check 2026-10-31, a dismissed one 2026-10-31, a done W-4 submit 2026-10-15, an enrollment deadline 2026-11-14 titled `Health plan enrollment deadline; Acme, 2027 plans` | Byte for byte `api/tests/fixtures/export/calendar.ics`; `DTSTAMP:20261021T150000Z` |
| 12 | `test_long_lines_fold_at_75_octets` | A 200-character summary | Every physical line is at most 75 octets; unfolding (removing CRLF + space) gives the original line |
| 13 | `test_folding_never_splits_a_character` | A summary of `é` (2 octets each) | Every physical line decodes as UTF-8 and is at most 75 octets |
| 14 | `test_text_is_escaped` | `a\b;c,d` and a newline | `a\\b\;c\,d\n` |
| 15 | `test_every_calendar_kind_has_a_description` | Each `CalendarKind` | A non-empty sentence |
| 16 | Cross-user | A has events | B's file has no `VEVENT` |

### Export (`api/tests/integration/export/`)

| # | Test | Setup | Expected |
|---|---|---|---|
| 17 | `test_export_queues_one_job` | Plan user posts twice | 202 twice, the same `job_id`; one queued `plan.export` job with payload `{}` |
| 18 | `test_download_is_404_until_the_job_succeeds` | Queued job | 404; after the worker runs it, 200 |
| 19a | `test_a_decision_that_needs_review_prints_the_note` (`api/tests/integration/export/test_plan_html.py`, rule 3a) | The plan user's plan with the health plan's `review` set to the schedule reason | Its block prints "Needs review: Your pay schedule changed from 24 to 26 paychecks a year." and the note, and none of its figures; the other decisions print theirs |
| 19 | `test_html_matches_the_fixture` | Plan user, plan as of 2026-10-21, decisions saved 2026-10-21 15:00 UTC (11:00 in New York, the default zone) | `render_html` equals `api/tests/fixtures/export/plan.html` byte for byte |
| 19b | `test_the_pdf_names_calculators_as_the_plan_page_does` (rule 11a) | Plan user | Decision heads "1. Emergency fund" to "4. W-4, federal only", each "Saved Oct 21, 2026", no "Version"; "Why, with sources" headed "401(k) match", "Health plan", "W-4, federal only"; calendar rows end "· 401(k) match" and "· W-4, federal only" |
| 19c | `test_an_emergency_fund_prints_no_explanation_line` (rule 11a) | Plan user | The emergency fund's block has its figures and no explanation line |
| 19d | `test_explanation_lines_use_the_plan_page_words` (rule 11a) | Plan user, then the W-4's explanation taken out of the plan | Page 1: the 401(k) "Explained under Why, with sources. ...", the health plan "We could not write this explanation. ...", the W-4 "No explanation yet. Open Why in First Paycheck to write one."; page 2: the Why page's two notes |
| 19e | `test_the_fund_decision_and_its_goal_do_not_both_say_saved_so_far` (rules 3 and 11a) | Plan user, then the goal's account unlinked | The decision prints "Already saved when you decided" $2,140.00 and the goal "Saved so far" $2,140.00 (39.13%); once unlinked the goal prints no "Saved so far" and no "No linked account" |
| 19f | `test_page_one_speaks_plainly` (rule 11a) | Plan user, with each explanation status | Page 1's text has no "calculator", "verified", "fallback" or version number |
| 19g | `test_an_about_even_refund_figure_names_no_cents` (`api/tests/unit/export/test_html_figures.py`, rule 3, issue 284) | A `refund` figure of 8 cents with `standing` `about_even`, `refund` and null; -10 with `about_even` | "About even", "$0.08 refund", "$0.08 refund"; "About even". The plan user's W-4 line in the fixture (example 19) reads "About even" |
| 20 | `test_pdf_has_two_pages_and_the_plan_text` | Plan user, the worker runs the job | 200, `filename="first-paycheck-plan-2026-10-21.pdf"`, 2 pages; page 1 has "Acme Corp", "$5,469.00", "Bronze HSA"; page 2 has the citation URLs |
| 21 | `test_export_job_reads_as_its_user` | A is the plan user; B exports | B's row belongs to B; B's PDF has none of A's figures; B can download it, A cannot |
| 22 | `test_tick_deletes_week_old_exports` (`api/tests/integration/test_retention.py`) | Exports created 8 days, 7 days plus 1 second, and 6 days before the tick | The first two are deleted (older than `now - 7 days`), the third stays |
| 23 | Cross-user | A's succeeded export | B's `GET /plan/export/{A's job}` is 404; B's `POST /plan/export` queues B's own job and leaves A's untouched |

## Edge cases

- A user with no decisions still gets a plan (rule 8) and a calendar file with no events; the PDF says no decisions are saved yet, lists all four under "Still to decide" and says nothing is due by the window's last day.
- A decision without an explanation has `status = none` and no citations.
- A stale explanation keeps its `status` (`verified` or `fallback`) and sets `stale`; the PDF of a plan whose 401(k) explanation is stale labels it and prints none of its text (`api/tests/unit/export/test_html.py`).
- A health-plan decision always has a selected plan (spec 012 rule 14); an emergency fund that is not reachable has a null months figure and the PDF prints "Not within 10 years".
- A job id that is not a `plan.export` job (for example an `ingest.extract` the user owns) is 404 from the download route.
- An export past 7 days is gone: the download is 404 and the user exports again.
- A WeasyPrint failure fails the job, which backs off and retries (spec 002); nothing is stored.
- The web Plan screen keeps the plan on screen when a read of `GET /plan` fails after one has answered (a refresh after a save or a time zone change), with a compact notice that it could not refresh, the API's sentence when it wrote one, and Try again, which reads it again; only a first read that fails shows the error in place of the plan (issue 325).

## Out of scope

- Emailing the PDF ("Email me a copy" in the mockup).
- A `.ics` subscription URL: the file is a one-off download, so a change needs a new import (the stable `UID` makes it an update).
- Recurring events (`RRULE`), alarms (`VALARM`) and time zones: every event is an all-day date.
- Check-in findings and the decision version history in the PDF; the web Plan screen shows history from `GET /decisions`.
