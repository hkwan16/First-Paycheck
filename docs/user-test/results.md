# User test results

Sessions run: December 10, 2026, three sessions in one afternoon. Facilitator: Rosman Cariño.
Note taker: Rosman Cariño (one person ran each session).
App tested: <https://first-paycheck-silk.vercel.app> at commit `4848b59` (from
<https://first-paycheck-api.onrender.com/health>, worker ok, Plaid sandbox complete). Participants: 3
(target 5 to 8; three is the floor the kit set for the rows to count).

Participant numbers only. Raw rows are in the facilitator's `sessions.csv` (kept outside the
repository with the account list); this page is `score.py`'s output plus the notes.

How the day differed from the kit: there was no printer, so the consent was read aloud and agreed
verbally, with the time and the witness noted; the quizzes were answered privately on the device and
read back to the note taker; task times were not kept; no screen was recorded. The scoring is
unaffected. The time column is empty below rather than estimated.

## 1. Scoring sheet

Score is the number right (0 to 5) from the key in `quiz.md`; confidence is the average of the five
"how sure" ratings. Gain is After minus Before. "One sitting" is Yes when tasks 1 to 6 were all S
or H on the observation sheet.

| Participant | Before score | After score | Gain | Before confidence | After confidence | One sitting (Y/N) | Fallbacks used |
| ----------- | ------------ | ----------- | ---- | ----------------- | ---------------- | ----------------- | -------------- |
| P01         | 5            | 5           | +0   | 4.8               | 5.0              | Y                 | none           |
| P02         | 0            | 5           | +5   | 2.2               | 3.0              | Y                 | none           |
| P03         | 1            | 4           | +3   | 3.6               | 3.0              | Y                 | none           |
| **Average** | 2.0          | 4.7         | +2.7 | 3.5               | 3.7              | **Share Y:** 100% (3 of 3) | |

Per question, how many people got it right in each round. The tasks reach only the 401(k) decision,
so questions 1 and 2 are the ones the session teaches; the gains on 3 to 5 happened but cannot be
credited to a screen the tasks showed.

| Question          | Right before (of 3) | Right after (of 3) | Taught by                |
| ----------------- | ------------------- | ------------------ | ------------------------ |
| 1. 401(k) match   | 1                   | 3                  | 401(k) step and Why page |
| 2. Pre-tax        | 1                   | 3                  | 401(k) result rows       |
| 3. W-4 Step 4(c)  | 2                   | 3                  | not reached              |
| 4. Emergency fund | 1                   | 2                  | not reached              |
| 5. HDHP           | 1                   | 3                  | not reached              |

On the two taught questions alone the average gain is +1.3 (P01 +0, P02 +2, P03 +2). P01 answered
all five correctly before touching the app, so that row has no room to gain. P03 answered question 4
as "10% of your yearly salary" in both rounds; the emergency fund step was not in the tasks.

## 2. Time per task

Times were not kept (see the note at the top). Outcome counts are S / H / F across participants.

| #   | Task                | P01 | P02 | P03 | Median | S / H / F |
| --- | ------------------- | --- | --- | --- | ------ | --------- |
| 1   | Sign in             | S   | S   | S   |        | 3 / 0 / 0 |
| 2   | Link your bank      | S   | S   | S   |        | 3 / 0 / 0 |
| 3   | Add your pay stub   | S   | S   | S   |        | 3 / 0 / 0 |
| 4   | Check what was read | S   | S   | S   |        | 3 / 0 / 0 |
| 5   | Read your spending  | S   | S   | S   |        | 3 / 0 / 0 |
| 6   | Decide your 401(k)  | S   | S   | S   |        | 3 / 0 / 0 |
| 7   | Read why            | S   | S   | S   |        | 3 / 0 / 0 |
| 8   | See your plan       |     | S   |     |        | 1 / 0 / 0 |
|     | **Tasks 1 to 6**    | S   | S   | S   |        | 3 / 0 / 0 |

Median ease (1 to 7) per task: 1 7, 2 7, 3 7, 4 7, 5 7, 6 7, 7 7. Every participant rated every
task 7. Task 8 was recorded for P02 only; it does not count toward one sitting. No hint was given on any task. Plaid Link opened and synced for all three; every pay stub
was read automatically and confirmed without manual entry; every Why page showed the verified note.

## 3. The two metrics

| Metric (technical spec, section 5)   | Target | Result                                       | Met?  |
| ------------------------------------ | ------ | -------------------------------------------- | ----- |
| Understanding gain                   | +2.0   | average gain +2.7 (n = 3)                    | Y     |
| Setup finished in 2 sittings or less | 80%    | 3 of 3 finished in one sitting = 100%        | Y     |

How to compute them:

- **Understanding gain** is the average of the Gain column in section 1. Nobody skipped a round.
- **Setup finished** is the share of participants with Y in the One sitting column. No session
  needed a fallback. The spec allows two sittings, and one session is one sitting, so this is a
  stricter reading of the target.

Notes on the numbers:

- n is 3, below the kit's 5 to 8. The gain rests on two participants; the third started at 5 of 5.
- The API was awake for every session; no "waking up" notice appeared all day.
- No fallback was used and nothing broke.
- P01 continued past the scripted tasks into the health plan step on their own and signed in to a
  real insurer account to find plan figures. That is outside the protocol (the consent asks for
  synthetic data only). The test accounts were kept until the sessions were written up and were deleted through the
  app's own account-deletion route on the evening of December 10, before submission; nothing from
  them was copied anywhere.

## 4. Top problems

Nothing blocked or slowed a task. One product problem was raised, by one person; the rest of the
debrief was scope.

| Rank | Task | Problem (screen, control, words on screen) | People hit (of n) | Worst severity | Quote | Issue |
| ---- | ---- | ------------------------------------------ | ----------------- | -------------- | ----- | ----- |
| 1    | Setup (after task 7) | The setup page does not say up front which documents to have ready; the health plan step wants a benefits summary the participant had to go and find | 1 of 3 | 2 | "It would have been best if the app told me to bring my health insurance documentation" | to file |

Smaller things worth a line each:

- Question 4 (emergency fund target) was the only question not at 3 of 3 afterwards; the emergency
  fund step is the first decision, before the 401(k), and the tasks skip past it.

## 5. What people said

One line per participant from the debrief, as said:

- P01: everything was easy; liked the explanations; wanted the app to go further for a married
  household, naming college savings for a child and tax guidance for a family.
- P02: "really liked the app"; liked the explanations and felt confident in the information because
  the IRS documents back up the claims; liked the PDF plan to keep for their records.
- P03: liked the application and felt informed; would like help choosing a retirement plan and
  possibly investments, then allowed that the retirement provider already does that, but wanted it
  all linked together in one place.

Learned: the match and the pre-tax effect (questions 1 and 2 went from 1 of 3 to 3 of 3).
Unsure where: nowhere reported. Number not trusted: none reported; P02 named the sources as the
reason to trust them. One go or come back: all three finished in one go. One change: say which
documents to have ready before setup starts (P01).

## 6. What changed because of it

Shipped:

- nothing yet; the sessions ran on the submission day.

Open:

- (#1 above) a "what to have ready" line on the setup page, listing the pay stub, the benefits
  summary and bank sign-in: issue to file.
- Scope requests for the roadmap, not the backlog: decisions for a married household and a child
  (P01); retirement plan and investment choice linked in one place (P03).

Not changing, and why:

- Tax recommendations for a family and investment picking: the product teaches the first-month
  decisions and does not give tax or investment advice; the Why pages cite the IRS pages they rely
  on and stop there.
