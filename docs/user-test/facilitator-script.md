# Facilitator script

About 45 minutes: 5 to set up and consent, 5 for the first quiz, 25 for the tasks, 5 for the
second quiz, 5 to debrief. Two people run each session: the facilitator, who talks, and a note
taker, who fills in `observation-sheet.md` and keeps time. Lines in quotes are said as written;
the rest is for you. Words in bold are the app's own words for a button, heading or badge.

## Setup (before the participant arrives)

- [ ] Ten minutes before: the app at <https://first-paycheck-silk.vercel.app> has been opened and
      is awake (no "The app is waking up" notice). See "Ten minutes before each session" in
      `README.md`.
- [ ] The test laptop is signed out of the app, with one fresh Chrome window at the sign-in page.
- [ ] This participant's test account works; its email and password are on the persona card.
- [ ] `Acme pay stub.pdf` (the synthetic stub) and `Bank export.csv` (the Plaid fallback) are on
      the desktop.
- [ ] The persona card and the Plaid sandbox card are printed (below).
- [ ] Two blank quizzes, one observation sheet and two consent forms are ready.
- [ ] Screen recording is ready but not started.

## 1. Welcome and consent (5 minutes)

"Thanks for coming. Today you will try an early version of an app called First Paycheck, which
helps someone with their first salaried job make their first-month money decisions. We are testing
the app, not you: if anything is confusing, that is the app's fault, and it is exactly what we want
to find."

Read `consent.md` aloud, answer questions, and get it signed. If they allow recording, start it
now.

"Everything you will use today is made up: a test account, a pretend bank and a pay stub we
created. Please do not type anything real about yourself. If a screen asks for something, use the
card I give you."

## 2. Before quiz (5 minutes)

"First, five quick questions. Answer what you think right now. 'I do not know' is a perfectly good
answer, and I will not tell you the answers until the end."

Hand over the quiz marked Before. Do not help. Collect it face down.

## 3. Tasks (25 minutes)

"I will give you a few tasks. Please think aloud as you go: say what you are looking for, what you
expect to happen, and anything that surprises you. I may not answer questions during a task,
because I want to see how the app does on its own, but I will help if you get stuck."

Hand over the persona card and the Plaid sandbox card:

> **Persona: Jordan Rivera.** Just started at Acme Corp, paid twice a month. Salary $65,000 a
> year. Single. Born in 1996. Acme matches 100% of what you put into your 401(k), up to 4% of
> your pay.
>
> **Test account:** email and password on this card.
>
> **Plaid sandbox bank:** First Platypus Bank. Username `user_good`, password `pass_good`. If asked
> for a code, `1234`.

For each task: read it aloud, start the note taker's timer when you finish reading, and stop it
when the success line is met or the participant gives up. If they are stuck for 2 minutes, give
the hint, and mark the task "with help". After each task, ask the ease question. If something on
the screen is broken rather than confusing, use the Fallbacks table in `README.md`.

**Ease question (after every task):** "On a scale of 1 to 7, where 1 is very hard and 7 is very
easy, how easy was that?"

### Task 1: Sign in

"You have just been given an account for First Paycheck. Sign in with the details on your card."

- Success: the first setup step is showing, headed **Link your accounts and add your documents**
  (the side nav calls it **Accounts and documents**). Signing in first shows a grey "Opening First
  Paycheck" card for a moment, then moves there on its own; that hop is not a wrong turn.
- Watch for: whether the two fields and **Sign in** are found without hesitation, whether the
  "Email me a sign-in link" button distracts them (it does nothing useful for this account).
- Hint: "The email and password are on the card."

### Task 2: Link your bank

"Connect the bank account your paycheck goes into, using the sandbox bank on your card."

- Success: First Platypus Bank's accounts (**Plaid Checking**, **Plaid Saving** and the rest) are
  listed in the **Bank accounts** card, the sync has finished, and the checking account's **Role**
  select reads **Spending**. The select starts at **No role (counted in spending and net worth)**
  and nothing sets it for them.
- Watch for: whether they find **Link a bank with Plaid**, how they react to Plaid's window
  (search for the bank, then the username and password from the card), whether they understand
  the Role select without being told, and what they make of its other choices (**Emergency fund**,
  **Not used**).
- Hint: "Look in the Bank accounts card." Second hint, for the role: "Each account has a Role."
- If Plaid's window will not open or gets stuck, use **Import a CSV** with `Bank export.csv` (see
  Fallbacks in `README.md`) and mark the task "with help".

### Task 3: Add your pay stub

"Upload your first pay stub. It is the file called Acme pay stub on the desktop."

- Success: the **Documents** card has a **Pay stub** row whose badge has gone from **Reading** to
  **Review needed**, with a second badge saying how many numbers were hidden (**2 numbers hidden**
  or similar).
- Watch for: whether they leave **Document type** on **Pay stub** or look at it at all, whether they
  use the **Add a document** drop zone or hunt for a button, whether they notice the note at the
  foot of the card ("We hide your Social Security and account numbers before we read a page...")
  and the hidden-numbers badge, and what they think it means. Ask afterwards: "What do you think
  happened to your Social Security number on that stub?"
- Hint: "Look in the Documents card, under the bank accounts."

### Task 4: Check what was read

"Check that the app read your pay stub correctly, and confirm it."

- Success: after **Confirm and continue**, the page headed **Your pay stub is confirmed** is
  showing, with the green note "Your plan now uses the amounts you checked. We deleted the file."
  Then ask them to press **Continue to spending**. (Spending does not open by itself.)
- Watch for: whether they compare each field in **What we read** with the source pane beside it,
  whether they edit anything, whether **Confirm all remaining** feels safe to them, whether they
  notice **The math checks out.** under the fields.
- Hint: "Use the Review button on the pay stub row."

### Task 5: Read your spending

"Without counting anything yourself, tell me how much money came into your accounts in the month
shown, and which kind of spending was the biggest."

- Success: they read the **Income deposited** tile and name the largest of **Essentials**,
  **Flexible**, **Savings** and **Other** (from the tiles, or from the diagram under them).
- Watch for: which part of the screen they use (tiles, the "Where each dollar of pay went"
  diagram, the transactions list), whether the bucket names make sense, whether they read the
  **Left over** line under the tiles, whether they notice the badges saying who labeled each
  transaction (**You**, **Our guess**, **Guess, check it**, **Known merchant**), and whether the
  month picker confuses them.
- Hint: "Start with the totals at the top."

### Task 6: Decide your 401(k)

"Go to your decisions. Choose how much of your pay to put into your 401(k) so you get your
employer's full match, and save that choice."

- Success: on the step headed **How much to put in your 401(k)**, the card's badge reads
  **Saved** (with today's date) at **4% of salary** or more, the big line in the result tile says
  the full $2,600 match is captured ("At 4% you would capture the full $2,600 match", or "You
  capture..." once it is in effect), and the chip at the top reads **1 of 4 saved**.
- The path: the Spending screen's **Use these numbers in decisions** button lands on the first
  decision step, **How much to keep for emergencies**. The 401(k) is the second step: **401(k)
  match** under **Decisions** in the side nav, or the footer button **Next: 401(k) match** (after
  PR #318: **Next: 401(k)**). The first time, the card asks for **Your plan details**: **Yearly
  salary**, **Filing status**, **How often you are paid**, **Employer match** (100% of the first
  4%) and **Year you were born**, all on the persona card, then **Save plan details**. It may
  instead ask first whether to use the salary the pay stub implies; either answer is fine. Then
  the **Your contribution** slider, then **Save**.
- Watch for: whether they stop at the emergency fund step thinking it is the task, how they fill
  the plan details form, how they move the slider, whether they read the cost per paycheck in the
  result rows before saving.
- Hint: "Decisions is in the menu on the left; the 401(k) is its second step." Second hint: "The
  card needs your plan details from the card before it can count."

### Task 7: Read why

"Find out why the app suggests that contribution, and tell me in your own words."

- Success: the page headed **Why contribute 4% to your 401(k)** is open with the green note "We
  checked every number here against the decision you saved, and each source links to the IRS page
  it quotes", and they explain the match in their own words.
- If the page says "Writing the explanation and checking its numbers. This can take up to half a
  minute.", wait with them; it fills in on its own. If it shows the saved numbers instead ("We
  could not write an explanation that matches your numbers..."), that is the fallback page: run
  the task on it and note it (see Fallbacks).
- Watch for: whether they open a link in the **Sources** card, whether they trust the explanation
  more or less after reading that it was checked, whether they find **All saved decisions** or
  **Change this decision**.
- Hint: "Look for Why this decision on the 401(k) card." (The link appears once the decision is
  saved.)

### Task 8 (only if under 20 minutes have passed): See your plan

"Find the one-page plan the app makes from your decisions, and download it."

- Success: the page headed **Your plan, on one page** is open and **Download PDF** has saved a
  file (the message under the buttons says "Downloaded first-paycheck-plan-....pdf").
- Watch for: whether they go through the side nav (**Plan and calendar**) or a footer, what they
  make of the "Still to decide" notice listing the three decisions not made.
- Hint: "Plan and calendar, in the menu on the left."
- This task does not count towards "finished in one sitting".

## 4. After quiz (5 minutes)

"Now the same five questions again. Answer what you think now."

Hand over the quiz marked After. Collect it. Only now, if they want, go through the answer key in
`quiz.md` with them.

## 5. Debrief (5 minutes)

Ask, and let the note taker write the answers down as said:

1. "What, if anything, did you learn today that you did not know before?"
2. "Was there a moment you were unsure what to do next? Where?"
3. "Was there a number on screen you did not trust? Which one, and why?"
4. "If this were your real first job, would you finish setting it up in one go, or come back
   later? What would make you stop?"
5. "If you could change one thing, what would it be?"

"Thank you. Everything you entered was made up, and I will delete the test account now."

Stop the recording. Then, with the participant gone, sign in as the test account, open the
account menu (top right), choose **Account**, then **Delete account**, type `delete` and press
**Delete my account**. The sign-in page confirms "Your account and its data were deleted." Record
the time on the observation sheet, and copy both quiz scores to `results.md`.

## Notes for the facilitator

- Do not lead: ask "What are you looking for?" instead of "Did you see the button?".
- Do not explain money concepts during the tasks; that would spoil the after quiz.
- If something breaks (a sync that never finishes, an error notice), note the exact words on screen
  and the time, then help them past it with the Fallbacks table in `README.md` and mark the task
  "with help". A bug is a finding, not a failed session.
- "Finished in one sitting" is Yes when tasks 1 to 6 all succeeded, with or without help.
