# First Paycheck: demo day script

Thursday, December 10, 2026, 7:00 to 10:00 PM. The room opens at 6:30. The teaching team circulates and grades each project; guests may attend. The handout asks for a 5 to 8 minute presentation in four parts: context and requirements, a working demo, LLM and AI integration, and reflection. This script runs 7 minutes with a 5-minute cut marked in each part. Read it aloud twice on production (December 8 and 9) before the day.

## Before we start

Logistics checklist, in order:

- [ ] 6:30. Arrive. Find the table, the power outlet and where the graders walk from.
- [ ] Laptop, charger, phone hotspot turned on and tested once as a second network.
- [ ] 6:45. Warm the API: `curl https://first-paycheck-api.onrender.com/health`. The Render free instance sleeps after 15 idle minutes, so run it again every few minutes while waiting, and once more right before we are graded. The answer names the commit, the migration and a live worker.
- [ ] Sign in as the synthetic test user in advance. Open <https://first-paycheck-silk.vercel.app/setup/link> and check that the seven sandbox accounts and the documents list are on screen.
- [ ] Have `docs/final/final-demo.mp4` (109 seconds, recorded from production December 6, all seven screens with captions) downloaded to the desktop and opened once in a player, paused at the first frame. The screenshots in `docs/final/screenshots/` are the second fallback and sit behind the demo slide in the deck.
- [ ] One browser window, Chrome, 1280 wide or wider, zoom at 125% so the back row can read the tiles. The deck in a second window, not a tab. No other tabs, bookmarks bar hidden, notifications off.
- [ ] Check that the test user has an unconfirmed Acme pay stub waiting on the Link page. If not, upload it (`web/e2e/support/capture.ts` holds the fixture) before 6:50 so the worker has read it by the time we present.
- [ ] Check what the 401(k) slider is saved at. We move it to 4% (or to 5% if 4% is saved) so there is a version to save.
- [ ] If two of us present: one speaks parts 1 and 4, the other drives the demo and speaks parts 2 and 3. Hand over at the slide change, not mid-sentence.

## Time budget

| Part | Full (7:00) | Rushed (5:00) |
|---|---|---|
| 1. Context and requirements | 1:00 | 0:45 |
| 2. Working demo | 3:30 | 2:30 |
| 3. LLM and AI integration | 1:15 | 0:50 |
| 4. Reflection and learnings | 1:15 | 0:55 |

If a grader says they have five minutes, use the cut marked **Rushed** in each part. The rushed demo path drops Spending and the Plan page and keeps Confirm, Decisions, Why and the Check-in.

## Part 1. Context and requirements (1:00)

Slides 1 to 4.

We are First Paycheck. It helps a person through the money decisions of their first month at a salaried job.

Here is the problem. A new hire gets a W-4, a health plan choice with a deadline, a 401(k) form and a first paycheck, usually with no training. Budgeting apps ignore taxes and benefits. An advisor costs too much on a first salary. Articles are not about the reader's numbers. Many new earners get their money advice from social media creators, and much of that is sponsored or wrong; little of it teaches the basics. And after setup, nothing checks whether the decisions took effect. A 401(k) election that never reached payroll looks the same as one that did.

Our user is in their first 30 days at a first salaried job with benefits. They have a pay stub, a benefits deadline and a bank account with a few months of history.

We proposed nine features: bank sync and a spending map, a paycheck decoder, an emergency fund goal, a 401(k) match optimizer, a health plan comparison, a W-4 walkthrough, verified explanations, a saved plan with a calendar, and a monthly check-in. All nine are in production.

We set nine success metrics with a measurement for each. Extraction accuracy, categorization accuracy, recurring detection, calculator correctness, check-in correctness, citation rate and fallback rate are measured by eval suites in CI. Two, setup in two sittings and an understanding gain, need people, and ten people measured them. We will come back to the scorecard.

The system has four parts: the website you click, the server that does the work, the database that stores your rows, and sign-in. Two outside services: Plaid for bank data and Claude for the AI. Every request carries your token, and the server reads the database as you, so you can only ever touch your own rows.

The AI is used in exactly three places. It reads your pay stub and benefits summary into fields, after the Social Security and account numbers are blacked out, and you confirm every field before anything is saved. It labels the merchants no rule matched, and any fix you make becomes a rule. And it drafts the plain-language explanation of each decision from the calculator's own numbers, which plain code then checks number by number and citation by citation, with one retry and then a fallback written by code. It never does the math, never decides and never saves anything on its own. The slide walks the demo's own pay stub, bank file and 401(k) match through each job.

**Rushed (0:45):** drop the paragraph on the nine features and say "nine features, all in production". Keep the problem, the user, and one sentence each for slides 3 and 4.

## Part 2. Working demo (3:30)

Slide 5 says "live" and stays up while the browser window is in front. Production: <https://first-paycheck-silk.vercel.app>, signed in as the synthetic test user. Say the sentence in *italics* while each page loads. The data is synthetic; say so once at the start.

1. **Link.** We are on the Link page. *"Everything you see is synthetic data from the Plaid sandbox."* Point at the seven linked accounts, each with a role word: Spending, Emergency fund, Retirement, or Not used. Notice that the roles are plain words, and that the calculators downstream read them. Scroll to the documents list. Point at the pay stub row and its redaction badge. Say: "Social Security and account numbers were blacked out before the model saw a page."
2. **Confirm.** Click the pay stub row. *"Claude read the stub in a background job while we were talking; the screen shows what it proposed."* Notice the redacted stub on one side and the proposed fields on the other, each with a confidence. Click Gross pay; its line on the stub is outlined. Say: "Every field is a proposal. Nothing counts until we confirm it." Confirm one field (Gross pay) and point at the arithmetic gate under the card: gross minus deductions must equal net. Say: "If the numbers do not add up, the screen says so and the API refuses the save with a 422. Both sides check." Finish confirming the fields, wait for "The math checks out." and click Confirm and continue.
3. **Spending.** *"Spending comes from the bank's transactions; the pay figures come from the stub we just confirmed."* Notice the five tiles: Income deposited, Essentials, Flexible, Savings and Other, with "Left over" under them. Say: "The five tiles add up to what is left over." Scroll to the cash-flow diagram and hover the Essentials bucket. Notice the popover listing the categories its money went to. Scroll to the transactions. Point at three source badges: Known merchant (a rule), Our guess with its confidence (the model), and You (a fix by the person). Change one category. Say: "That fix just became a rule. This merchant never goes back to the model."
4. **Decisions.** Click Use these numbers in decisions, then Next: 401(k) match. *"Four decisions, one calculator each. The model never does the math."* Notice the employer's match terms and the "Contribution for the full match" figure. Move the slider one step at a time with the arrow keys and watch the figures rerun: what we put in, what the employer adds, the match we miss, the extra per paycheck before and after federal tax. Say: "Every number here comes from `api/calc/`, which has 45 property tests on top of the spec's hand-worked examples." Click Save. The button reads Saved. Point at the chip near the step heading, which reads "4 of 4 saved" (or, with #292 live, "4 of 4 saved, 2 need review"). Say: "Saving kept a new version. The old one is not overwritten; it is kept as v1, and the Why page shows both."
5. **Why.** Click Why each decision in the side nav, then 401(k) match. *"Claude wrote this from the calculator's numbers and the IRS passages we retrieved; plain code is checking it."* If the explanation is already written, notice the confirmed note: "We checked every number here against the decision you saved, and each source links to the IRS page it quotes." Say: "The verifier matched every number in the text to a calculator output. On the alpha recording that was 25 of 25 numbers and 3 of 3 citations. If a check fails, it retries once and then shows the calculator's own result, flagged as a fallback." Scroll to Sources. Click "What it says" under one citation to show the quoted IRS passage.
6. **Plan and check-in.** Click Plan and calendar. *"One page: the paycheck, each decision, and the next 90 days."* Point at the PDF and calendar buttons. Say: "The PDF and the `.ics` file are made by the worker, in tested code." Click Monthly check-in. Open the most recent month. Notice "What changed": each finding names the part of the plan it affects, such as a new recurring charge or a 401(k) election that never reached the pay stub. Click All check-ins and open the month before. Scroll to the cash flow against the plan. Point at the savings line reading "Ahead of plan". Say: "Each month we ask whether the decisions took effect. That is the part no budgeting app does."

Close with one sentence: "Every number came from tested code. What the model produced was a proposal until the person confirmed it."

**Rushed (2:30):** steps 2, 4, 5 and the check-in half of step 6. Skip Spending (say: "Spending shows the five tiles and the cash-flow diagram; we will skip it") and skip the Plan page.

### Steps that depend on open pull requests

These four pull requests were open on November 27. Check which have merged on December 9 and use the fallback wording for any that have not.

| Step | Depends on | If it is live | If it is not live |
|---|---|---|---|
| 3. Spending, the Other tile | PR #278 (issue 268) | "The five tiles add up to what is left over." | Four tiles are shown. Say: "Income, essentials, flexible and savings; debt payments and fees are in the diagram's grey Other bucket, and a fix on review adds a fifth tile." |
| 4. Decisions, the saved chip | PR #292 (issue 257) | "4 of 4 saved, 2 need review" matches the card and the side nav. | The chip reads "4 of 4 saved" only. Do not point at it; point at the Saved button and the Why page's version list instead. |
| 6. Check-in, "Ahead of plan" | PR #295 (issue 269) | "Saving more than planned reads Ahead of plan." | The line reads "Over plan" in a green tone. Say: "Saving more than planned is good; the tone says so and the wording is fixed in a pull request on review." |
| Account menu, Delete account | PR #291 (issue 267) | Only if asked about deletion: open the menu, click Account, then Delete account. The dialog asks the person to type "delete". | The menu shows Sign out and Delete account together. Say the same thing about the dialog; do not open the menu unprompted. |

Also open on November 27: PR #277 (issue 265) gives a loan a checkbox instead of a role picker and explains "No role" and "Not used" on the Link page. If it is not live, say "roles" and move on without opening a loan's picker.

### If something breaks

| What happens | What to do |
|---|---|
| The API is asleep (skeletons for a minute, or `/health` times out) | Say: "The API runs on a free instance that sleeps when idle; here is the same path recorded from production on December 6." Switch to `final-demo.mp4` and narrate steps 1 to 6 over it. Keep the curl running in a terminal; if it answers before the Why step, go back to the live app for Why onward. |
| The explanation is not written ("No explanation yet") | Click Write the explanation. While it runs, about 20 seconds, talk through the verifier: the model writes from the calculator's numbers and the retrieved IRS passages; plain code checks every number against a calculator output and every citation against the retrieval set; one retry, then a flagged fallback showing the calculator's own result. If it falls back, say so: "That is the fallback working as designed," and click Try again. |
| Plaid Link's iframe is slow or does not open | We never open Plaid Link on stage. If someone asks to see it, say the sandbox link runs through a non-production route and the accounts on the Link page came through it. Skip to the already-linked accounts. |
| Wi-Fi drops | Switch to the phone hotspot (checked at 6:30). If the app does not come back in 30 seconds, go to the recording. |
| A screen shows a stale or empty state we did not expect | Say what it is, do not debug it on stage, and move to the next step. Note it for the production pass. |
| A question we cannot answer | Say: "We do not know that off hand." Point at the report (`docs/final/report.md`) or the AI log and offer to follow up. Do not guess a number. |

## Part 3. LLM and AI integration (1:15)

Slides 6 and 7.

Which tools (slide 6). Five of them. Claude Code in the main session, Opus 5.5 in October and Fable 5.1 from November 26, wrote the specs, the briefs and the plan files, started the subagents, re-ran the gate and read every diff before merging it. Claude Code subagents did the building: on October 21, sixteen Opus 5.5 agents, two to four at a time, each in its own worktree with its own test database, built milestones M3 to M10 in one day, and the API tests went from 733 to 1,922; from November 26, one Fable 5.1 agent per issue produced 75 hardening pull requests, each from a plan file with a failing test first. Claude in Chrome clicked through production four times as the test user and found 79 issues with CI green each time. Factory Droid, which Hayden drove in December, gave pull request #389 the first GitHub review on the project and found a defect the tests had missed, then wrote the about-even verifier rule, migration 0029 and a scheduler fix. And Claude Sonnet 5.5 runs inside the product, behind one gateway module, for the three jobs on slide 4. Every piece of this work is in `docs/ai-log.md`: 87 entries, one per task, with the tool, the prompt, what it produced and what was wrong with it.

How they fit into the process (slide 7). It is a loop with a person at both ends. A person writes the spec, with inputs, outputs, numbered rules and hand-worked examples; nineteen exist. A person writes one brief per issue: the files, the migration to build on, a private test database, the definition of done. A Claude Code subagent builds in its own copy of the repository, writing the failing test from the spec's example first, then the code. The gate runs lint, 5,432 tests and the free evals on every pull request, and no agent can skip it; the eight rules in `CLAUDE.md` are enforced there, by tests and lint rather than by the prompt. Someone other than the author reads the diff and merges, and merging deploys. Then Claude in Chrome clicks through the live site as a user, and what it finds goes back into a spec or an issue, and the loop runs again. One rule not on the slide: a released prompt is never edited; a change is a new version with its own measured baseline.

The numbers: 1,052 commits, 5,432 tests, 87 AI log entries, 79 production bugs found by AI-driven passes, coverage 98% on the API and 97.7% on the web.

**Rushed (0:50):** name the five tools in one sentence each on slide 6, then on slide 7 walk the loop in one breath and say the numbers line.

## Part 4. Reflection and learnings (1:15)

Slides 8 to 11.

The scorecard. Nine metrics, nine met. Extraction accuracy 100% of 442 fields over 39 documents against a 95% target. Categorization 100% of 547 transactions against 90%. Recurring detection precision 100% and recall 95% against 90%. Calculators 50 of 50 spec examples. Check-ins 22 of 22 scenarios. Citations 100% and fallback 0% on 43 decisions. The last two need people, not CI. Ten people who had never seen the app went through setup, seven last night and three this afternoon. All ten finished in one sitting, so that one is met. The quiz went from 2.3 to 4.5 out of 5, a gain of 2.2 against a target of 2, so that one is met too, by a thin margin, and the next slide says why we call it thin.

What they learned (slide 9). On the two questions the tasks actually teach, the employer match and the pre-tax effect, three of ten were right before and nine and ten of ten after. The other three questions cover the W-4, the emergency fund and the health plan, steps the tasks never reach, and they rose too, which the session cannot take credit for; three people also started at four or five of five with no room to gain. So the quiz measures more than the session teaches, and we will score the taught questions separately next time. What gave people confidence, in their words, was the explanations, the cited IRS documents and the pay stub kept beside what was read. The two screens that cost hints are the step after the confirmed stub and the account roles; both are first on the fix list. The proposal promised that users leave with a setup plan and the understanding to make the next decision themselves; all ten left with one.

Where the AI was most and least effective (slide 10). Most effective, three things, each with a number. Building fast with checks: sixteen agents built eight milestones in one day, the API tests went from 733 to 1,922 that day, and every merge still had to pass lint and the full test suite. Writing the tests: 5,432 of them, all from the worked examples in our specs, and one property test found a mistake in our own spec before any user could. Testing the live app like a user: Claude in Chrome clicked through the real site four times and found 79 bugs with every automated check green.

Least effective: three times it failed quietly, and each time we changed something. The model's API key was misspelled on the server, `ABTHROPIC_API_KEY`, and the app ran for a day with no AI at all; every fallback worked as designed, so it looked healthy; now the server refuses to start without a valid key. A verified explanation said a planned tax withholding was already in effect, $423.16 a paycheck against the stub's $272.44; every number in it was correct and only the sentence was wrong, and the checker checks numbers; now the model sees the real figure from the pay stub, and in the eval suite a second model judges the wording. And an agent's regression test for a scrolling bug still passed with the fix switched off, because the bug only showed in windows 625 to 675 pixels tall; the test was green, so the fix looked proven; now every fix must fail its test first with the fix off, and the test checks its own setup.

And when an agent broke something it had never been told, two editing the same database migration, the categorizer calling ATM cash a transfer for three prompt versions, the brief or the prompt grew a line: briefs now name the files and the migration to build on, and a prompt gets a new version and a fresh measurement, never an edit.

What is next: connect the rest of the picture, 401(k) and IRA providers, brokerage and trading accounts and the spending apps people already use, so the check-in sees every account; teach what our ten testers asked for next, choosing a retirement plan, investing basics and where the money goes month to month, cited and still not advice; the savings priority ladder and the employer version; Plaid production access and a phone layout. The two screens the test showed are first on the fix list.

Thank you. We are happy to take questions.

**Rushed (0:55):** scorecard in two sentences (nine of nine met; ten people tested, all finished in one sitting, the quiz gain cleared the target by a thin margin and we say why it is thin), then on slide 10 the top row in one sentence and the first two table rows, then what is next in one sentence.
