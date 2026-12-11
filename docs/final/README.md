# The final report, its recording and its screenshots

`report.md` is the source of the CS146S final report, written in Markdown so the repository and the submitted PDF match. To export: `pandoc docs/final/report.md -o First-Paycheck-Final-Report.pdf --pdf-engine=xelatex -V geometry:margin=1in` from the repo root (or open the file in a Markdown viewer and print to PDF); resolve the HTML comments first. The submission copy goes in the course folder's `Final-Release-Report/Submission/`, outside this repository.

## Recording and screenshots

[`final-demo.mp4`](final-demo.mp4) (109 seconds, 1280x720, H.264) is one continuous recording of the final release on production, made on December 6, 2026 against `main` at `2127023` (the API's `/health` named that commit and migration `0029_explanation_job_attempts`). A Playwright spec drove it (`web/e2e/capture-demo.spec.ts`, config `web/playwright.capture.config.ts`), signed in as a synthetic account (`demo-dryrun@example.com`) made for the run with "Auto Confirm User" in the Supabase dashboard, with a caption naming each of its seven scenes: link and upload, confirm the pay stub, the spending map, the four decisions (401(k), health plan, W-4), the checked explanation, the plan, and the monthly check-in. The 401(k) explanation on camera was written by the model during the run and verified against the calculator. The bank is Plaid's sandbox (`user_good` at First Platypus Bank), linked beforehand through `POST /sync/items` with `sandbox_institution_id`, since Plaid Link's iframe is not driven by automation and the production build has no e2e button.

The screenshots in [`screenshots/`](screenshots/) are from the same account and run, full page, numbered in the order a person meets the screens: `01-sign-in`, `03-link-linked`, `06-confirm-review`, `04-spending-transactions`, `05-spending-rule-notice`, `07-spending-tiles`, `08-spending-sankey`, `09-decisions-v1`, `10-decisions-v2`, `11-why-verified`, `12-plan`, `13-check-in`, `14-check-in-now` (the numbering is the alpha document's, kept so the two sets compare). The alpha's recording and screenshots from November 1 stay in `docs/alpha/` as the record of that release.

To make them again (about ten minutes; the command and its variables are documented at the top of `web/playwright.capture.config.ts`):

```bash
cd web
E2E_WEB_URL=https://first-paycheck-silk.vercel.app \
E2E_API_URL=https://first-paycheck-api.onrender.com \
E2E_CAPTURE_DIR=../docs/final/screenshots \
  pnpm exec playwright test -c playwright.capture.config.ts
```

Each run confirms the Acme stub once more, which counts it in October's cash flow again (`docs/backlog.yaml`), so run it once per account.
