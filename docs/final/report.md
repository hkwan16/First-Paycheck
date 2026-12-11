# First Paycheck: Final Report

Stanford CS146S, Autumn 2026. Final release and report, due December 10, 2026. Draft written November 26, 2026 against `main` at commit `a3946d5`; revised November 30 against `main` at `512ff5e`, after the pull requests the draft described as open had merged; revised again December 4 against `main` at `2127023`, after the 23 merges of December 2. Every number below comes from a file in the repository, a command named beside it, or a GitHub query run on November 26, November 30 or December 4. Dates in the prose are Pacific time, the team's own; where a clock time is given it is UTC, as GitHub records it. HTML comments mark the places that will change before submission.

## 1. Summary

First Paycheck guides a new salaried employee through the money decisions of their first month at work: the Form W-4, the health plan, the 401(k) contribution, the emergency fund, and what is safe to spend. It works from the person's own pay stub, benefits summary and bank data, then checks in every month to see whether the decisions took effect. All money math runs in deterministic, tested Python in `api/calc/` over integer cents. Claude does three things only: reads redacted documents, labels merchants no rule knows, and writes explanations. Everything the model produces is a proposal until the person confirms it, and every explanation is checked number by number against the calculator and must cite an IRS or plan source.

The product is deployed: the web app on Vercel at <https://first-paycheck-silk.vercel.app>; the API and its job worker as one Docker service on Render's free tier at <https://first-paycheck-api.onrender.com>; Postgres with row-level security and sign-in on hosted Supabase; bank data from the Plaid sandbox; Sonnet 5.5 through the Anthropic API. The repository is <https://github.com/hkwan16/First-Paycheck> and the board is <https://github.com/users/hkwan16/projects/1>.

All nine proposed MVP features are functional in production (section 3). All nine success criteria in the technical spec are met: seven are measured by the eval suites, and the two that depend on people were measured in a moderated user test with ten participants on December 9 and 10; setup in one sitting 10 of 10, understanding gain +2.2 against +2.0 (section 5). Coverage was 98% on the API and 97.66% of statements on the web app when `docs/quality.md` measured it on December 4 at this commit (section 5).

<!-- TEAM STATEMENT: confirm wording with both members before submission -->
The team is two people, and the record shows two different periods. hkwan16 (Hayden Kwan) built the repository alone from the first commit on October 13 to the last merge on November 20: all 781 commits on `main` at `a3946d5` are his. He owns the architecture, the API, the calculators, the eval suites, and the check-in and explain engines. Rosman-Carino (Rosman Cariño) joined for the hardening milestone on November 26, owning the web polish and accessibility fixes, infrastructure (the keep-alive, the CI and deploy gates, the dependency audit), the issue board for the hardening work, the follow-up issue filing and this report. On December 4, `main` at `2127023` has 1,025 commits (`git rev-list --count main`): 910 by hkwan16, 109 by Rosman-Carino and 6 by Dependabot (`git shortlog -sn main`, adding the two spellings of the second name, 92 and 17). The first six weeks had one author and no reviewer. The nine days since have had two authors and 66 pull requests from the second with the first requested as reviewer on each; one of them carries a GitHub review (section 6). We say so plainly rather than imply an even split or a review record that does not exist.

On December 4, `main` is deployed and green at `2127023`: CI, web, e2e and Deploy passed on it and `/health` reports that commit with migration `0029`. Of the 66 pull requests from the hardening work, 64 have merged and two are open (section 6 and the appendix). 16 of 274 GitHub issues are open (`gh issue list --state all --limit 500 --json number,state,author`): the five owner settings and stretch items that predate the hardening (#33, #49, #103, #104, #145), four from the hardening (#290, the board resync; #306 and #351, whose fixes are the two open PRs; #308, the README status line) and seven filed on December 4 from a read of `main` (#393 to #399), this revision's own among them.

<!-- COUNTS, run December 4 against main at 2127023:
  gh pr list --state all --limit 300 --json number,state,author,mergedAt,reviews  -> 125 PRs: 122 merged, 3 open (#337, #359, #370); by author 52 hkwan16, 66 Rosman-Carino, 7 dependabot; 1 PR with a review (#389, hkwan16, COMMENTED, 2026-12-02T11:41:55Z)
  git shortlog -sn main  -> 910 hkwan16, 92 Rosman-Carino, 17 Rosman Carino (accented spelling), 6 dependabot[bot]
  git rev-list --count main  -> 1025
  gh issue list --state all --limit 500 --json number,state,author  -> 274 issues: 258 closed, 16 open; 54 by Rosman-Carino (43 closed)
  gh api repos/hkwan16/First-Paycheck/branches/main/protection  -> HTTP 404 -->

## 2. Business Context and Requirements Brief

### The user problem

A person starting a first salaried job faces several consequential financial decisions in the first month, usually with no training: a W-4, a health plan before an enrollment deadline, a 401(k) contribution, and a sense of what is safe to spend. Budgeting apps ignore benefits and taxes, an advisor costs too much on a first salary, and articles are not about the reader's numbers. After setup, nothing checks whether the decisions took effect: a 401(k) election that never reached payroll looks the same as one that did (`docs/proposal.md`; `docs/technical-spec.md` section 5).

The target user is in their first 30 days at a first salaried job with benefits, holding an offer letter or pay stub, a benefits deadline, a bank account with a few months of history, and little financial training. They return monthly for a check-in and yearly at open enrollment and tax season. The business model is free for individuals or sold to employers as a financial-wellness benefit; employer sales are out of scope for the course.

### Scope and success criteria

The proposal set nine must-have features and three stretch goals; their status is the table in section 3. The technical spec set nine success criteria with a measurement for each (extraction, categorization and recurring-detection accuracy; calculator and check-in correctness; citation and fallback rates; setup in two sittings; understanding gain); the scorecard with targets and measured values is in section 5.

### How requirements were communicated

Requirements flowed through five written forms, each more specific than the last, read by teammates and AI tools alike.

| Form | Where | What it fixed |
|---|---|---|
| Proposal | `docs/proposal.md` | The problem, the user, nine MVP features, three stretch goals |
| Technical spec | `docs/technical-spec.md` | Architecture, data model, API design, the nine success metrics, agent readiness |
| Spec amendments | `docs/plan.md`, "Spec amendments" | 17 changes made before any code, each with a reason (section 3) |
| Feature specs | `docs/specs/001` to `019` | Goal, inputs, outputs, numbered rules, hand-worked examples, edge cases, status; tests are written from the examples |
| Backlog | `docs/backlog.yaml`, synced to the GitHub Project | 204 issues by milestone (180 until PR #251 merged on December 2); every issue body ends with a definition of done |

For the AI tools, the repository carries the context a teammate would get. The root `CLAUDE.md` states the product, eight non-negotiable rules (money math only in `api/calc/`, one module may import `anthropic`, every query under row-level security, a failing test first, no em dash, fix root causes, synthetic data only, the API contract is generated), the repo map and the commands; `.cursor/rules/first-paycheck.mdc` mirrors it, and `scripts/tests/test_agent_context.py` fails when the two drift. `api/`, `web/` and `evals/` each add a `CLAUDE.md`. Every feature spec has hand-worked examples, so an agent writes tests from arithmetic a reviewer can check by hand, and calculator examples also go into `evals/fixtures/calc/` so the eval runs them through the HTTP route. Each coding agent received a brief naming the specs to read, the files it owned, the files another agent owned, its own test database and a gated command to pass before reporting (`docs/ai-log.md`, October 21). The rules are enforced by tests and lint, not by the prompt alone: a boundary test fails if `calc/` imports anything but the standard library, `pydantic` and `calc`; ESLint rejects raw colors and em dashes in the web app; pre-commit and CI reject U+2014 anywhere.

### Real prompts, and how they changed

`docs/ai-log.md` has 85 dated entries (`grep -c "^## 2026" docs/ai-log.md` on `2127023`), each with a "Prompt or skill" line. Five, quoted verbatim, show how the instructions changed and why.

**October 21, the parallel build.** "One brief per package, written from the build plan's milestone section. Every brief repeated the repository rules (spec first, failing test first, integer cents only in `calc/`, RLS everywhere, no em dashes) and asked for deviations to be reported with reasons." Sixteen Opus subagents built M3 to M10 in one day. Two agents' Alembic migrations revised the same parent, and three re-chains were needed at merge (0004 onto 0007, 0012 onto 0009, 0013 onto 0012). Later briefs named the current migration head and the problem stopped. After two worktrees' suites rewrote the same cluster-wide role ("tuple concurrently updated"), every brief also named a private test database.

**October 22 and November 11, the categorize prompt.** "Spec 003 first (direction, a seed-only `contains` match for income and transfer, the descriptors), a reproduction over the recorded dynamic user, failing precedence, seed loader, job, gateway and migration tests, then the code; eval fixtures and baseline in their own commits." A paycheck from "Sweetgreen inc payroll" had been labeled dining because nothing looked at the sign of the amount; `categorize/v2` sends the direction. On November 11 the brief for issue 250 read: "The fix brief: spec first, the bug reproduced end to end on the local stack and kept as a Playwright test, failing unit and integration tests, earlier guesses relabeled through the categorize job's rules pass (PR 248), a new prompt version instead of an edited one, free evals only." The cause was the prompt: `categorize/v1` to `v3` all told the model that `transfer` covers "ATM withdrawals", so cash counted in no total. `categorize/v4` adds a `cash` category ("It is spending, not a transfer, because what the cash buys never shows up as a transaction") and removes withdrawals from `transfer`. Released prompts are never edited; a new version gets its own live baseline.

**October 30, the explain context (issue 181).** "Spec 008 rule 7b and spec 014 rule 19 first, a reproduction of the context and fallback for spec 014 example 11, failing calc, context, fallback, route and stale tests, then the code; a new eval suite with its own judge, measured live." The W-4 explanation said the new entries' $423.16 per paycheck was withheld now, while the pay stub withheld $272.44. The number checker accepted it because the context had labeled the figure "Federal income tax withheld per paycheck" and no stub figure reached the model. The fix put the stub's withholding into the context as its own fact, released `explain/v3`, and added an LLM judge calibrated on 24 hand-labeled items to a new `explain-w4` suite.

**November 1, the test that had to fail first (issue 172).** "Spec 018 first, then the unit tests (a failing "no button" test), then the code; the issue 172 test had to fail at a desktop width with the fix turned off before it could replace the phone one." The test passed at 1280x820 and 1280x600 with the fix removed. A scan of window heights found the bug only at 625 to 675 px; the test now runs at 1280x650 and, after the coordinator's review, checks its own precondition so a drift in the page's loading height cannot make it pass with the fix gone.

**November 26, the hardening briefs.** Each brief carried the issue's definition of done, required a failing test first, named the exact gate command, and asked for a plan file with the root cause, the change, the tests, the Playwright impact and a ready PR body (`Issue-Plans/README.md`, outside the repo). The coordinating session reviewed each branch and re-ran the gate. Review caught what the gates did not: a loan account left with no way back to "counted in net worth" once marked not used (issue 265, now a checkbox), and a regenerated screenshot committed with code (issue 268, split into its own commit as `web/CLAUDE.md` asks). CI caught two more. The saved-count chip's first version drew its number as plain text and lost the `tabular-nums` span, 136 pixels on each of the five decision screenshots on Linux (issue 257; fixed in a second commit with no baseline change). And a Playwright locator matched two "Other" nodes on the sandbox month (issue 268), which the sample data never triggered. The same briefs ran five more rounds through November 30 (section 6).

## 3. System Design and What Shipped

### Architecture

A Next.js 16 client on Vercel talks over HTTPS with a Supabase JWT to a FastAPI API on Render; the same container runs a worker over a Postgres job queue (`python -m app.serve`). Every query runs as the signed-in user under row-level security, so another user's row is a 404, never a 403. Supabase provides Postgres through the Supavisor pooler and Auth. Plaid (sandbox) and the Anthropic API are the only other external services (`docs/technical-spec.md` section 1).

Three rules hold throughout, each enforced by a test:

1. **All money math lives in `api/calc/`:** pure functions over integer cents, `Decimal` rates, half-up rounding, no I/O, no LLM. `api/tests/unit/test_boundaries.py` fails on a forbidden import; the web app only formats cents.
2. **Only `api/llm/gateway.py` calls Claude.** Only redacted content is sent; every call writes an `llm_calls` ledger row and respects a per-user daily budget.
3. **Everything the model produces is a proposal until the user confirms it.** Calculators read confirmed tables only; the confirm route refuses a pay stub whose gross minus deductions does not equal net (a 422, mirrored in the client).

Data flows in ten steps: sync (Plaid or CSV through one provider interface), upload and redact, extract (a worker job the client polls), categorize (user rules, seed rules, then the model for unknown merchants only; a fix becomes a rule), detect recurring charges, calculate, decide (an immutable version per save, enforced by constraints and a trigger), explain, verify (one retry, then a flagged fallback), and export (PDF and `.ics` in the worker). Since November 20, "today" is the person's calendar day in their browser's zone, not the server's UTC day (spec 019, migration `0026_the_persons_day`).

### Features

| Proposal feature | Status on November 26 |
|---|---|
| 1. Bank sync and spending map | Functional: Plaid sandbox and CSV through one pipeline; rules first, model for unknown merchants, user-correctable; tiles, cash-flow diagram, recurring charges |
| 2. Paycheck decoder | Functional: PDF and image upload, redaction, extraction as a job, per-field confirm, the arithmetic gate; federal lines computed, state lines labeled only |
| 3. Emergency fund goal | Functional: 3 to 6 month target, time to goal at several rates, progress against the linked savings account |
| 4. 401(k) match optimizer | Functional: full-match rate, dollars gained or missed, per-paycheck cost before and after federal tax |
| 5. Health plan comparison | Functional: HDHP with HSA against PPO, expected cost and break-even by usage |
| 6. W-4 walkthrough | Functional: Pub 15-T percentage method for 2026, projected refund or balance due, a Step 4 suggestion |
| 7. "Why" explanations | Functional: verified against the calculator, IRS citation required, fallback after one retry |
| 8. Saved plan and decision calendar | Functional: immutable versions, one-page PDF, `.ics` file, next 90 days of dates |
| 9. Monthly check-in | Functional: election mismatch, goal off pace, new or changed charge, pay change, upcoming date; cash flow against the plan, net worth, holdings |
| Stretch: Plaid production | Not started (issue 104); the sandbox is enough for the course and the pipeline would not change |
| Stretch: savings priority ladder | Not built; judged too large for the last two weeks (`Plan.md`, Tier 3) |
| Stretch: employer layer | Not built; out of scope by design |

Two decisions narrowed scope. On November 1 the product became desktop only: the Playwright phone project and its 64 baselines were removed, and nothing is designed or tested for a phone (`docs/ai-log.md`, November 1). Sentry's hooks are in the code but the DSN is not set in production (issue 49).

### Spec amendments

Planning produced 17 amendments to the finalized spec before any feature code (`docs/plan.md`; `docs/technical-spec.md`, "Changes since the finalized PDF"), in three groups. Money correctness: every money column is a `bigint` named `*_cents`, `tax_year` comes from the pay date and is passed explicitly, the confirm gate runs on both sides. Operability: extraction became a job because OCR plus a vision call takes 15 to 60 seconds, raw uploads moved into a table under RLS so one `DELETE` on confirm removes them, Render connects through the pooler because Supabase's direct host is IPv6 only, and a manual sync route exists because webhooks never reach a laptop. Contract: the OpenAPI document is committed, the web client's types are generated from it, and CI fails on drift. Later changes followed the same path, spec first: 19 feature specs exist, and the hardening amendments (spec 019 for the person's day, spec 003 rule 9d for cash) are dated inside the spec files.

## 4. AI Tool Integration

**Code generation and refactoring.** The codebase was built with Claude Code. A main session planned the work and wrote the specs; sixteen Opus 5.5 subagents, two to four at a time, each in its own worktree with its own test database and gated command, built M3 to M10 on October 21, and the main session reviewed and merged their branches. Test counts went from 733 to 1,922 on the API and 605 to 1,332 on the web that day; the cost was orchestration, roughly a third of the main session on merges and conflicts (`docs/ai-log.md`, "M3 to M10 built by parallel Opus subagents"). From November 26 to 30 the same pattern produced the hardening: 66 pull requests in six rounds by parallel agents against written definitions of done, each diff read by a coordinating session before its PR was opened (`Issue-Plans/README.md`).

**Automated testing.** The tests are AI-written from the specs' examples; the human role is the spec, the review and the production passes. One AI-written test caught a real bug before it shipped: the Hypothesis property for the W-4 Step 4(c) suggestion found that lowering Step 4(c) to zero can leave a refund that only another job's withholding causes, which the spec's first draft had claimed impossible (`docs/ai-log.md`, October 21, M7). Another: the deletion test that lists every user table from `information_schema` and fails when the fixture leaves one empty (M10). The eval suites are AI-written too, with baselines measured live and a tolerance per case (`evals/CLAUDE.md`).

**Code review and QA.** Four production passes with Claude in Chrome, clicking through the deployed app as the synthetic test user, found 25 issues on October 29 to 31 (#132 to #184), 16 on November 1 (#194 to #209), 23 on November 9 (#221 to #243) and 15 on November 20 (#257 to #271), with CI green each time (`docs/ai-log.md`; issue creation dates from `gh`). The coordinating session's review of agent output caught the two things in section 2. Human review still mattered: the Sankey mockup's clipped column was a person's bug report, and the product decisions (desktop only, supersede rather than refuse a duplicate pay stub, cash is spending) were made by a person and written into specs first. The first GitHub review on any pull request came on December 2, on PR #389, and found a defect the tests had not (section 6).

**UI and UX prototyping.** Two clickable mockups of the setup flow and check-in were generated on October 20, one by the main session and one by a subagent using the `apple-design` skill. Mockup B was chosen, committed verbatim under `docs/mockup/` as the design reference, and ported to React. Its client-side formulas were not ported; every number on screen comes from the API (`docs/mockup/README.md`).

**CI/CD and deployment.** Six AI-written GitHub Actions workflows: `ci.yml` (lint, migrations up and down against Postgres 16, `api-test` with a coverage floor of 85%, `ingest-in-docker` against the image's pinned Tesseract, `types-drift`, `evals-free`, `web-test`), `web.yml` (lint, typecheck, unit tests, the OpenAPI types check, Playwright smoke with axe and screenshots), `e2e.yml` (the real-API Playwright projects against an API, worker, auth stand-in and Postgres), `deploy.yml` (since PR #361 on November 30: wait for every check on the commit, migrate and seed production, the Render deploy hook, then poll `/health` until it reports that commit; Vercel deploys from `main` itself), `keepalive.yml` (a `/health` ping every 10 minutes) and `nightly.yml` (every eval suite at 09:17 UTC, opening an issue on a regression, and since PR #356 a dependency audit over both lock files, with Dependabot configured alongside; its first seven PRs opened November 30 and six merged December 2). Merging to `main` deploys; nothing is manual. The gate refused three times on December 2 (twice because a faster second merge had cancelled the earlier commit's checks, once because `web` failed on `main` at the #391 merge) and the run after each one deployed.

## 5. Testing and Quality

Counts are from `docs/quality.md`, re-measured for this revision on December 4 at `2127023` with the commands the page names (`uv run pytest --collect-only`, `make coverage`, `make eval`, the two dependency audits); the page gives each command and its output.

| Layer | Count | Notes |
|---|---|---|
| API unit (`api/tests/unit/`) | 1,925 | No database, no network; includes 45 Hypothesis property tests in 11 calculator files |
| API integration (`api/tests/integration/`) | 982 | Against a real Postgres, locally and in CI |
| RLS cross-user (`api/tests/rls/`) | 53 | Every user route attempted by user B on user A's data; a meta-test fails when a route has no case |
| Eval runner and script tests | 177 and 84 | `evals/tests/`, `scripts/tests/` |
| Python total | 3,221 collected, 6 deselected live tests | `uv run pytest --collect-only`; under `make coverage` 2,943 passed and 17 skipped (the OCR, WeasyPrint and one live-credentials test skip on a Mac and run in CI) |
| Web unit (Vitest) | 2,182 tests in 189 files | jsdom, MSW for the API |
| Playwright | 19 spec files, 93 test blocks, 94 committed screenshots | Smoke (axe and screenshots) on every PR; real-API projects in `e2e.yml`; PR #391 added a sample screen and a baseline for each hardening state |
| Eval suites | 11 suites: 6 free, 5 LLM | Free suites on every PR and nightly; LLM suites locally with a key |

Coverage: the API is at 98% (10,716 statements, 192 missed; 1,886 branches, 89 partial). The uncovered lines are the process supervisor's signal path, the Tesseract and WeasyPrint calls that run only in the Docker job, misconfigured-deployment branches, live-only Plaid and gateway error paths, and, new since `explain/v6`, the W-4 fallback's balance-due and exactly-even sentences that no fixture reaches once near-zero outcomes read "about even"; `api/calc/` misses ten statements, none arithmetic. The web app is at 97.66% of statements, 94.25% of branches, 97.98% of functions and 98.35% of lines; the gaps are the same ten files as on November 26: the cash-flow detail panel (driven by Playwright instead), drag-and-drop handlers, and route-group layouts that Next.js renders. Web coverage is not yet run in CI; the floor is PR #337, still open.

The scorecard against the nine spec targets (`docs/quality.md`, "Eval scorecard"):

| Metric | Target | Measured | Met |
|---|---|---|---|
| Extraction accuracy | 95% of fields, 30 documents | 1.0 field and document accuracy over 34 stubs and 5 benefits summaries (39 documents, 442 fields) | Yes |
| Categorization accuracy | 90%, 500 transactions | 1.0 over 547 rows; rules alone cover 78.06% with precision 1.0 | Yes |
| Recurring detection | 90% precision and recall | precision 1.0, recall 0.9545 (21 of 22 series over two histories; a thin sample) | Yes |
| Calculator correctness | 100% | 50 of 50 spec examples through the HTTP routes | Yes |
| Check-in findings | 100% | 22 of 22 seeded scenarios | Yes |
| Explanations citing a source | 100% | 1.0 on 31 401(k) and 12 W-4 decisions | Yes |
| Fallback rate | at most 5% | 0% on the same 43 decisions | Yes |
| Setup in two sittings | 80% of users | 10 of 10 participants finished setup in one sitting; eight hints, no fallbacks (December 9 and 10) | Yes |
| Understanding gain | +2 points | +2.2 points on average over 10 participants, before 2.3 and after 4.5; 3 of 10 to 9 and 10 of 10 on the two taught questions (December 9 and 10) | Yes |

The last two were measured with the kit in `docs/user-test/`: seven participants on the evening of December 9 and three on December 10, none on the team and none who had seen the app, each through the seven scripted tasks, plus an eighth (open the plan) when time allowed. All ten finished setup in one sitting. Eight hints were given (three of them to one person), four of them on two screens (the step after the confirmed pay stub, the account roles after Plaid links); Plaid linked and every pay stub was read automatically. Quiz scores went from 2.3 to 4.5 on average, +2.2 against the +2.0 target, so that criterion is met, by a thin margin: on the two questions the tasks teach, 3 of 10 were right before and 9 and 10 of 10 after, but the other three questions rose too although no task reaches those steps, and three participants started at 4 or 5 of 5. The sessions were paperless (verbal consent, quizzes answered on the device), task times were not kept, and the December 9 rows were entered from the facilitator's notes the next day, with six after-round answers corrected on a second reading. The findings, the quotes and the issues to file are in `docs/user-test/results.md`. Three LLM baselines are also stale: `categorize/v4`, the two explain fixtures added for issue 223 with `explain/v5`, and `explain/v6` from PR #390 (merged December 2) have had no live run (`evals/CLAUDE.md`), so the next `make eval-llm` fails the prompt mismatch until `--update-baseline` records real numbers; the nightly runs only the free suites because the API key is not a GitHub secret (issue 145). `explain/v6` has one more consequence, for the person using the app: like v4 and v5 before it, the new prompt and `fallback/v6` make every explanation stored before December 2 read as out of date once, with the Why page's note and a button to write it again (spec 008, Status).

**AI-assisted QA, evaluated.** It found what CI missed: 79 production issues over four passes with CI green each time, among them a paused savings goal that still said it was on pace (#166), a document that could never be read again after a fallback to manual entry (#163), a key saved on Render as `ABTHROPIC_API_KEY` that let production start healthy with no model (#133), and a pay stub confirmed twice that counted its pay twice (#190). It also failed in three instructive ways. A test passed without testing anything: the issue 172 test passed at desktop width with the fix removed, and only a scan of window heights found where the bug appears. A verifier accepted a misleading explanation: issue 181's W-4 explanation matched every number and still called a planned withholding the one in effect, because the context had labeled it that way; the fix was in the context, plus an LLM judge that scores framing. And a strict-mode locator failed only on real data: the issue 268 spec matched two "Other" nodes on the sandbox month but not on the sample data, so the local run and the smoke job passed and the real-API job failed.

## 6. Collaboration and Process

**Roles.** As in section 1: hkwan16 owns architecture, the API, the calculators, the evals and the check-in and explain engines, and is the requested reviewer and the merger of record on the hardening PRs; Rosman-Carino owns the web polish and accessibility fixes, infrastructure and CI, the hardening board, follow-up issue filing and this report.

**The board.** The GitHub Project holds every issue with a status, priority, milestone and assignee. Its source is `docs/backlog.yaml`, synced by `scripts/sync_backlog.py`, which creates issues, sets statuses, closes done items and updates milestones; on November 26 the YAML held 180 entries, 174 done (`Plan.md`). On December 2 hkwan16's PR #251, open since November 11, merged with the November 9 findings and the cash issue (#221 to #243 and #250), and the YAML holds 204 entries, 194 done (`git diff 512ff5e main -- docs/backlog.yaml`). It still lags GitHub: the 15 issues from November 20 and the 54 Rosman-Carino filed from November 26 on are not in it (`gh issue list --state all --author Rosman-Carino --limit 500`: 13 on November 26, 31 on November 29, 3 on November 30, 7 on December 4; 43 of the 54 are closed). Issue #290 tracks the resync.

**Pull requests and reviews.** The repository has 125 pull requests: 122 merged and 3 open (`gh pr list --state all --limit 300 --json number,state,author,mergedAt,reviews`; the open ones are #337 and #359 from the hardening work and Dependabot's #370, the actions group). The first 50, all by hkwan16, were merged by their author without a GitHub review; the technical spec had promised "AI review on every PR plus a human approval", and that did not happen. The 66 since November 26 are all from Rosman-Carino with hkwan16 requested as reviewer; his own two in that time are #251 and #392. What happened to them, from that query and `git log`:

- November 26 and 27: twenty PRs opened (#273 to #278, #291 to #304), each green on its own CI.
- November 28, evening: hkwan16 merged #273, #277 and #304 himself, as merge commits with no review comment, and said the rest could go in. That night and just after midnight, Rosman-Carino, through the coordinating Claude Code session, merged the other seventeen in five batches, waiting for `main`'s CI, web and e2e runs to pass between batches.
- November 29: the seven branches that had waited on a rebase opened as PRs #312 to #318; four small follow-ups as #333 to #336; ten more as #337 to #346; thirteen as #356 and #358 to #369, three of them stacked on an open PR's branch. Issues #305 to #311, #319 to #332 and #347 to #357 were filed the same day, and #240 and #243 were closed with comments naming the PRs that had fixed them.
- November 29 into 30: hkwan16 merged 29 of the 34 open PRs in a little over an hour (07:38 to 08:47 UTC on the 30th), again as merge commits with no review comment, renumbering PR #317's migration to `0028` himself. `main` moved to `512ff5e`, 910 commits, 83 by Rosman-Carino; CI, web, e2e and the first Deploy run under the new gate passed on it, and the merges closed 29 issues.
- November 30: six PRs were open at the previous revision of this report: #314 and #318 (two of the seven rebased fixes, each with `main` merged in after the conflicts), #365 (stacked on #318), #337 (the web coverage floor), #359 (the em-dash check for commit messages) and #379 (so the e2e job skips the Plaid keys check on a Dependabot PR). Eleven more opened that day as #381 to #391: the last hardening fixes (issues #281 to #284, #286, #311 and #380) and the docs updates (the quality page, this report, the AI log and the user-test kit).
- December 2 (11:39 UTC on the 2nd to 00:35 UTC on the 3rd): hkwan16 merged 23 PRs, again as merge commits: fifteen of the hardening (every open one but #337 and #359), his own #251 (the November 9 findings in the backlog, open since November 11) and #392 (the Node floor for jsdom 31), and six of Dependabot's seven (hatchling; in the web app the majors jsdom 31, msw 3, `@testing-library/jest-dom` 8 and `@types/node` 26, and a group of 16 minor and patch bumps). Before merging he pushed commits of his own onto nine of those branches (`git log 5bb8c9a..main --no-merges --author=hkwan16 --format='%h %ad %s' --date=short`, each mapped to its merge with `git merge-base --is-ancestor`): on #314, a guard for the plan forms and home navigation against unsaved edits; on #386, a guard that fires only for visible 401(k) plan edits; on #389, the fix below; on #390, a verifier rule that rejects an exact refund claim for an about-even W-4 outcome, a delay on a re-armed scheduler tick and the Plan page's Linux baseline; on #391, the Linux baselines for the sample screens; on the Dependabot branches #372 and #375, the Linux and Darwin baselines the updates changed and a stabilised account-sync progress test; and on his own #251 (the backlog reconcile) and #392. He had done the same on five branches before the November 30 merges (#316, #317, #338, #345 and #366), which the previous revision did not say. `main` moved to `2127023`, 1,025 commits, 109 by Rosman-Carino; CI, web, e2e and Deploy passed on it, the nightly ran green on it on December 3, and the merges closed 14 issues.

**The one review.** At 11:41 UTC on December 2 hkwan16 left the repository's first GitHub review, on PR #389 (the Why index's job state and the explanation backfill): one inline comment on `api/jobs/scheduler.py`, marked P1. The backfill treated the absence of an `explain.write` job as proof that a decision's explanation had never been attempted, but `tick()` prunes succeeded and dead jobs older than 30 days (PR #368) before that query, so a job that died without writing an explanation would be queued again after the prune, under the same key, against the one-attempt rule. He fixed it himself in commit `008996f0` on the branch (migration `0029_explanation_job_attempts`: a per-decision attempt marker that outlives the job row, seeded for existing jobs, with a regression test that spans the prune) and merged at 13:01 UTC. The review found what the tests had not: none of the backfill's tests crossed the retention boundary.

So the number of GitHub reviews on merged pull requests is one, on 122. What stood in for a review on the other 63 from the hardening: a plan file per issue with the root cause, the change and the tests, written before the code; a reading of each diff by the coordinating session before the PR was opened, which caught the two things in section 2; CI as the gate, every PR green before it merged; and the owner merging after reading, saying in a message that a batch could go in, or fixing what he found in commits of his own on twelve of their branches, which is a review in substance and leaves a record in `git log` but none GitHub counts as a review. As of December 4 `main` still has no branch protection (`gh api repos/hkwan16/First-Paycheck/branches/main/protection` returns 404, checked again for this revision), so GitHub does not yet require CI or a review; turning it on is the first item on the process list, with `ingest-in-docker` as a required check (issue 33).

<!-- BRANCH PROTECTION: update once protection is on and screenshot it for the appendix -->

**CI gates.** Every PR runs `ci.yml`, `web.yml` and `e2e.yml`: ruff, mypy, the em-dash check, ESLint, Prettier, `tsc`, migrations up and down, about 3,000 Python tests with coverage, the Docker ingest job, the OpenAPI drift check, the free evals, the web unit tests, Playwright smoke with axe, and the real-API Playwright projects. Each November 26 PR's first CI run found something: three sets of expected Linux screenshot baselines (#277, #278, #295), one real e2e locator bug (#278), one chip rendering change that lost tabular numerals (#292), and one cursor-rule mirror test (#296). All were fixed the same day and every PR was green when it merged. The later rounds were the same: one e2e locator that matched two headers during the home redirect (#313), predicted Linux baselines taken from CI's own screenshots (#317, #318, #344), a timing-fragile test that the coverage run exposed (#337), and one `api-test` job that hung on an apt step and was re-run (#343). In December the `web` run on `main` at the #391 merge failed one timing-fragile test (`AccountsCard.test.tsx`; 2,178 of 2,179 passed), so the deploy gate refused that commit; hkwan16 stabilised the test on the next branches (#372, #390) and the following merge deployed. The gate also refused two commits whose checks a faster second merge had cancelled (at the #374 and #365 merges), the cost PR #361 had flagged; the run after each one deployed.

**Merge order.** Twenty branches touch overlapping files in the chrome, the decisions screen and the specs, so a merge order and rebase map were measured with `git merge-tree` across every pair (`Issue-Plans/README.md`). Six conflicted with nothing and were opened first (#273 to #278); five were the first of a conflicting pair and were opened next (#291 to #295); seven waited for a rebase on a partner and opened as #312 to #318 on November 29, once the twenty had merged. Nine of the thirteen conflicts were in docs only. Two branches each added a migration numbered `0027`; #264 (PR #316) merged first and #266 (PR #317) was renumbered `0028` at merge, as the repo had done for `0023`. `api/alembic/versions/` now holds `0027_remove_documents.py`, `0028_explain_write_job.py` and, from the #389 fix, `0029_explanation_job_attempts.py`; PR #363 added a test that fails on a second head.

**A process fix.** Two issues from the November 9 pass stayed open only because the PR bodies that fixed them said "Part of #240" and "Part of #243" instead of "Fixes", so GitHub never closed them. Both were fully fixed on `main` (PRs 246 to 249) and were closed on November 29 with a comment naming the PRs and the tests. Every hardening PR body that fixes an issue says "Fixes #n" or "Closes #n", which `gh pr list --author Rosman-Carino --limit 100 --json closingIssuesReferences` confirms for 62 of the 66 (the quality page, the demo script, this report and the user-test kit close nothing; #365's "Closes #328" appeared once its base was `main`, and #328 closed with it on December 2).

## 7. Reflection and Lessons Learned

### How business context communication affected development

Writing the context down before the code paid off three times. Grounding the build plan in the proposal and spec produced 17 amendments before any feature code, and several of them (integer cents everywhere, the explicit tax year, the committed OpenAPI contract) are why parallel agents could build the API and the web client side by side without the client ever doing arithmetic. Hand-worked examples caught errors in our own understanding: the 401(k) property "missed match is zero if and only if the contribution is at or above the full-match percentage" is false when the 402(g) limit binds, found while working spec 006's $500,000 example by hand. And where context was missing, the agents did exactly what they were told and the result was wrong: the categorize prompt listed ATM withdrawals under transfers for three versions; the explain context labeled a planned figure as the current one, so model and verifier both accepted it; two agents revised the same migration parent because no brief named the head. Each was fixed by one sentence of context in the spec, the prompt or the brief, and a test that fails without it.

### Where AI tools succeeded or failed, and how the instructions adapted

They succeeded at volume and discipline: a plan scheduled for five weeks landed in one day, every merge gated on lint, two test suites and the free evals, and the suites now hold about 5,400 tests. Testing production like a person found 79 bugs that green CI did not. They failed in ways a person had to notice. Production ran a day with no model because of a misspelled environment variable; the fix was a refusal to start without the key, not a prompt. A verified explanation misled; the fix was in what the model was shown, plus a judge that reads framing rather than numbers. A regression test tested nothing at the width it ran at; the fix was to make it fail first with the fix off, then to check its own precondition. The instructions adapted in four durable ways: briefs name the migration head and a private test database; a released prompt is only ever versioned, with a live baseline; every bug is reproduced end to end, the way a user hits it, and kept as a regression test; and someone other than the author reads every branch, because the November 26 review caught two things the gates had passed and the owner's December 2 review a third.

### What we would do differently

- **Cross-review and branch protection on day one.** 121 of 122 merged PRs carry no GitHub review, against the spec's own promise: the first fifty by their author, the rest read by the owner, cleared by him in a message or fixed in his own commits, with a record on GitHub for one (#389, December 2, which found a real defect). Requiring one from the first PR would have cost minutes a day and left the record.
- **Run the user test in week three, not week nine.** The kit took a day and the ten sessions took two evenings, but run the day before submission their findings (two screens where people lose the thread, a quiz that measures steps the tasks never reach) could not change the product. In week three they would have.
- **File issues from every production pass into the YAML the same day.** The board drifted for two weeks because findings went straight to GitHub and the sync was deferred.
- **A live-model eval in CI from the start.** The nightly runs only the free suites; `categorize/v4` and `explain/v6` still have no live baseline. One secret and about $1.30 a day would have caught prompt drift within a night.
- **Smaller PRs.** The parallel build's merges cost a third of the main session; the November 26 PRs that merged cleanly touched one screen and one spec.

## 8. Appendix

### Links

| What | Where |
|---|---|
| Repository | <https://github.com/hkwan16/First-Paycheck> |
| Project board | <https://github.com/users/hkwan16/projects/1> |
| Web app (Vercel) | <https://first-paycheck-silk.vercel.app> |
| API health (Render) | <https://first-paycheck-api.onrender.com/health> |
| AI tool log | `docs/ai-log.md` (85 entries) |
| Quality page | `docs/quality.md` (PR #296; re-measured by PR #383 on November 30 and again on December 4 for this revision) |
| Alpha document and demo recording | `docs/alpha/README.md`, `docs/alpha/alpha-demo.mp4` (111 seconds, recorded from production November 1) |
| Feature specs | `docs/specs/README.md` |
| User test kit | `docs/user-test/README.md` |
| Issue plans | One Markdown file per hardening issue (root cause, change, tests, CI findings, PR body), kept outside the repository in the course folder `Final Project/Issue-Plans/` because they describe unpushed branches; its `README.md` holds the merge order and rebase map |

### Pull requests from the hardening work, as of December 4

<!-- Table source, December 4 at 2127023: gh pr list --state all --author Rosman-Carino --limit 100 --json number,state,mergedAt,mergedBy,closingIssuesReferences,title (66 PRs: 64 merged, 2 open). Merged times are GitHub's, UTC. -->

Every PR below is from Rosman-Carino with hkwan16 requested as reviewer, and one (#389) carries a GitHub review. The Merged column is the time GitHub records, in UTC, and who pressed the button; the prose in section 6 gives the same events in Pacific dates. Rounds are the order the PRs were opened in.

**Round 1: opened November 26 and 27.** hkwan16 merged three on the evening of November 28 (03:58 to 03:59 UTC on the 29th); Rosman-Carino merged the other seventeen in five batches that night, with `main` green between batches.

| PR | Issue | Title (short) | Merged |
|---|---|---|---|
| #273 | #272 | The eval baseline test skips without tesseract | Nov 29 03:58 UTC, hkwan16 |
| #274 | #271 | The create-account page's tab says Create an account | Nov 29 07:03 UTC, author |
| #275 | #262 | The side nav stays in view while the page scrolls | Nov 29 07:03 UTC, author |
| #276 | #225 | The Link screen's skeletons end with a way out when the session read never answers (test only) | Nov 29 07:03 UTC, author |
| #277 | #242, #265 | Plain words for account roles; a loan gets a checkbox, not a picker | Nov 29 03:59 UTC, hkwan16 |
| #278 | #268 | Spending tiles account for Left over; one set of words; opaque popover | Nov 29 07:03 UTC, author |
| #291 | #267 | Delete account a step behind an Account item | Nov 29 07:18 UTC, author |
| #292 | #257 | Count decisions that need review in the saved chip | Nov 29 07:18 UTC, author |
| #293 | #197 | The API keeps its own Render instance warm; staggered cron | Nov 29 07:18 UTC, author |
| #294 | #263 | Show the stub the plan uses on the Confirm step | Nov 29 07:19 UTC, author |
| #295 | #269 | "Ahead of plan" for extra saving; essentials target dropped | Nov 29 07:19 UTC, author |
| #296 | (docs) | Test counts, coverage and the eval scorecard | Nov 29 07:34 UTC, author |
| #297 | #287 | Mockup B's README records the Spending card's divergence from the product | Nov 29 07:34 UTC, author |
| #298 | #280 | `make eval` says what is missing when a free suite cannot run | Nov 29 07:34 UTC, author |
| #299 | #285 | The funded share rounds down, so 99.6% is not "100% of the target" | Nov 29 07:34 UTC, author |
| #300 | #289 | A non-2xx answer with no API body is an error, not empty data | Nov 29 07:34 UTC, author |
| #301 | (docs) | This report, first draft | Nov 29 08:10 UTC, author |
| #302 | (docs) | Demo day script and slide outline | Nov 29 07:47 UTC, author |
| #303 | #288 | Server-side session reads and sign-in requests time out with a stated outcome | Nov 29 08:10 UTC, author |
| #304 | #279 | Next 16.4.6 per the security advisory; no dev-tools badge under the e2e flag | Nov 29 03:58 UTC, hkwan16 |

**Round 2: the seven rebased branches, opened November 29.** Five merged by hkwan16 on November 30, the other two on December 2.

| PR | Issue | Title (short) | Merged |
|---|---|---|---|
| #312 | #258 | The app says it is waking up on a slow first load, with Try again | Nov 30 08:27 UTC, hkwan16 |
| #313 | #261 | Home sends a returning person to their plan or open check-in | Nov 30 08:35 UTC, hkwan16 |
| #314 | #259 | Ask before leaving a decision step with unsaved edits | Dec 2 12:09 UTC, hkwan16, after his own guard commit |
| #315 | #260 | A saved decision refreshes the open check-in's dates | Nov 30 08:06 UTC, hkwan16 |
| #316 | #264 | Remove failed and replaced document rows (migration 0027) | Nov 30 08:28 UTC, hkwan16 |
| #317 | #266 | A decision's explanation is written when it is saved (migration 0028) | Nov 30 08:42 UTC, hkwan16 |
| #318 | #270 | Decision numbers read plainly and the step footers match | Dec 2 12:40 UTC, hkwan16 |

**Round 3: four small follow-ups, opened November 29.** All merged by hkwan16 on November 30.

| PR | Issue | Title (short) | Merged |
|---|---|---|---|
| #333 | #332 | Every lint suppression says why, and a check keeps it so | Nov 30 08:11 UTC, hkwan16 |
| #334 | #320 | Proposal percents round half up to two decimals | Nov 30 08:13 UTC, hkwan16 |
| #335 | #322 | Expiry clears the proposal with the file | Nov 30 08:13 UTC, hkwan16 |
| #336 | #319 | AI log: the November 26 to 29 work, one entry per PR | Nov 30 08:11 UTC, hkwan16 |

**Round 4: ten PRs for every issue not blocked on a merge or a decision, opened November 29.** Nine merged by hkwan16 on November 30; #337 still open on December 4.

| PR | Issue | Title (short) | Merged |
|---|---|---|---|
| #337 | #306 | The web tests fail under 95 percent statements and 90 percent branches | Open on December 4 |
| #338 | #329 | A step change moves focus to the new page's title | Nov 30 08:34 UTC, hkwan16 |
| #339 | #326 | A failed Load more keeps the rows and retries only the next page | Nov 30 08:21 UTC, hkwan16 |
| #340 | #327 | The Why page says when the decision could not load | Nov 30 08:22 UTC, hkwan16 |
| #341 | #305 | Each category's bucket is read from the spending summary | Nov 30 08:26 UTC, hkwan16 |
| #342 | #321 | A database error's message carries no SQL or parameter values | Nov 30 08:28 UTC, hkwan16 |
| #343 | #324 | The calculators say which years they cover instead of a bare 422 | Nov 30 08:14 UTC, hkwan16 |
| #344 | #310 | The upload step offers only the types the app can read | Nov 30 08:14 UTC, hkwan16 |
| #345 | #323 | The scheduler tick restarts after it dies; health says when it last ran | Nov 30 07:52 UTC, hkwan16 |
| #346 | #331 | A job that cannot succeed dies on its first attempt | Nov 30 08:10 UTC, hkwan16 |

**Round 5: thirteen PRs from the infrastructure sweep, opened November 29, three of them stacked on an open PR, plus #379 opened November 30.** Eleven merged by hkwan16 on November 30, #365 and #379 on December 2; #359 still open on December 4.

| PR | Issue | Title (short) | Merged |
|---|---|---|---|
| #356 | #348 | Nightly dependency audit and Dependabot for actions, uv and pnpm | Nov 30 07:47 UTC, hkwan16 |
| #358 | #350 | The CI secrets block in `.env.example` lists what the workflows read, held by a test | Nov 30 07:50 UTC, hkwan16 |
| #359 | #351 | The em-dash rule holds for commit messages and PR titles too | Open on December 4 |
| #360 | #347 | Every CI job has a timeout; the Playwright jobs cache the pnpm store | Nov 30 07:50 UTC, hkwan16 |
| #361 | #349 | Deploy waits for every check on the commit, pins uv, verifies `/health` | Nov 30 08:04 UTC, hkwan16 |
| #362 | #352 | Spec 001 is implemented; its open questions answered or filed | Nov 30 07:50 UTC, hkwan16 |
| #363 | #354 | Migrations have one head, numbered after their parent, ids matching file names | Nov 30 07:38 UTC, hkwan16 |
| #364 | #325 | A failed refresh keeps the page and says so (was stacked on #312) | Nov 30 08:34 UTC, hkwan16 |
| #365 | #328 | Every Saved date is the person's day (was stacked on #318) | Dec 2 12:46 UTC, hkwan16 |
| #366 | #353 | Eval baselines name their prompt versions; every metric checked; floors hold | Nov 30 08:04 UTC, hkwan16 |
| #367 | #330 | A document whose reading died can be read again (was stacked on #316) | Nov 30 08:47 UTC, hkwan16 |
| #368 | #355 | The tick prunes finished jobs after 30 days, keeping what is still referenced | Nov 30 08:26 UTC, hkwan16 |
| #369 | #357 | Lock refresh for pillow 13, certifi, brotli and opentelemetry-api | Nov 30 08:04 UTC, hkwan16 |
| #379 | #378 | The e2e job skips the Plaid keys check on a Dependabot PR, like a fork's | Dec 2 11:39 UTC, hkwan16 |

**Round 6: eleven PRs opened November 30, for the last hardening fixes and the docs.** All merged by hkwan16 on December 2; #389 carries the one GitHub review.

| PR | Issue | Title (short) | Merged |
|---|---|---|---|
| #381 | #380 | The two sign-in landings wait thirty seconds like the others | Dec 2 11:39 UTC, hkwan16 |
| #382 | #309 | This report, revised for the November 28 to 30 merges | Dec 2 11:40 UTC, hkwan16 |
| #383 | #307 | Quality numbers re-measured on `main` at `512ff5e` | Dec 2 11:39 UTC, hkwan16 |
| #384 | #377 | AI log: the November 29 evening to November 30 work, one entry per PR | Dec 2 11:39 UTC, hkwan16 |
| #385 | #281 | Every card that could not load offers Try again | Dec 2 11:40 UTC, hkwan16 |
| #386 | #282 | Links inside a decision card ask before leaving unsaved edits (was stacked on #314) | Dec 2 23:13 UTC, hkwan16, after his own guard commit |
| #387 | (docs, #103) | The user-test kit matches the December product, with fallbacks and a results template | Dec 2 11:40 UTC, hkwan16 |
| #388 | #311 | A superseded benefits summary can be removed, like a superseded pay stub copy | Dec 2 11:40 UTC, hkwan16 |
| #389 | #283 | The Why index shows a running explanation job, and the tick writes the missing ones | Dec 2 13:01 UTC, hkwan16, after his P1 review and fix `008996f0` (migration 0029) |
| #390 | #284 | The plan, the PDF and the explanation say about even where the W-4 does (`explain/v6`; was stacked on #318) | Dec 3 00:35 UTC, hkwan16, after his own verifier and baseline commits |
| #391 | #286 | Sample screens for the hardening states, with axe and a baseline each | Dec 2 23:14 UTC, hkwan16, after his Linux baselines commit |

**The December 2 merges, in all:** 23, from 11:39 UTC on December 2 to 00:35 UTC on December 3: the fifteen above (#314, #318, #365, #379, #381 to #391), hkwan16's own #251 (23:11 UTC) and #392 (12:27 UTC), and Dependabot's #371, #373, #374 (11:59 UTC), #375 (23:03 UTC), #372 (23:57 UTC) and #376 (00:08 UTC on the 3rd). Dependabot's #370 (the actions group) is open.

Also from the hardening work: issues #240 and #243, already fixed on `main` by PRs 246 to 249, were closed on November 29 with a comment; the December 2 merges closed #259, #270, #281 to #284, #286, #307, #309, #311, #328, #377, #378 and #380; #290, #306, #308 and #351 are open with a plan file each, and #393 to #399 were filed on December 4.
