# User test results

Sessions run: ____________ (dates). Facilitator: __________. Note taker: __________.
App tested: <https://first-paycheck-silk.vercel.app> at commit ________ (from
<https://first-paycheck-api.onrender.com/health>). Participants: ____ (target 5 to 8).

Fill this in from the observation sheets and the scored quizzes once every session is done. Use
participant numbers only. Leave a row blank rather than guess.

## 1. Scoring sheet

Score is the number right (0 to 5) from the key in `quiz.md`; confidence is the average of the five
"how sure" ratings. Gain is After minus Before. "One sitting" is Yes when tasks 1 to 6 were all S
or H on the observation sheet.

| Participant | Before score | After score | Gain | Before confidence | After confidence | One sitting (Y/N) | Fallbacks used |
| ----------- | ------------ | ----------- | ---- | ----------------- | ---------------- | ----------------- | -------------- |
| P01         |              |             |      |                   |                  |                   |                |
| P02         |              |             |      |                   |                  |                   |                |
| P03         |              |             |      |                   |                  |                   |                |
| P04         |              |             |      |                   |                  |                   |                |
| P05         |              |             |      |                   |                  |                   |                |
| P06         |              |             |      |                   |                  |                   |                |
| P07         |              |             |      |                   |                  |                   |                |
| P08         |              |             |      |                   |                  |                   |                |
| **Average** |              |             |      |                   |                  | **Share Y:**      |                |

Per question, how many people got it right in each round. A question nobody gains on points at
the screen that should teach it. The tasks reach only the 401(k) decision, so questions 3 to 5
(W-4, emergency fund, health plan) are a baseline for a later round, not a result.

| Question          | Right before (of n) | Right after (of n) | Taught by                |
| ----------------- | ------------------- | ------------------ | ------------------------ |
| 1. 401(k) match   |                     |                    | 401(k) step and Why page |
| 2. Pre-tax        |                     |                    | 401(k) result rows       |
| 3. W-4 Step 4(c)  |                     |                    | not reached              |
| 4. Emergency fund |                     |                    | not reached              |
| 5. HDHP           |                     |                    | not reached              |

## 2. Time per task

From the observation sheets, in m:ss. Outcome counts are S / H / F across participants.

| #   | Task                | P01 | P02 | P03 | P04 | P05 | P06 | P07 | P08 | Median | S / H / F |
| --- | ------------------- | --- | --- | --- | --- | --- | --- | --- | --- | ------ | --------- |
| 1   | Sign in             |     |     |     |     |     |     |     |     |        |           |
| 2   | Link your bank      |     |     |     |     |     |     |     |     |        |           |
| 3   | Add your pay stub   |     |     |     |     |     |     |     |     |        |           |
| 4   | Check what was read |     |     |     |     |     |     |     |     |        |           |
| 5   | Read your spending  |     |     |     |     |     |     |     |     |        |           |
| 6   | Decide your 401(k)  |     |     |     |     |     |     |     |     |        |           |
| 7   | Read why            |     |     |     |     |     |     |     |     |        |           |
| 8   | See your plan       |     |     |     |     |     |     |     |     |        |           |
|     | **Tasks 1 to 6**    |     |     |     |     |     |     |     |     |        |           |

Median ease (1 to 7) per task: 1 ____ 2 ____ 3 ____ 4 ____ 5 ____ 6 ____ 7 ____ 8 ____

## 3. The two metrics

| Metric (technical spec, section 5)   | Target | Result                                       | Met?  |
| ------------------------------------ | ------ | -------------------------------------------- | ----- |
| Understanding gain                   | +2.0   | average gain ____ (n = ____)                 | Y / N |
| Setup finished in 2 sittings or less | 80%    | ____ of ____ finished in one sitting = ____% | Y / N |

How to compute them:

- **Understanding gain** is the average of the Gain column in section 1. Participants who
  skipped a quiz round are left out and the n says so.
- **Setup finished** is the share of participants with Y in the One sitting column. A session
  that needed a fallback (CSV, Enter fields) still counts as finished when tasks 1 to 6 succeeded,
  with or without help; say how many in the note below. The spec allows two sittings, and one
  session is one sitting, so this is a stricter reading of the target.

Notes on the numbers (sessions with the API asleep, fallbacks used, anyone who stopped early):

-

## 4. Top problems

The five problems that hit the most people, worst first. Severity is the worst any one person had
(1 Blocker, 2 Major, 3 Minor). Quote one person.

| Rank | Task | Problem (screen, control, words on screen) | People hit (of n) | Worst severity | Quote | Issue |
| ---- | ---- | ------------------------------------------ | ----------------- | -------------- | ----- | ----- |
| 1    |      |                                            |                   |                |       | #     |
| 2    |      |                                            |                   |                |       | #     |
| 3    |      |                                            |                   |                |       | #     |
| 4    |      |                                            |                   |                |       | #     |
| 5    |      |                                            |                   |                |       | #     |

Smaller things worth a line each:

-

## 5. What people said

One line per participant from the debrief, as said:

- Learned:
- Unsure where:
- Number not trusted:
- One go or come back, and what would stop them:
- One change:

## 6. What changed because of it

One line per change that shipped, with the problem it answers and the pull request. Changes still
open go in the second list.

Shipped:

- (#rank above) ... : PR #

Open:

- (#rank above) ... : issue #

Not changing, and why:

-
