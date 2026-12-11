# First Paycheck: slide outline

Note, December 10: the built deck carries shortened wording of the text below (one line per point where this file has a sentence or two), and its speaker notes are bullet-point cues per slide, fuller on slides 6, 7 and 10; `script.md` holds the full talk.

Eleven visible slides, plus six hidden screenshot backups, for the December 10 demo. Each has a title, the on-slide text, the speaker note (what to say, matching `script.md`) and the visual. The deck is built by a script kept outside the repository and exported to PDF. Screenshots are in `docs/final/screenshots/`.

## Slide 1. Title

<!-- TEAM: confirm the team statement and the name spellings with both members before the day. The report draft's section 1 holds the wording under review (hkwan16 built the repository alone from October 13 to November 20; Rosman-Carino joined for the hardening milestone on November 26). -->

**Title:** First Paycheck

On-slide text:

- Your first month at a salaried job, decided with your own numbers.
- W-4, health plan, 401(k), emergency fund, safe spending. Then a monthly check-in.
- Hayden Kwan (hkwan16) and Rosman Cariño (Rosman-Carino)
- Stanford CS146S, Autumn 2026
- first-paycheck-silk.vercel.app

Speaker note: "We are First Paycheck. It helps a person through the money decisions of their first month at a salaried job." Then the problem, slide 2.

Visual: the product name large, the pitch under it, the two names and the URL small at the bottom. No screenshot.

## Slide 2. The problem and the user

**Title:** Nobody checks whether your first-month decisions took effect

On-slide text:

- Week one brings a W-4, a health plan deadline, a 401(k) form and a first pay stub. Nobody explains them.
- Budgeting apps ignore taxes and benefits. An advisor costs too much on a first salary. Articles are not about your numbers.
- Many new earners get their money advice from social media creators. Much of it is sponsored or wrong, and little of it teaches the basics.
- After setup, nothing checks whether a decision took effect. A 401(k) election that never reached payroll looks the same as one that did.
- Our user: first 30 days at a first salaried job with benefits, a pay stub in hand, a few months of bank history.

Each point has a Feather icon in a tinted circle; the mission card sits under them.

Speaker note: the problem paragraph and the user sentence from script part 1. End with "nine features, all in production, nine metrics, seven measured in CI".

Visual: a table on the right with the nine proposal features, each with a check mark (from the report's section 3 table). Keep the text left.

## Slide 3. The system

**Title:** The system: four parts and two outside services.

Six boxes with Feather icons, the server in the middle, short labelled arrows:

- The website (Next.js on Vercel): what the user sees and clicks; link a bank, upload a pay stub, confirm fields, pick a decision, read the check-in. It shows numbers; it never calculates them. Arrow to the server: sends your token.
- Sign-in (Supabase Auth): logs the user in and gives the website a token. Every request carries it, and the server checks it first. Arrow to the server: token checked.
- The server (FastAPI on Render, plus a background worker): does the work, always as the signed-in user. Reads uploaded documents (the worker does this in the background); runs the calculators (tax, 401(k) match, health plan, W-4, emergency fund); builds the monthly check-in; writes and checks the explanations; only one module here may talk to the AI (in blue).
- The database (Postgres on Supabase): stores the user's accounts, transactions, pay stubs, decisions and check-ins. Each user can read only their own rows; the database enforces it. Arrow from the server: as you, never admin.
- Plaid: bank data (sandbox in the demo). Arrow: bank data.
- Claude, Sonnet 5.5 (blue): the AI; sees redacted text only. Arrow: 3 jobs, next slide.

Dark strip at the bottom, "One request, start to finish": the user clicks; the website calls the server with the user's token; the server checks it, reads the database as that user, runs plain code and answers; the website shows the result. The AI appears only in the three jobs on the next slide, and every answer is a proposal until the user confirms it.

Speaker note: four parts, one breath each, then the two outside services. Point at the blue line in the server box.

## Slide 4. Where the AI is used

**Title:** The AI is used in exactly three places. Each one is checked.

Three cards, each walking one example from the demo account through "what goes in", "what comes back" and "how it is checked". Inside each card the concrete values are listed as label and value lines, right-aligned, so the reader can see the numbers rather than parse a sentence:

1. Read your documents (example: the demo pay stub). In: the user's Acme stub, Social Security number blacked out. Back, every field on the stub as text, one line each: gross pay $2,708.33; federal income tax $297.76; Social Security $167.92; Medicare $39.27; CA state tax $98.14; CA SDI $32.50; medical, pre-tax $62.50; dental and vision $14.20; 401(k), printed as a dash, $0.00; a sum line; deductions, added up, $712.29; net pay $1,996.04. Checked: they add up to $712.29; $2,708.33 minus $712.29 is $1,996.04, the net on the stub, so the read is accepted; the user confirms each field; only then is it saved.
2. Label merchants (example: the demo bank file). In: only merchants that no rule recognizes. All five in the demo file match a rule (TRADER JOE'S #123 is groceries, ACME CORP PAYROLL is income), so none is sent. A new merchant, say a bakery, goes as three fields, listed: merchant SUNRISE BAKERY; money went out; amount $6.75. Back: one category from a fixed list of 15, with a confidence, listed: category dining; confidence 0.92. Checked: the label is a proposal; the user can change it, and the fix becomes a rule, so that merchant is never sent to the AI again; measured 1.0 over 547 labeled rows.
3. Explain a decision (example: the 401(k) match). In: the calculator's facts plus the IRS passages it may cite, listed: salary $65,000; Acme matches 100% of the first 4%; the user chose 4%; match per year $2,600; 401(k) on the latest stub $0.00. Back: a short draft to the user: "at 4% you put in $2,600 a year and Acme adds $2,600; your stub shows nothing yet, so this starts once payroll applies it." Checked: code checks every number and citation in the draft against the facts; a miss, say $2,700, means one retry, then text written by code. Listed: $65,000 in the facts; 4% in the facts; $2,600 in the facts; IRS citation an allowed passage.

Dark strip at the bottom, what the AI never does: never does the math (calculators are tested code over whole cents, 50 of 50 spec examples); never decides (the user picks; the server recomputes and saves the pick as a version that cannot be edited); never saves on its own (every reply is a proposal until the user confirms; one gateway, a daily budget per user, every call logged).

Speaker note: three jobs, one sentence each, then the three nevers. The two judge prompts in the repo run only in the eval suite and are not on the slide.

Sources: `api/llm/gateway.py` (six public methods, three used by the app), `api/llm/prompts/`, `api/verify/flow.py`, `api/ingest/redact.py`, `api/tests/fixtures/llm/extract_pay_stub.json`, `docs/quality.md`.

## Slide 5. Live demo

**Title:** Live

On-slide text:

- first-paycheck-silk.vercel.app
- Six screens: Link, Confirm, Spending, Decisions, Why, Check-in. Synthetic data from the Plaid sandbox; every number from tested code.
- Four numbered chips, one per stop on the click path, each with a one-line caption: 1 Confirm the pay stub (proposed fields beside the redacted stub; the math must add up); 2 Decide the 401(k) (slide the contribution; every figure recomputed by tested code); 3 Read Why (written from the numbers; each number and citation checked); 4 Open the check-in (did the decisions take effect? what changed this month).

Speaker note: switch to the browser window. Follow the numbered click path in `script.md` part 2; the four chips are the four stops. This slide stays behind the browser; if production fails, play `docs/final/final-demo.mp4` first, then advance to the backup screenshots behind this slide (slides 12 to 17, hidden in the deck's navigation, shown only on failure).

Visual: the address and the six-screens line, then the four chips in a row with arrows between them and the captions beneath, on a plain dark background. Behind it, six hidden backup slides, one screenshot each, full bleed with a one-line caption: `01-link-accounts.jpg`, `03-confirm-review.jpg`, `05-spending-cash-flow.jpg`, `07-decisions-401k.jpg`, `09-why-verified.jpg`, `12-check-in-cash-flow.jpg`. The recording `docs/final/final-demo.mp4` is the first fallback; these are the second.

## Slide 6. Which AI tools we used

**Title:** Which AI tools we used

On-slide text (five cards: tool and dates, its role and what it did, one evidence number):

- Claude Code, the main session (Opus 5.5 in October; Fable 5.1 from November 26): wrote the specs, the briefs and the plan files; started the subagents, re-ran the gate and read every diff before merging. Evidence: 1,052 commits; 87 entries in the AI log.
- Claude Code subagents (October 21: sixteen Opus 5.5 agents; November 26 to December 9: one Fable 5.1 agent per issue): each in its own worktree with its own test database; built M3 to M10 in one day, then 75 hardening pull requests, each from a plan file with a failing test first. Evidence: API tests 733 to 1,922 in that one day.
- Claude in Chrome (October 29 to November 20): clicked through the deployed app four times as the synthetic test user. Evidence: 79 issues found while CI was green.
- Factory Droid (December 1 to 4, driven by Hayden): reviewed PR #389 and found a defect the tests had missed; wrote the about-even verifier rule, migration 0029 and a scheduler fix. Evidence: the first GitHub review on any PR.
- Claude Sonnet 5.5, inside the product (since October 29, through one gateway module): the three jobs on slide 4; every call logged with its token counts and cost. Evidence: eleven eval suites, each with a measured baseline.
- Bottom strip: every piece of AI work is written down in `docs/ai-log.md`, 87 entries, one per task: the tool and model, the prompt or skill, what it produced, what was wrong with it and how it was fixed.

Speaker note: script part 3, first half. One line per tool, then the strip: the AI log is the evidence.

Visual: five icon rows with the evidence in a tinted card on the right of each; a dark strip across the bottom for the AI log.

## Slide 7. How the tools fit into the development process

**Title:** How they fit into the process: a loop with a person at both ends

On-slide text: six steps left to right, each a colored chip with a caption, with a return arrow from the last step to the first. Dark chips are a person, blue chips an AI tool, green the automated gate.

1. Spec (person): inputs, outputs, numbered rules and hand-worked examples; 19 of them.
2. Brief (person): one per issue; the files, the migration to build on, a private test database, the definition of done.
3. Agent builds (AI): a Claude Code subagent in its own copy of the repo writes the failing test from the spec's example, then the code.
4. Gate (automated): lint, 5,432 tests and the free evals on every pull request; the `CLAUDE.md` rules are enforced here, not by the prompt.
5. Review, merge (person): someone other than the author reads the diff, then merges; merging to main deploys.
6. AI tests production (AI): Claude in Chrome clicks through the live site as a user; each finding becomes an issue, and the loop runs again.

Bottom: the five large numbers (1,052 commits, 5,432 tests, 87 AI log entries, 79 production bugs, 98% and 97.7% coverage).

Speaker note: script part 3, second half. Walk the loop left to right, point out the colors, say that prompts are versioned and never edited, then the numbers line.

Visual: a six-chip pipeline with icons above the chips, captions below, a return line underneath labeled "and the finding goes back into a spec or an issue", a one-line color legend, and the stats row.

## Slide 8. The scorecard

**Title:** All nine success metrics met.

Subtitle under the title: nine targets set in the October proposal and technical spec. Seven are measured by eval suites in CI on every run; two needed people and were measured by a ten-person user test on December 9 and 10.

On-slide text (as a table):

| Metric | Target | Measured |
|---|---|---|
| Extraction accuracy | 95% | 100% of 442 fields, 39 documents |
| Categorization accuracy | 90% | 100% of 547 transactions |
| Recurring detection | 90% precision and recall | precision 100%, recall 95% |
| Calculator correctness | 100% | 50 of 50 spec examples |
| Check-in findings | 100% | 22 of 22 scenarios |
| Explanations citing a source | 100% | 100% of 43 decisions |
| Fallback rate | at most 5% | 0% |
| Setup in two sittings | 80% of users | 10 of 10 in one sitting (user test, Dec 9 and 10) |
| Understanding gain | +2 points | +2.2 over 10 participants (user test, Dec 9 and 10) |

Footer line: Coverage 98% of statements on the API, 97.7% on the web.

Speaker note: read the met rows fast, then slow down on the last two: "These two need people, not CI. Ten people who had never seen the app went through setup; all ten finished in one sitting, so that one is met. The quiz went from 2.3 to 4.5 out of 5, a gain of 2.2 against 2, so that one is met too, and the next slide says why we call the margin thin."

Visual: the subtitle, then the table with the seven CI rows in the confirmed tone and the two user-test rows in a second tone; three stat tiles on the right (7 of 9 met by the eval suites in CI; 10 of 10 finished setup in one sitting; +2.2 quiz gain against +2.0); a one-line source note under the table.

## Slide 9. What ten people learned

**Title:** Ten people who had never seen it: what they learned

On-slide text:

- A clustered column chart, quiz score out of 5 before and after setup for P01 to P10 (5 to 5, 0 to 5, 1 to 4, 1 to 5, 1 to 3, 4 to 5, 2 to 5, 3 to 4, 2 to 4, 4 to 5).
- 2.3 to 4.5 average, a gain of +2.2 against a +2.0 target, met. On the two questions the tasks teach, 3 of 10 right before and 9 and 10 of 10 after. Ten of ten finished setup in one sitting; synthetic data.
- Three cards, one per participant, participant numbers only: P01 "It would have been best if the app told me to bring my health insurance documentation" (everything else easy; liked the explanations). P02 "Really liked the app" (confident because the IRS documents back up the claims; kept the PDF plan). P07: seeing the annual employer match next to their own contribution made the choice concrete; went from 2 to 5 on the quiz and could use the explanation to talk the choice through with someone else.
- What we promised: users leave with a setup plan and the understanding to make the next decision themselves.

Speaker note: twenty seconds. Point at the chart: every bar that had room went up. Say why the margin is thin: three of the five questions cover steps the tasks never reach and rose anyway, and three people started near the top. One line of what they said. Then the promise: education, not advice, and all ten left with a plan.

Visual: the chart on the left in two theme colors with a legend, the three quote cards on the right, the hero number under the chart and the promise in a tinted card under the quotes. Source: `docs/user-test/results.md`.

## Slide 10. Where the AI was most and least effective

**Title:** Where the AI was most and least effective, and how we adapted

On-slide text:

- Most effective, three green tiles, each led by a number. 1 day, building fast with checks: sixteen agents built eight milestones on October 21; API tests went from 733 to 1,922 that day, and every merge still passed lint and the full suite first. 5,432, writing the tests: all written by agents from the worked examples in our specs; one property test found a mistake in our own spec before any user could. 79, testing the live app like a user: bugs found by Claude in Chrome clicking through the real site four times, each time with every automated check green.
- Least effective: three times it failed quietly, and what we changed each time. A table with columns "What went wrong", "Why it looked fine", "What we changed":
  1. The model's API key was misspelled on the server; the app ran for a day with no AI at all. Every fallback worked as designed, so the app looked healthy. The server now refuses to start without a valid key.
  2. A verified explanation said a planned tax withholding was already in effect. Every number in it was correct; only the sentence was wrong, and the checker checks numbers. The model now sees the real figure from the pay stub; in the eval suite, a second model judges the wording.
  3. An agent's regression test for a scrolling bug still passed with the fix switched off; the bug only showed in windows 625 to 675 pixels tall. The test was green, so the fix looked proven. Every fix must fail its test first with the fix off, and the test checks its own setup; reproduce every bug the way a user hits it.
- Closing line: when an agent broke something it had never been told, the brief or the prompt grew a line; briefs now name the files and the migration to build on, and a prompt gets a new version and a fresh measurement, never an edit.

Speaker note: script part 4. Top row in one breath, then each table row left to right: what went wrong, why nobody noticed, what changed.

Visual: three light-green tiles with a large number each across the top; below, a three-column table with an amber icon per row and the "what we changed" cells in tinted cards; one italic closing line. Source: report section 7.

## Slide 11. What is next

**Title:** What is next

On-slide text:

- Connect the rest of the picture: 401(k) and IRA providers, brokerage accounts and the spending apps people already use, so the check-in sees every account.
- Teach what our ten testers asked for next: choosing a retirement plan, investing basics, where the money goes each month. Cited, in your own numbers, not advice.
- Plaid production access, and a phone layout; the product is desktop only since November 1.
- The savings priority ladder, then an employer version as a financial-wellness benefit.
- github.com/hkwan16/First-Paycheck

Speaker note: one sentence each, then "Thank you. We are happy to take questions."

Visual: the four lines, the repo URL and the app URL large at the bottom. Optional: `10-plan.jpg` faded behind as a backdrop.
