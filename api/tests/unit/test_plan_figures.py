"""Which calculator fields a plan shows (spec 016 rule 3, example 5)."""

from __future__ import annotations

from typing import Any

import pytest

from app.plan import PlanFigure, figures
from calc.emergency_fund import EmergencyFundInput, emergency_fund
from calc.health_plans import HealthPlansInput, health_plans
from calc.w4 import W4Input, w4
from db.enums import CalculatorKind
from tests.unit.calc import test_health_plans_examples as health_examples


def w4_figures(**entries: Any) -> list[PlanFigure]:
    inputs = W4Input.model_validate({"filing_status": "single", "tax_year": 2026, **entries})
    return figures(
        CalculatorKind.W4,
        inputs.model_dump(mode="json"),
        w4(inputs).model_dump(mode="json"),
    )


def keys(found: list[PlanFigure]) -> list[str]:
    return [figure.key for figure in found]


BASE_W4_KEYS = [
    "result.withholding_per_paycheck_cents",
    "result.projected_tax_after_credits_cents",
    "result.projected_refund_cents",
]


@pytest.mark.parametrize(
    ("entries", "extra"),
    [
        # Spec 014: a second job without Step 2 owes, so withhold more.
        (
            {
                "salary_cents": 5_000_000,
                "pay_periods_per_year": 26,
                "other_jobs_wages_cents": 2_000_000,
                "other_jobs_withholding_cents": 39_000,
            },
            ["result.suggested_extra_withholding_cents"],
        ),
        # Extra withholding that over-withholds is lowered.
        (
            {
                "salary_cents": 6_500_000,
                "pay_periods_per_year": 26,
                "extra_withholding_cents": 10_000,
            },
            ["result.suggested_extra_withholding_cents"],
        ),
        # Example 9: Step 2 with unequal jobs adds Step 4(b) deductions.
        (
            {
                "salary_cents": 9_000_000,
                "pay_periods_per_year": 26,
                "filing_status": "married_filing_jointly",
                "multiple_jobs": True,
                "other_jobs_wages_cents": 3_000_000,
                "other_jobs_withholding_cents": 142_012,
            },
            ["result.suggested_deductions_cents"],
        ),
        # Within $100 of zero: nothing to suggest.
        (
            {
                "salary_cents": 8_000_000,
                "pay_periods_per_year": 24,
                "other_income_cents": 200_000,
                "deductions_cents": 500_000,
            },
            [],
        ),
    ],
)
def test_w4_suggestion_figure_matches_the_suggestion(
    entries: dict[str, Any], extra: list[str]
) -> None:
    assert keys(w4_figures(**entries)) == BASE_W4_KEYS + extra


def test_w4_tax_label_names_the_year() -> None:
    found = w4_figures(salary_cents=6_500_000, pay_periods_per_year=24)
    assert found[1].label == "Federal income tax for 2026"


def test_w4_figures_are_in_plain_words_with_the_outcome_as_a_refund_figure() -> None:
    """Spec 016 rule 3 (issue 209): no \"negative is owed\"; the sign picks the words."""
    found = w4_figures(
        salary_cents=5_000_000,
        pay_periods_per_year=26,
        other_jobs_wages_cents=2_000_000,
        other_jobs_withholding_cents=39_000,
    )
    assert [(figure.label, figure.kind) for figure in found] == [
        ("Federal tax withheld per paycheck with your new W-4", "money"),
        ("Federal income tax for 2026", "money"),
        ("At tax time with your new W-4", "refund"),
        ("Extra withholding per paycheck, W-4 Step 4(c)", "money"),
    ]


@pytest.mark.parametrize(
    ("entries", "standing"),
    [
        # Example 7: 8 cents at 24 paychecks, inside the $12.00 rounding band.
        (
            {
                "salary_cents": 8_000_000,
                "pay_periods_per_year": 24,
                "other_income_cents": 200_000,
                "deductions_cents": 500_000,
            },
            "about_even",
        ),
        # Example 8: $2,400.08 back.
        (
            {
                "salary_cents": 6_500_000,
                "pay_periods_per_year": 26,
                "extra_withholding_cents": 10_000,
            },
            "refund",
        ),
        # Example 5: $2,360.08 due.
        (
            {
                "salary_cents": 5_000_000,
                "pay_periods_per_year": 26,
                "other_jobs_wages_cents": 2_000_000,
                "other_jobs_withholding_cents": 39_000,
            },
            "due",
        ),
    ],
)
def test_w4_refund_figure_carries_the_standing(entries: dict[str, Any], standing: str) -> None:
    """Spec 016 rule 3 and spec 014 rule 10b (issue 284): the refund figure carries the
    stored standing, so the Plan page and the PDF say "About even" where the W-4 card
    does; every other figure has none."""
    found = w4_figures(**entries)
    refund = next(figure for figure in found if figure.kind == "refund")
    assert refund.standing == standing
    assert all(figure.standing is None for figure in found if figure is not refund)


def test_w4_refund_figure_has_no_standing_for_a_result_stored_before_the_rule() -> None:
    inputs = W4Input.model_validate(
        {
            "filing_status": "single",
            "tax_year": 2026,
            "salary_cents": 8_000_000,
            "pay_periods_per_year": 24,
            "other_income_cents": 200_000,
            "deductions_cents": 500_000,
        }
    )
    stored = w4(inputs).model_dump(mode="json")
    for field in ("projected_standing", "current_standing", "suggested_standing"):
        del stored[field]
    found = figures(CalculatorKind.W4, inputs.model_dump(mode="json"), stored)
    refund = next(figure for figure in found if figure.kind == "refund")
    assert (refund.value, refund.standing) == (8, None)


def test_w4_deductions_figure_names_its_step() -> None:
    found = w4_figures(
        salary_cents=9_000_000,
        pay_periods_per_year=26,
        filing_status="married_filing_jointly",
        multiple_jobs=True,
        other_jobs_wages_cents=3_000_000,
        other_jobs_withholding_cents=142_012,
    )
    assert found[-1].label == "Deductions, W-4 Step 4(b)"


def test_fund_and_401k_labels_read_as_the_cards_do() -> None:
    """Spec 016 rule 3: \"Months to reach it\" as the fund card says it, and \"Match you miss
    a year\" as the 401(k) card says it. The balance the fund was worked out from says it is
    from when the decision was saved (issue 239): the goal's \"Saved so far\" is the linked
    account's balance now."""
    fund = EmergencyFundInput.model_validate(
        {
            "monthly_essentials_cents": 182_325,
            "target_months": 3,
            "current_balance_cents": 214_000,
            "monthly_contribution_cents": 30_000,
            "pay_periods_per_year": 24,
        }
    )
    found = figures(
        CalculatorKind.EMERGENCY_FUND,
        fund.model_dump(mode="json"),
        emergency_fund(fund).model_dump(mode="json"),
    )
    assert [figure.label for figure in found] == [
        "Target",
        "Monthly contribution",
        "Per paycheck",
        "Months to reach it",
        "Already saved when you decided",
    ]
    assert (found[-1].key, found[-1].kind, found[-1].value) == (
        "inputs.current_balance_cents",
        "money",
        214_000,
    )


def test_unreachable_fund_has_a_null_months_figure() -> None:
    inputs = EmergencyFundInput.model_validate(
        {
            "monthly_essentials_cents": 500_000,
            "target_months": 6,
            "current_balance_cents": 0,
            "monthly_contribution_cents": 1_000,
            "pay_periods_per_year": 26,
        }
    )
    found = figures(
        CalculatorKind.EMERGENCY_FUND,
        inputs.model_dump(mode="json"),
        emergency_fund(inputs).model_dump(mode="json"),
    )
    months = next(figure for figure in found if figure.key == "result.months_to_target")
    assert (months.kind, months.value) == ("count", None)


def test_health_costs_are_net_cost_figures_with_the_api_sign() -> None:
    """Spec 016 rule 3 and spec 012 rule 17: example 3 at low use comes out ahead."""
    inputs = HealthPlansInput.model_validate(
        {
            **health_examples.payload(
                [health_examples.A, health_examples.B], 9_000_000, 500_000, expected_usage="low"
            ),
            "selected_plan_index": 0,
        }
    )
    found = figures(
        CalculatorKind.HEALTH_PLANS,
        inputs.model_dump(mode="json"),
        health_plans(inputs).model_dump(mode="json"),
    )
    assert [(figure.key, figure.kind, figure.value) for figure in found] == [
        ("result.plans[0].name", "text", "Bronze HSA"),
        ("result.plans[0].low_cost_cents", "net_cost", -40_300),
        ("result.plans[0].annual_premium_cents", "money", 65_000),
        ("result.plans[0].worst_case_cents", "net_cost", 309_700),
    ]
