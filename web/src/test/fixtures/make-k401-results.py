"""Write k401-results.json: 401(k) match results computed by the API's own
calculator (api/calc/k401.py), for the MSW handler of POST /calc/401k-match
and the sample screens. The web app never computes a result, and neither do
its tests: they answer from this table.

Cases: the mockup's sample (J. Rivera, $65,000.00, semi-monthly, Acme matches
100% of the first 4%, single, age 30) at every slider stop from 0% to 15%,
spec 006 example 9, where the 402(g) and compensation limits both bind, and
the same new user at 0% on the salary the Acme stub implies (spec 005 rule
24a: 270,833 x 24 = 6,499,992 cents), saved without retyping it, issue
132's user (the stub-01 salary, 100% up to 3% then 50% up to 5%) at every
slider stop, and the sample after a raise to $70,000 (the salary question's
"Use $70,000", spec 005 rule 24c) at every stop. Each set is computed with
the rate its pay stub shows (`pay_stub_contribution_pct`, spec 006 rule 8a:
the sample's 0.00, stub-01's 3.00) and, where a test gives the stub no rate
or another one, with null or that rate.

Run from api/, then format:
    uv run python ../web/src/test/fixtures/make-k401-results.py
    (cd ../web && pnpm exec prettier --write src/test/fixtures/k401-results.json)
"""

import json
from pathlib import Path

from calc.k401 import K401MatchInput, k401_match

SAMPLE = {
    "salary_cents": 6_500_000,
    "pay_periods_per_year": 24,
    "match_tiers": [{"employee_pct_upto": "4.00", "employer_pct": "100.00"}],
    "tax_year": 2026,
    "filing_status": "single",
    "age": 30,
}

CAPPED = {
    "salary_cents": 50_000_000,
    "pay_periods_per_year": 26,
    "match_tiers": [
        {"employee_pct_upto": "3.00", "employer_pct": "100.00"},
        {"employee_pct_upto": "5.00", "employer_pct": "50.00"},
    ],
    "contribution_pct": "6.00",
    "tax_year": 2026,
    "filing_status": "single",
    "age": 30,
}


# Issue 132's user (spec 006 example 11): stub-01's $3,653.85 biweekly is
# 9,500,010 cents a year; the benefits summary matches 100% up to 3% and 50%
# up to 5%; single, 24 by the end of 2026.
STUB_01 = {
    "salary_cents": 9_500_010,
    "pay_periods_per_year": 26,
    "match_tiers": [
        {"employee_pct_upto": "3.00", "employer_pct": "100.00"},
        {"employee_pct_upto": "5.00", "employer_pct": "50.00"},
    ],
    "tax_year": 2026,
    "filing_status": "single",
    "age": 24,
}


# The sample after a raise: $2,916.67 twice a month, $70,000 to the dollar.
RAISE = {**SAMPLE, "salary_cents": 7_000_000}


def case(raw: dict[str, object], stub: str | None) -> dict[str, object]:
    inputs = K401MatchInput.model_validate({**raw, "pay_stub_contribution_pct": stub})
    return {
        "inputs": inputs.model_dump(mode="json"),
        "result": k401_match(inputs).model_dump(mode="json"),
    }


def stops(raw: dict[str, object], stub: str | None) -> list[dict[str, object]]:
    return [case({**raw, "contribution_pct": f"{pct}.00"}, stub) for pct in range(16)]


cases = stops(SAMPLE, "0.00") + stops(SAMPLE, None)
cases += [case(CAPPED, "0.00"), case(CAPPED, None)]
cases.append(case({**SAMPLE, "salary_cents": 6_499_992, "contribution_pct": "0.00"}, "0.00"))
cases += stops(STUB_01, "3.00") + stops(STUB_01, "0.00")
cases += stops(RAISE, "0.00")
Path(__file__).with_name("k401-results.json").write_text(json.dumps(cases, indent=2) + "\n")
