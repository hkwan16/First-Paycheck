# User test results

Sessions run: seven on the evening of December 9, 2026 and three on the afternoon of December 10,
2026. Facilitator and note taker: Rosman Cariño (one person ran each session). App tested:
<https://first-paycheck-silk.vercel.app>; every session ran at commit `4848b59` (from
<https://first-paycheck-api.onrender.com/health>, worker ok, Plaid sandbox complete; the last merge
to `main` landed the night before the first session). Participants: 10 (target 5 to 8).

Participant numbers only. Raw rows are in the facilitator's `sessions.csv` (kept outside the
repository with the account list); this page is `score.py`'s output plus the notes.

How the sessions differed from the kit: there was no printer, so the consent was read aloud and
agreed verbally; the quizzes were answered privately on the device and read back to the note taker;
task times were not kept; no screen was recorded. The December 9 rows were entered into the CSV
from the facilitator's notes on December 10, and the test accounts those seven used were not
recorded (their rows record the accounts as deleted the same evening); on the evening of December 10 the facilitator re-read the notes and corrected P09's task
outcomes and six after-round answers (P04, P07, P09, P10). The numbers below are from the corrected
rows. The format changes do not affect the scoring. The time column is empty below rather than
estimated.

## 1. Scoring sheet

Score is the number right (0 to 5) from the key in `quiz.md`; confidence is the average of the five
"how sure" ratings. Gain is After minus Before. "One sitting" is Yes when tasks 1 to 6 were all S
or H on the observation sheet.

| Participant | Before score | After score | Gain | Before confidence | After confidence | One sitting (Y/N) | Fallbacks used |
| ----------- | ------------ | ----------- | ---- | ----------------- | ---------------- | ----------------- | -------------- |
| P01         | 5            | 5           | +0   | 4.8               | 5.0              | Y                 | none           |
| P02         | 0            | 5           | +5   | 2.2               | 3.0              | Y                 | none           |
| P03         | 1            | 4           | +3   | 3.6               | 3.0              | Y                 | none           |
| P04         | 1            | 5           | +4   | 3.6               | 5.0              | Y                 | none           |
| P05         | 1            | 3           | +2   | 2.2               | 3.6              | Y                 | none           |
| P06         | 4            | 5           | +1   | 3.4               | 4.2              | Y                 | none           |
| P07         | 2            | 5           | +3   | 3.4               | 3.6              | Y                 | none           |
| P08         | 3            | 4           | +1   | 2.6               | 3.8              | Y                 | none           |
| P09         | 2            | 4           | +2   | 3.2               | 3.2              | Y                 | none           |
| P10         | 4            | 5           | +1   | 3.4               | 3.6              | Y                 | none           |
| **Average** | 2.3          | 4.5         | +2.2 | 3.2               | 3.8              | **Share Y:** 100% (10 of 10) | |

Per question, how many people got it right in each round. The tasks reach only the 401(k) decision,
so questions 1 and 2 are the ones the session teaches; the gains on 3 to 5 happened but cannot be
credited to a screen the tasks showed.

| Question          | Right before (of 10) | Right after (of 10) | Taught by                |
| ----------------- | -------------------- | ------------------- | ------------------------ |
| 1. 401(k) match   | 3                    | 9                   | 401(k) step and Why page |
| 2. Pre-tax        | 3                    | 10                  | 401(k) result rows       |
| 3. W-4 Step 4(c)  | 6                    | 8                   | not reached              |
| 4. Emergency fund | 7                    | 8                   | not reached              |
| 5. HDHP           | 4                    | 10                  | not reached              |

On the two taught questions alone the average gain is +1.3 of a possible +2.0 (P01 +0, P02 +2,
P03 +2, P04 +2, P05 +2, P06 +1, P07 +2, P08 +1, P09 +1, P10 +0). Three rows had little room to
gain: P01 answered all five correctly before touching the app, P06 and P10 answered four and
finished at five. Questions 3 to 5 rose as well (6 to 8, 7 to 8, 4 to 10) although no task reaches
those steps; the session cannot take credit for that part of the gain.

## 2. Time per task

Times were not kept (see the note at the top). Outcome counts are S / H / F across participants.

| #   | Task                | P01 | P02 | P03 | P04 | P05 | P06 | P07 | P08 | P09 | P10 | Median | S / H / F  |
| --- | ------------------- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ------ | ---------- |
| 1   | Sign in             | S   | S   | S   | S   | S   | S   | S   | S   | S   | S   |        | 10 / 0 / 0 |
| 2   | Link your bank      | S   | S   | S   | S   | H   | S   | S   | S   | S   | H   |        | 8 / 2 / 0  |
| 3   | Add your pay stub   | S   | S   | S   | S   | S   | S   | S   | H   | S   | S   |        | 9 / 1 / 0  |
| 4   | Check what was read | S   | S   | S   | S   | S   | S   | S   | H   | S   | S   |        | 9 / 1 / 0  |
| 5   | Read your spending  | S   | S   | S   | S   | S   | S   | S   | S   | H   | S   |        | 9 / 1 / 0  |
| 6   | Decide your 401(k)  | S   | S   | S   | H   | S   | S   | S   | H   | S   | S   |        | 8 / 2 / 0  |
| 7   | Read why            | S   | S   | S   | S   | S   | S   | H   | S   | S   | S   |        | 9 / 1 / 0  |
| 8   | See your plan       |     | S   |     | S   | S   | S   | S   |     |     | S   |        | 6 / 0 / 0  |
|     | **Tasks 1 to 6**    | Y   | Y   | Y   | Y   | Y   | Y   | Y   | Y   | Y   | Y   |        | 10 of 10   |

Mean ease (1 to 7) per task: 1 6.2, 2 5.3, 3 5.8, 4 6.2, 5 6.3, 6 5.3, 7 6.3 (P09's task 7 ease was not recorded). The three December 10
participants rated every task 7; the December 9 group rated tasks 2 and 6 lowest. Task 8 is
recorded only where it was reached; it does not count toward one sitting. Eight hints were given
across the December 9 task attempts (three of them to P08) and none on December 10; no task failed. P09's row was first
entered as a task 6 failure and corrected by the facilitator on December 10. Plaid Link opened and synced
for everyone; every pay stub was read automatically and confirmed without manual entry; every Why
page that was reached showed the verified note.

## 3. The two metrics

| Metric (technical spec, section 5)   | Target | Result                                        | Met?  |
| ------------------------------------ | ------ | --------------------------------------------- | ----- |
| Understanding gain                   | +2.0   | average gain +2.2 (n = 10)                    | Y     |
| Setup finished in 2 sittings or less | 80%    | 10 of 10 finished in one sitting = 100%       | Y     |

How to compute them:

- **Understanding gain** is the average of the Gain column in section 1. Nobody skipped a round.
- **Setup finished** is the share of participants with Y in the One sitting column. No session
  needed a fallback. The spec allows two sittings, and one session is one sitting, so this is a
  stricter reading of the target.

Notes on the numbers:

- The gain clears the target by 0.2 of a point. Of the ten, three started at 4 or 5 of 5 and had
  little room to gain; everyone else gained at least 1. On the three December 10 participants alone
  the gain was +2.7; on the seven December 9 participants it was +2.0. Both groups are reported
  together because both were run under the same protocol.
- On the two questions the tasks teach, 3 of 10 were right before and 9 and 10 of 10 after. The
  quiz's other three questions cover steps (W-4, emergency fund, health plan) the tasks do not
  reach, and they rose too; the session cannot take credit for that part, so the margin over the
  target is thinner than +0.2 suggests. The next run should either extend the tasks to those steps
  or score the taught questions separately.
- Six of the December 9 after-round answers (P04 two, P07 one, P09 two, P10 one) were corrected on
  the evening of December 10 when the facilitator re-read the notes; the first entry had them
  wrong. The before-round answers were unchanged, as were the task outcomes other than P09's.
- The API was awake for every session except P07's, who waited through a cold start at sign in.
- No fallback was used and nothing broke.
- P01 continued past the scripted tasks into the health plan step on their own and signed in to a
  real insurer account to find plan figures. That is outside the protocol (the consent asks for
  synthetic data only). The December 10 accounts were kept until the sessions were written up and
  were deleted through the app's own account-deletion route on the evening of December 10, before
  submission; nothing from them was copied anywhere.

## 4. Top problems

Nothing blocked a task and no task failed. On December 9, eight task attempts needed a hint (three of them P08's); on December 10, none.
Ranked by how many people hit each problem.

| Rank | Task | Problem (screen, control, words on screen) | People hit (of n) | Worst severity | Quote or note | Issue |
| ---- | ---- | ------------------------------------------ | ----------------- | -------------- | ------------- | ----- |
| 1    | 6    | After the pay stub is confirmed, the 401(k) step is hard to find: one stopped on the emergency fund screen, one needed help finding the step | 2 of 10 | 2 | "Wanted a clearer way to jump to a specific decision" (P04); "a clearer next step after the stub finished processing" (P08) | to file |
| 2    | 2    | After Plaid links, the account roles (checking, spending) are missed until prompted | 2 of 10 | 2 | "Wanted a short explanation of the role choices" (P05); "what changing an account role would do" (P10) | to file |
| 3    | 3, 4 | Upload: looked for a browse button; then missed Review on the uploaded file | 1 of 10 | 2 | P08 | to file |
| 4    | 7    | After saving, the Why link is not where the person looks | 1 of 10 | 2 | "Wanted the link closer to the saved contribution" (P07) | to file |
| 5    | 5    | Read the latest deposit as the monthly income instead of the income tile | 1 of 10 | 2 | P09 | to file |
| 6    | 1    | A cold API start with no warm-up: unsure whether the app had opened | 1 of 10 | 2 | P07 | #258 shipped a message; the facilitator did not warm the API |
| 7    | Setup (after task 7) | The setup page does not say up front which documents to have ready; the health plan step wants a benefits summary the participant had to go and find | 1 of 10 | 2 | "It would have been best if the app told me to bring my health insurance documentation" (P01) | to file |

Smaller things worth a line each:

- Question 3 (W-4 Step 4(c)) and question 4 (emergency fund target) stayed at 8 of 10 afterwards;
  those steps are not in the tasks.
- P06 wanted a short list of the remaining decisions on the downloaded plan; P09 wanted the
  employer-match fields prefilled from the benefits summary.

## 5. What people said

One line per participant from the debrief, as said:

- P01: everything was easy; liked the explanations; wanted the app to go further for a married
  household, naming college savings for a child and tax guidance for a family.
- P02: "really liked the app"; liked the explanations and felt confident in the information because
  the IRS documents back up the claims; liked the PDF plan to keep for their records.
- P03: liked the application and felt informed; would like help choosing a retirement plan and
  possibly investments, then allowed that the retirement provider already does that, but wanted it
  all linked together in one place.
- P04: the 401(k) slider "clicked" once the employer match and the cost per paycheck were side by
  side; could picture using it when choosing benefits at a new job.
- P05: answered the spending questions from the totals at the top without reading transactions;
  would keep the PDF handy when setting up payroll and benefits.
- P06: the side-by-side pay stub review was one of the best parts; liked the IRS links on the Why
  page to look up the rules later.
- P07: seeing the annual employer match next to their own contribution made the choice concrete;
  could use the explanation to talk the choice through with someone else.
- P08: liked that the pay stub stayed visible while reviewing what was read, one amount at a time;
  the per-paycheck estimate gave a practical way to think about the contribution.
- P09: the spending summary is the screen they would come back to first; liked having one screen
  to refer to before the retirement decision.
- P10: liked leaving with a one-page PDF to file with the benefits paperwork; the short explanation
  of the match would help when revisiting the choice.

Learned: the match and the pre-tax effect (questions 1 and 2 went from 3 of 10 to 9 and 10 of 10).
Unsure where: the step after confirming the pay stub (two people), the account roles (two).
Number not trusted: none reported; P02 and P06 named the sources as the reason to trust them. One
go or come back: all ten finished in one go. One change: a visible next step from the confirmed
pay stub to the 401(k) decision.

## 6. What changed because of it

Shipped:

- nothing yet; the sessions ran the evening before and the day of submission.

Open:

- (#1 above) a visible next step from the confirmed pay stub into the decisions, and a way to jump
  to a named decision: issue to file.
- (#2) a one-line explanation of the account roles on the Link page, and what changing one does:
  issue to file.
- (#3, #4, #5) a browse control on upload, the Why link beside the saved contribution, and the
  income tile labeled as the monthly total: issues to file.
- (#7) a "what to have ready" line on the setup page, listing the pay stub, the benefits summary and
  bank sign-in: issue to file.
- The kit: warm the API before every session (the facilitator script says so; P07's session did
  not); extend the tasks to the emergency fund and health plan steps, or score the taught questions
  separately, before the understanding-gain target is read again.
- Scope requests for the roadmap, not the backlog: decisions for a married household and a child
  (P01); retirement plan and investment choice linked in one place (P03); the employer-match fields
  prefilled from the benefits summary (P09).

Not changing, and why:

- Tax recommendations for a family and investment picking: the product teaches the first-month
  decisions and does not give tax or investment advice; the Why pages cite the IRS pages they rely
  on and stop there.
