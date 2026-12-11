# First Paycheck: slide outline

Nine slides for the December 10 demo. Each has a title, the on-slide text (three to five lines, large type), the speaker note (what to say, matching `script.md`) and the visual. Build the deck from this file in Google Slides or Keynote and export to PDF. Screenshots are in `docs/alpha/screenshots/`; the architecture diagram is the first Mermaid block in `docs/technical-spec.md` section 1, rendered to an image.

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

Six boxes with Feather icons, the server in the middle, horizontal arrows with small labels:

- The website (Next.js on Vercel): what you see and click; link a bank, upload a pay stub, confirm fields, pick a decision, read the check-in. It shows numbers and never calculates them. Arrow to the server: your token on each call.
- Sign-in (Supabase Auth): logs you in and gives the website a signed token; the website sends it with every request and the server checks it before doing anything. Arrow to the server: token checked each call.
- The server (FastAPI on Render, plus a background worker): does the work, and everything runs as you, so it can only touch your rows. Reads your documents (the worker does it); runs the calculators (tax, 401(k) match, health plan, W-4, emergency fund; plain tested code, whole cents); finds recurring charges and builds the monthly check-in; drafts an explanation of each decision and checks it number by number; talks to the AI through one module, the gateway, and nothing else may (in blue).
- The database (Postgres on Supabase): accounts, transactions, pay stubs, decisions, check-ins, and a log of every AI call (cost, never text). The database itself ensures each person reads only their own rows. Arrow from the server: as you, never as admin.
- Plaid: bank data, sandbox in the demo. Arrow: bank transactions.
- Claude, Sonnet 5.5 (blue): the AI, redacted text only. Arrow: 3 jobs, next slide.

Dark strip at the bottom, "One request, start to finish": you click; the website calls the server and sends your token; the server checks the token, reads the database as you, runs plain code and answers; the website shows the result. The AI is involved only in the three jobs on the next slide, and every answer is a proposal until you confirm it.

Speaker note: four parts, one breath each, then the two outside services. Point at the blue line in the server box.

## Slide 4. Where the AI is used

**Title:** The AI is used in exactly three places. Each one is checked.

Three cards, each walking one example from the demo account through "what goes in", "what comes back" and "how it is checked":

1. Read your documents (example: the demo pay stub). In: the page of J. Rivera's Acme stub, Social Security number blacked out. Back: gross $2,708.33; federal tax $297.76, Social Security $167.92, Medicare $39.27, CA tax $98.14, CA SDI $32.50, medical $62.50, dental $14.20, 401(k) printed as a dash so $0; net $1,996.04. Checked: the server adds it up ($2,708.33 minus $712.29 is $1,996.04) and accepts it; you review each field and confirm; only then is it saved.
2. Label merchants (example: the demo bank file). In: rules first; "TRADER JOE'S #123" becomes "trader joes" and a seed rule says groceries, "ACME CORP PAYROLL" is income, no model call; a merchant with no rule, say a neighborhood bakery, goes to the model with its name, direction and one amount. Back: one category from the fixed list, say dining, with a confidence. Checked: you can change it, and your fix becomes a rule so that merchant never goes back to the model; measured 1.0 over 547 labeled rows.
3. Explain a decision (example: the 401(k) match). In: only these facts: salary $65,000, Acme matches 100% of the first 4%, you chose 4%, the match is $2,600 a year, your latest stub shows no 401(k) deduction yet; plus the IRS passages it may cite. Back: a short draft such as "at 4% you put in $2,600 a year and Acme adds another $2,600; your latest stub shows nothing yet, so this starts once payroll applies it." Checked: code checks each number against the facts ($65,000, 4%, $2,600 all pass); had it written $2,700 the draft fails, one retry, then text written by code.

Dark strip at the bottom, what the AI never does: never does the math (calculators are tested code over whole cents, 50 of 50 spec examples); never decides (you pick; the server recomputes and saves your pick as a version that cannot be edited); never saves on its own (every reply is a proposal until you confirm; one gateway, a daily budget per person, every call logged).

Speaker note: three jobs, one sentence each, then the three nevers. The two judge prompts in the repo run only in the eval suite and are not on the slide.

Sources: `api/llm/gateway.py` (six public methods, three used by the app), `api/llm/prompts/`, `api/verify/flow.py`, `api/ingest/redact.py`, `docs/quality.md`.

## Slide 5. Live demo

**Title:** Live

On-slide text:

- first-paycheck-silk.vercel.app
- Link, Confirm, Spending, Decisions, Why, Plan and Check-in
- Synthetic data. Plaid sandbox.

Speaker note: switch to the browser window. Follow the numbered click path in `script.md` part 2. This slide stays behind the browser; if production fails, advance to the backup screenshots behind it (slides 4a to 4f, hidden in the deck's navigation, shown only on failure).

Visual: the three lines centered on a plain background. Behind it, six hidden backup slides, one screenshot each, full bleed with a one-line caption: `01-link-accounts.jpg`, `03-confirm-review.jpg`, `05-spending-cash-flow.jpg`, `07-decisions-401k.jpg`, `09-why-verified.jpg`, `12-check-in-cash-flow.jpg`. The recording `docs/alpha/alpha-demo.mp4` is the first fallback; these are the second.

## Slide 6. How we built it with AI

**Title:** Specs first, rules in CLAUDE.md, agents in parallel, QA in the browser, evals with baselines

On-slide text:

- 19 feature specs with hand-worked examples; tests are written from the examples.
- `CLAUDE.md`: eight rules, enforced by tests and lint, not by the prompt.
- October 21: 16 Opus subagents built M3 to M10 in one day. API tests 733 to 1,922; web 605 to 1,332.
- Claude in Chrome clicked through production four times: 79 issues found with CI green.
- 11 eval suites with measured baselines; a released prompt is never edited.

Speaker note: script part 3. Close with the numbers line: "1,052 commits, 5,432 tests, 87 AI log entries, 79 production bugs found by AI-driven passes."

Visual: a row of five large numbers across the bottom (1,052 commits, 5,432 tests, 87 AI log entries, 79 production bugs, 98% and 97.7% coverage). Above it the five bullets. Optional: a small screenshot of a `docs/ai-log.md` entry heading.

## Slide 7. The scorecard

**Title:** All nine success metrics met.

On-slide text (as a table):

| Metric | Target | Measured |
|---|---|---|
| Extraction accuracy | 95% | 1.0 over 39 documents, 442 fields |
| Categorization accuracy | 90% | 1.0 over 547 rows |
| Recurring detection | 90% precision and recall | 1.0 precision, 0.95 recall |
| Calculator correctness | 100% | 50 of 50 spec examples |
| Check-in findings | 100% | 22 of 22 scenarios |
| Explanations citing a source | 100% | 1.0 on 43 decisions |
| Fallback rate | at most 5% | 0% |
| Setup in two sittings | 80% of users | 10 of 10 in one sitting (user test, Dec 9 and 10) |
| Understanding gain | +2 points | +2.2 over 10 participants (user test, Dec 9 and 10) |

Footer line: Coverage 98% of statements on the API, 97.7% on the web.

Speaker note: read the met rows fast, then slow down on the last two: "These two need people, not CI. Ten people who had never seen the app went through setup; all ten finished in one sitting, so that one is met. The quiz went from 2.3 to 4.5 out of 5, a gain of 2.2 against 2, so that one is met too, and the next slide says why we call the margin thin."

Visual: the table, with the seven CI rows in the confirmed tone and the two user-test rows in a second tone. Nothing else on the slide.

## Slide 8. What ten people learned

**Title:** Ten people who had never seen it: what they learned

On-slide text:

- A clustered column chart, quiz score out of 5 before and after setup for P01 to P10 (5 to 5, 0 to 5, 1 to 4, 1 to 5, 1 to 3, 4 to 5, 2 to 5, 3 to 4, 2 to 4, 4 to 5).
- 2.3 to 4.5 average, a gain of +2.2 against a +2.0 target, met. On the two questions the tasks teach, 3 of 10 right before and 9 and 10 of 10 after. Ten of ten finished setup in one sitting; synthetic data.
- Three cards, one per participant, participant numbers only: P01 "It would have been best if the app told me to bring my health insurance documentation" (everything else easy; liked the explanations). P02 "Really liked the app" (confident because the IRS documents back up the claims; kept the PDF plan). P07: seeing the annual employer match next to their own contribution made the choice concrete; went from 2 to 5 on the quiz and could use the explanation to talk the choice through with someone else.
- What we promised: users leave with a setup plan and the understanding to make the next decision themselves.

Speaker note: twenty seconds. Point at the chart: every bar that had room went up. Say why the margin is thin: three of the five questions cover steps the tasks never reach and rose anyway, and three people started near the top. One line of what they said. Then the promise: education, not advice, and all ten left with a plan.

Visual: the chart on the left in two theme colors with a legend, the three quote cards on the right, the hero number under the chart and the promise in a tinted card under the quotes. Source: `docs/user-test/results.md`.

## Slide 9. What went wrong and what we changed

**Title:** Four times the AI looked right and was wrong

Subtitle line: each one passed CI and looked healthy; a person caught it; the right column is the rule added so it cannot happen again. Rows: misspelled model key; checker fooled by wording; test that tested nothing; no code review.

On-slide text:

- `ABTHROPIC_API_KEY`: production ran a day with no model and looked healthy. Now it refuses to start without the key.
- A verified explanation misled: every number matched, but a planned withholding was called the one in effect. Fix: the stub's figure in the context, plus a judge that reads framing.
- A regression test passed with the fix removed. Fix: make it fail first, then check its own precondition.
- 132 of 133 merged PRs carry no GitHub review, against our own spec. Fix: cross-review by reading from November 26; the first reviews caught three things the gates passed. Branch protection next time.

Speaker note: script part 4, the four examples and the "how the approach adapted" sentence: briefs name the migration head and a private database; prompts are versioned; every bug is reproduced end to end; someone other than the author reads every branch.

Visual: four short rows, each with a one-word label on the left (Key, Verifier, Test, Review) and the before and after on the right. Optional small screenshot: the issue 181 explanation text with $423.16 beside the stub's $272.44.

## Slide 10. What is next

**Title:** What is next

On-slide text:

- Connect the rest of the picture: 401(k) and IRA providers, brokerage accounts and the spending apps people already use, so the check-in sees every account.
- Teach what our ten testers asked for next: choosing a retirement plan, investing basics, where the money goes each month. Cited, in your own numbers, not advice.
- Plaid production access, and a phone layout; the product is desktop only since November 1.
- The savings priority ladder, then an employer version as a financial-wellness benefit.
- github.com/hkwan16/First-Paycheck

Speaker note: one sentence each, then "Thank you. We are happy to take questions."

Visual: the four lines, the repo URL and the app URL large at the bottom. Optional: `10-plan.jpg` faded behind as a backdrop.
