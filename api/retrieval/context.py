"""What the explain prompt is given about a decision (spec 008 rules 7 and 7a).

Facts are the decision's own numbers, formatted the way the verifier reads
them back; every fact passes ``verify_explanation`` by construction (a test
checks this on every spec 006 and spec 012 example). Labels carry no numbers
of their own; a health plan's name may, and ``name_numbers`` lets the verifier
accept them (spec 012 rule 16). A 401(k) decision also gets the rate the
newest confirmed pay stub shows, which is not part of the decision: the
decision holds the rate chosen, the stub what goes in now (issue 132). A W-4
decision gets what that stub withholds each paycheck the same way: the
decision holds what its entries would withhold, the stub what is withheld now
(issue 181).
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from decimal import Decimal
from typing import Any

from calc.health_plans import HealthPlansInput, HealthPlansResult
from calc.k401 import K401MatchInput, K401MatchResult, RateChange, RateCosts, rate_costs
from calc.pay_stub import StubRate, StubWithholding, stub_rate, stub_withholding
from calc.types import STORED
from calc.w4 import AtWithholding, Standing, W4Input, W4Result, at_withholding
from db.enums import CalculatorKind
from llm.schemas import ExplainCitation, ExplainContext, ExplainFact, ExplanationDraft
from retrieval.benefits_search import BenefitsPassage
from retrieval.citations import Citation
from verify.allowed import AllowedNumbers
from verify.fallback import at_stub_standing, fallback_draft
from verify.format import dollars, net_cost, percent
from verify.numbers import extract_numbers

__all__ = [
    "ABOVE_FULL_MATCH_NOTE",
    "BENEFITS_PASSAGES",
    "BENEFITS_QUERIES",
    "FULL_MATCH_EARNED_NOTE",
    "LIMIT_BEFORE_FULL_MATCH_NOTE",
    "W4_NO_STUB_NOTE",
    "W4_STUB_DIFFERS_NOTE",
    "W4_STUB_SAME_NOTE",
    "ExplainSetup",
    "context_digest",
    "context_numbers",
    "explain_context",
    "explain_setup",
    "health_notes",
    "k401_notes",
    "name_numbers",
    "w4_notes",
]

# The full-text query run over the user's benefits text for each calculator
# that can be explained. A calculator missing here has no explanation yet
# (emergency_fund: spec 011, out of scope).
BENEFITS_QUERIES: dict[CalculatorKind, str] = {
    CalculatorKind.K401_MATCH: "401(k) retirement match vesting",
    CalculatorKind.HEALTH_PLANS: "health plan deductible coinsurance out-of-pocket premium HSA",
    CalculatorKind.W4: "pre-tax premium payroll deduction 401(k)",
}
BENEFITS_PASSAGES = 3

CAPPED_NOTE = (
    "The contribution rate asks for more than the yearly 401(k) contribution limit, so"
    " contributions stop once the limit is reached; a plan that matches each paycheck"
    " may stop matching then too."
)
COMPENSATION_NOTE = (
    "The salary is above the yearly compensation limit, so the employer match is figured"
    " on pay up to that limit."
)
NO_MATCH_NOTE = "The plan has no employer match."
# Spec 008 rule 7c: why there is no cost of reaching the full match, and what
# the part above it is. No digits, and no cost said to be zero.
FULL_MATCH_EARNED_NOTE = (
    "The rate chosen earns the whole match, so it needs no raise to reach the full match."
)
LIMIT_BEFORE_FULL_MATCH_NOTE = (
    "The rate chosen reaches the yearly contribution limit before the full-match rate would, so"
    " a higher rate would put in no more over the year and earn no more match."
)
ABOVE_FULL_MATCH_NOTE = (
    "The rate chosen is above the full-match rate: the part above it earns no match but still"
    " comes out of each paycheck."
)
# Spec 008 rule 7a: what the newest confirmed pay stub says about the chosen
# rate. No digits, so a draft that repeats a note adds no number.
STUB_SAME_NOTE = (
    "The latest pay stub shows the rate chosen, so it is already in effect: it is what goes"
    " to the 401(k) from each paycheck now."
)
STUB_DIFFERS_NOTE = (
    "The latest pay stub shows a different rate from the one chosen. The pay stub shows what"
    " goes to the 401(k) now; the rate chosen takes effect only once the election is changed"
    " with the employer, so it is not in effect yet."
)
NO_STUB_NOTE = (
    "No confirmed pay stub shows what goes to the 401(k) now, so the rate chosen may not be"
    " in effect yet."
)


STUB_NOTES: dict[StubRate, str] = {
    StubRate.NONE: NO_STUB_NOTE,
    StubRate.CHOSEN: STUB_SAME_NOTE,
    StubRate.OTHER: STUB_DIFFERS_NOTE,
}


def k401_notes(data: K401MatchInput, result: K401MatchResult, costs: RateCosts) -> list[str]:
    """The situation after the stub note: no match; why there is no cost of
    reaching the full match, and the part above it (rule 7c); the limits."""
    notes = []
    if not data.match_tiers:
        notes.append(NO_MATCH_NOTE)
    elif result.per_paycheck_cost_delta_cents == 0:
        if data.contribution_pct >= result.full_match_pct:
            notes.append(FULL_MATCH_EARNED_NOTE)
        elif result.capped:
            notes.append(LIMIT_BEFORE_FULL_MATCH_NOTE)
        # Else the cost of reaching the match rounds to under half a cent a
        # paycheck: there is nothing to price and nothing to explain.
    if costs.above_full_match is not None:
        notes.append(ABOVE_FULL_MATCH_NOTE)
    if result.capped:
        notes.append(CAPPED_NOTE)
    if result.compensation_capped:
        notes.append(COMPENSATION_NOTE)
    return notes


def context_numbers(
    calculator: str,
    inputs: Mapping[str, Any],
    result: Mapping[str, Any],
    *,
    pay_stub_pct: Decimal | None = None,
    pay_stub_withholding_cents: int | None = None,
) -> dict[str, Any]:
    """What the context adds to a decision's own figures, keyed for
    ``AllowedNumbers.from_decision`` (spec 008 rule 12): a 401(k) decision's stub
    rate under a ``_pct`` key, read as a percentage (rule 7a), and the costs of
    rule 7c under ``_cents`` keys; a W-4 decision's stub withholding and the
    year's withholding and refund at it under ``_cents`` keys, read as money
    (rule 7b)."""
    if calculator == CalculatorKind.K401_MATCH:
        costs = rate_costs(K401MatchInput.model_validate(inputs, context=STORED), pay_stub_pct)
        numbers: dict[str, Any] = {}
        if pay_stub_pct is not None:
            numbers["pay_stub_contribution_pct"] = str(pay_stub_pct)
        for prefix, change in (
            ("pay_stub_change", costs.against_stub),
            ("above_full_match", costs.above_full_match),
        ):
            if change is not None:
                numbers[f"{prefix}_per_paycheck_cents"] = change.per_paycheck_cents
                numbers[f"{prefix}_per_paycheck_after_tax_cents"] = (
                    change.per_paycheck_after_tax_cents
                )
        return numbers
    if calculator == CalculatorKind.W4 and pay_stub_withholding_cents is not None:
        at = at_withholding(
            W4Input.model_validate(inputs, context=STORED),
            W4Result.model_validate(result),
            pay_stub_withholding_cents,
        )
        return {
            "pay_stub_withholding_per_paycheck_cents": pay_stub_withholding_cents,
            "pay_stub_annual_withholding_cents": at.annual_withholding_cents,
            "pay_stub_refund_cents": at.refund_cents,
        }
    return {}


AGAINST_STUB = "at the rate you chose than at the rate your latest pay stub shows"
TO_FULL_MATCH = "to raise the rate you chose to the full-match rate"


def _change_facts(change: RateChange, before: str, after: str) -> list[ExplainFact]:
    """A move's cost per paycheck before tax and its effect on take-home pay after
    federal income tax, each named by direction and the move it prices (rule 7c)."""
    more = change.per_paycheck_cents > 0
    return [
        ExplainFact(
            label=f"{'More' if more else 'Less'} taken per paycheck before tax {before}",
            value=dollars(abs(change.per_paycheck_cents)),
        ),
        ExplainFact(
            label=(
                f"{'Less' if more else 'More'} take-home pay per paycheck after federal income"
                f" tax {after}"
            ),
            value=dollars(abs(change.per_paycheck_after_tax_cents)),
        ),
    ]


def _k401_facts(
    data: K401MatchInput, result: K401MatchResult, pay_stub_pct: Decimal | None, costs: RateCosts
) -> list[ExplainFact]:
    def fact(label: str, value: str) -> ExplainFact:
        return ExplainFact(label=label, value=value)

    facts = [fact("Contribution rate you chose", percent(data.contribution_pct))]
    if pay_stub_pct is not None:
        facts.append(
            fact("401(k) contribution rate your latest pay stub shows", percent(pay_stub_pct))
        )
    if costs.against_stub is not None:
        facts += _change_facts(costs.against_stub, AGAINST_STUB, AGAINST_STUB)
    if data.match_tiers:
        facts += [
            fact("Contribution rate that earns the full match", percent(result.full_match_pct)),
            fact(
                "Employer match per year at the rate you chose",
                dollars(result.employer_match_cents_current),
            ),
            fact(
                "Employer match per year at the full-match rate",
                dollars(result.employer_match_cents_full),
            ),
            fact("Match you miss per year at the rate you chose", dollars(result.missed_cents)),
        ]
        # The extra needed to reach the match is a fact only when there is one:
        # at or above it, it is zero and says nothing about the rate chosen.
        if result.per_paycheck_cost_delta_cents > 0:
            facts += [
                fact(
                    f"More taken per paycheck before tax {TO_FULL_MATCH}",
                    dollars(result.per_paycheck_cost_delta_cents),
                ),
                fact(
                    f"Less take-home pay per paycheck after federal income tax {TO_FULL_MATCH}",
                    dollars(result.per_paycheck_after_tax_cost_cents),
                ),
            ]
        if costs.above_full_match is not None:
            facts += _change_facts(
                costs.above_full_match,
                "by the part of the rate you chose above the full-match rate",
                "from the part of the rate you chose above the full-match rate",
            )
    facts += [
        fact(
            "Federal marginal income tax rate the after-tax figures use",
            percent(result.marginal_rate_used),
        ),
        fact(
            "Your yearly contribution at the rate you chose",
            dollars(result.employee_annual_cents_current),
        ),
    ]
    if data.match_tiers:
        facts.append(
            fact(
                "Yearly contribution at the full-match rate",
                dollars(result.employee_annual_cents_full),
            )
        )
    facts += [
        fact("Yearly 401(k) contribution limit", dollars(result.deferral_limit_cents)),
        fact("Salary", dollars(data.salary_cents)),
        fact("Paychecks per year", str(data.pay_periods_per_year)),
        fact("Tax year", str(data.tax_year)),
    ]
    previous = None
    for tier in data.match_tiers:
        share = percent(tier.employer_pct)
        upto = percent(tier.employee_pct_upto)
        if previous is None:
            facts.append(
                fact(
                    "Employer match formula", f"{share} of what you contribute up to {upto} of pay"
                )
            )
        else:
            facts.append(
                fact(
                    "Employer match formula, next tier",
                    f"{share} of what you contribute from {previous} to {upto} of pay",
                )
            )
        previous = upto
    return facts


HSA_CAPPED_NOTE = (
    "The HSA contribution asked for is more than the yearly limit leaves room for after the"
    " employer's contribution, so only the part under the limit is counted."
)
BELOW_HDHP_NOTE = (
    "A plan labeled high-deductible misses this year's minimum deductible or maximum"
    " out-of-pocket for an HSA, so no HSA contribution is counted for it."
)
NEGATIVE_COST_NOTE = (
    "A cost written as an amount ahead means the employer's HSA money and the tax saved are"
    " more than the premiums and care, so the plan leaves the person that much ahead for the"
    " year. Write it the same way, as the amount followed by the word ahead, never with a minus"
    " sign."
)


def health_notes(data: HealthPlansInput, result: HealthPlansResult) -> list[str]:
    """The plain-words situation: which plan is cheapest, which one the user
    picked, pairs that never trade places, and the HSA caveats. Facts carry
    only numbers, so a draft that repeats a fact's value always shows one."""
    names = [plan.name for plan in result.plans]
    notes = [
        f"Expected medical use is {data.expected_usage}; at that use"
        f" {names[result.recommended_index]} costs the least.",
    ]
    if result.selected_index is not None:
        notes.append(f"The plan picked is {names[result.selected_index]}.")
    for pair in result.pairs:
        if not pair.break_even_spends_cents and pair.cheaper_at_zero_index is not None:
            other = (
                pair.plan_b_index
                if pair.cheaper_at_zero_index == pair.plan_a_index
                else pair.plan_a_index
            )
            notes.append(
                f"{names[pair.cheaper_at_zero_index]} costs less than {names[other]} at every"
                " level of medical spending."
            )
    if any(plan.hsa_capped for plan in result.plans):
        notes.append(HSA_CAPPED_NOTE)
    if any(plan.kind == "hdhp" and not plan.hsa_eligible for plan in result.plans):
        notes.append(BELOW_HDHP_NOTE)
    if any(plan.low_cost_cents < 0 for plan in result.plans):
        notes.append(NEGATIVE_COST_NOTE)
    return notes


def _health_facts(data: HealthPlansInput, result: HealthPlansResult) -> list[ExplainFact]:
    def fact(label: str, value: str) -> ExplainFact:
        return ExplainFact(label=label, value=value)

    usage = {
        "low": data.usage_low_cents,
        "medium": data.usage_medium_cents,
        "high": data.usage_high_cents,
    }
    names = [plan.name for plan in result.plans]
    facts = [fact("Federal marginal tax rate used", percent(result.marginal_rate_used))]
    facts += [
        fact(f"Medical spending per year at {level} use", dollars(cents))
        for level, cents in usage.items()
    ]
    facts += [
        fact("Yearly HSA contribution limit, self-only", dollars(result.hsa_limit_cents)),
        fact("Lowest deductible an HSA plan may have", dollars(result.hdhp_min_deductible_cents)),
        fact(
            "Highest out-of-pocket maximum an HSA plan may have", dollars(result.hdhp_max_oop_cents)
        ),
    ]
    for option, cost in zip(data.plans, result.plans, strict=True):
        name = option.name
        facts += [
            fact(f"{name}: premiums per year", dollars(cost.annual_premium_cents)),
            fact(f"{name}: deductible", dollars(option.deductible_cents)),
            fact(f"{name}: your share after the deductible", percent(option.coinsurance_pct)),
            fact(f"{name}: out-of-pocket maximum", dollars(option.oop_max_cents)),
        ]
        if cost.employer_hsa_cents:
            facts.append(
                fact(f"{name}: employer HSA contribution", dollars(cost.employer_hsa_cents))
            )
        if cost.hsa_eligible:
            facts += [
                fact(f"{name}: your HSA contribution counted", dollars(cost.employee_hsa_cents)),
                fact(
                    f"{name}: federal tax your HSA contribution saves",
                    dollars(cost.hsa_tax_savings_cents),
                ),
            ]
        facts += [
            fact(f"{name}: cost per year at low medical use", net_cost(cost.low_cost_cents)),
            fact(f"{name}: cost per year at medium medical use", net_cost(cost.medium_cost_cents)),
            fact(f"{name}: cost per year at high medical use", net_cost(cost.high_cost_cents)),
            fact(
                f"{name}: cost per year at the out-of-pocket maximum",
                net_cost(cost.worst_case_cents),
            ),
        ]
    for pair in result.pairs:
        spends = pair.break_even_spends_cents
        if spends:
            label = (
                f"{names[pair.plan_a_index]} versus {names[pair.plan_b_index]}: yearly medical"
                " spending where the cheaper plan changes"
            )
            facts.append(fact(label, ", ".join(dollars(spend) for spend in spends)))
    facts += [
        fact("Salary", dollars(data.salary_cents)),
        fact("Paychecks per year", str(data.pay_periods_per_year)),
        fact("Tax year", str(data.tax_year)),
    ]
    return facts


# Spec 008 rule 7b: what the newest confirmed pay stub withholds against what the
# W-4 entries would. No digits, like every note ("W-4" is a name, not a figure).
W4_STUB_SAME_NOTE = (
    "The latest pay stub withholds what these entries give, so they are already in effect:"
    " it is what is withheld from each paycheck now."
)
W4_STUB_DIFFERS_NOTE = (
    "The latest pay stub withholds a different amount from what these entries give. The pay"
    " stub shows what is withheld from each paycheck now; these entries change it only once"
    " the employer has the new Form W-4, so the projection with them is not what happens now."
)
W4_NO_STUB_NOTE = (
    "No confirmed pay stub on this pay schedule shows what is withheld from each paycheck"
    " now, so it is not known whether these entries are in effect."
)
W4_STUB_NOTES: dict[StubWithholding, str] = {
    StubWithholding.NONE: W4_NO_STUB_NOTE,
    StubWithholding.ENTRIES: W4_STUB_SAME_NOTE,
    StubWithholding.OTHER: W4_STUB_DIFFERS_NOTE,
}
# The projection with the entries, by the sign of the refund.
REFUND_NOTE = (
    "With these entries the projection is a refund: they would withhold more than the year's tax."
)
BALANCE_DUE_NOTE = (
    "With these entries the projection is a balance due: they would withhold less than the"
    " year's tax."
)
EVEN_NOTE = "With these entries what is withheld would match the projected tax for the year."
# Spec 014 rule 10b (issue 284): inside payroll's rounding band the W-4 card says
# about even, so the explanation does too, and no fact gives the cents.
ABOUT_EVEN_NOTE = (
    "With these entries the projection is about even: any refund or balance due is within"
    " the rounding payroll is allowed, too small to tell from zero."
)
# The outcome at the stub's withholding, when it differs from the entries'.
STUB_REFUND_NOTE = (
    "At what the latest pay stub withholds, the year ends in a refund: more is withheld than"
    " the year's tax."
)
STUB_BALANCE_DUE_NOTE = (
    "At what the latest pay stub withholds, the year ends in a balance due: less is withheld"
    " than the year's tax."
)
STUB_EVEN_NOTE = (
    "At what the latest pay stub withholds, what is withheld matches the projected tax for the"
    " year."
)
STUB_ABOUT_EVEN_NOTE = (
    "At what the latest pay stub withholds, the year ends about even: any refund or balance"
    " due is within the rounding payroll is allowed, too small to tell from zero."
)
SUGGESTED_ABOUT_EVEN_NOTE = (
    "With the suggested entries the projection is about even: any refund or balance due is"
    " within the rounding payroll is allowed."
)


def _outcome_note(
    cents: int, standing: Standing | None, refund: str, balance_due: str, even: str, about: str
) -> str:
    """The note for a refund: by its standing when the result carries one (spec 014
    rule 10b), else by its sign, as for a result stored before the rule."""
    if standing == "about_even":
        return about
    if cents > 0:
        return refund
    return balance_due if cents < 0 else even


STEP2_NOTE = (
    "Step 2 is checked, so this job's withholding uses half the standard deduction and half"
    " of each tax bracket, on the assumption that the other job pays about the same."
)
STEP2_ALONE_NOTE = (
    "Step 2 is checked but no other job's wages were given, so this job withholds more than"
    " it needs; leaving Step 2 unchecked is the simpler fix."
)
RAISE_EXTRA_NOTE = (
    "The suggestion adds whole dollars of extra withholding in Step 4(c) to each paycheck,"
    " which brings the projection close to zero."
)
LOWER_EXTRA_NOTE = (
    "The suggestion lowers the extra withholding in Step 4(c), which brings the projection"
    " closer to zero."
)
ADD_DEDUCTIONS_NOTE = (
    "The suggested Step 4(b) amount is more than the deductions expected; it only lowers"
    " withholding, so the expected deductions stay as they are when it is saved."
)
CREDITS_EXCEED_NOTE = (
    "The credits are more than the tax, so nothing is withheld for income tax; the part of"
    " the credits left over is not counted as a refund here."
)
K401_CAPPED_NOTE = (
    "The 401(k) rate asks for more than the yearly contribution limit, so only the limit is"
    " counted as pre-tax pay."
)


def _at_stub(
    data: W4Input, result: W4Result, pay_stub_withholding_cents: int | None
) -> AtWithholding | None:
    """Rule 10a's figures at the stub, only when the stub withholds another amount
    (spec 008 rule 7b): at the entries' own amount they are the projection's."""
    case = stub_withholding(result.withholding_per_paycheck_cents, pay_stub_withholding_cents)
    if case is not StubWithholding.OTHER or pay_stub_withholding_cents is None:
        return None
    return at_withholding(data, result, pay_stub_withholding_cents)


def w4_notes(
    data: W4Input, result: W4Result, *, pay_stub_withholding_cents: int | None
) -> list[str]:
    """The plain-words situation: what the stub says against the entries (spec 008
    rule 7b), refund or balance due with the entries and at the stub, Step 2, the
    suggestion and the caveats. No digits, so a draft that repeats a note adds no
    number."""
    case = stub_withholding(result.withholding_per_paycheck_cents, pay_stub_withholding_cents)
    notes = [
        W4_STUB_NOTES[case],
        _outcome_note(
            result.projected_refund_cents,
            result.projected_standing,
            REFUND_NOTE,
            BALANCE_DUE_NOTE,
            EVEN_NOTE,
            ABOUT_EVEN_NOTE,
        ),
    ]
    at_stub = _at_stub(data, result, pay_stub_withholding_cents)
    if at_stub is not None:
        notes.append(
            _outcome_note(
                at_stub.refund_cents,
                at_stub_standing(data, result, at_stub),
                STUB_REFUND_NOTE,
                STUB_BALANCE_DUE_NOTE,
                STUB_EVEN_NOTE,
                STUB_ABOUT_EVEN_NOTE,
            )
        )
    if data.multiple_jobs:
        notes.append(STEP2_NOTE if data.other_jobs_wages_cents > 0 else STEP2_ALONE_NOTE)
    notes += {
        "increase_extra_withholding": [RAISE_EXTRA_NOTE],
        "decrease_extra_withholding": [LOWER_EXTRA_NOTE],
        "increase_deductions": [ADD_DEDUCTIONS_NOTE],
        "none": [],
    }[result.suggestion]
    if result.suggestion != "none" and result.suggested_standing == "about_even":
        notes.append(SUGGESTED_ABOUT_EVEN_NOTE)
    if 0 < result.projected_tax_cents <= data.dependents_credit_cents:
        notes.append(CREDITS_EXCEED_NOTE)
    if result.k401_capped:
        notes.append(K401_CAPPED_NOTE)
    return notes


def _refund_facts(label: str, cents: int, standing: Standing | None) -> list[ExplainFact]:
    """A refund as itself, a balance due by its size under its own label; none at all
    when the standing is about even (spec 014 rule 10b, issue 284), so no fact gives
    cents the W-4 card does not: its note says about even instead."""
    if standing == "about_even":
        return []
    if cents < 0:
        return [ExplainFact(label=label.replace("refund", "balance due"), value=dollars(-cents))]
    return [ExplainFact(label=label, value=dollars(cents))]


def _w4_facts(
    data: W4Input, result: W4Result, pay_stub_withholding_cents: int | None
) -> list[ExplainFact]:
    """Whose each withholding figure is, the entries' or the stub's (spec 008 rule 7b)."""

    def fact(label: str, cents: int) -> ExplainFact:
        return ExplainFact(label=label, value=dollars(cents))

    at_stub = _at_stub(data, result, pay_stub_withholding_cents)
    facts = [
        fact(
            "Federal income tax these entries would withhold per paycheck",
            result.withholding_per_paycheck_cents,
        )
    ]
    if pay_stub_withholding_cents is not None:
        facts.append(
            fact(
                "Federal income tax your latest pay stub withholds per paycheck",
                pay_stub_withholding_cents,
            )
        )
    facts.append(
        fact(
            "Federal income tax these entries would withhold per year",
            result.annual_withholding_cents,
        )
    )
    if at_stub is not None:
        facts.append(
            fact(
                "Federal income tax withheld per year if every paycheck withholds what your"
                " latest pay stub does",
                at_stub.annual_withholding_cents,
            )
        )
    facts += [
        fact(
            "Projected federal income tax for the year before credits", result.projected_tax_cents
        ),
        fact(
            "Projected federal income tax for the year after credits",
            result.projected_tax_after_credits_cents,
        ),
    ]
    facts += _refund_facts(
        "Projected refund with these entries",
        result.projected_refund_cents,
        result.projected_standing,
    )
    if at_stub is not None:
        facts += _refund_facts(
            "Projected refund at your pay stub's withholding",
            at_stub.refund_cents,
            at_stub_standing(data, result, at_stub),
        )
    facts += [
        fact("Projected taxable income", result.projected_taxable_income_cents),
        fact(
            "Wages subject to income tax withholding per paycheck",
            result.taxable_wages_per_paycheck_cents,
        ),
        fact("Yearly wage amount the withholding table uses", result.adjusted_annual_wage_cents),
        ExplainFact(label="Withholding table rate", value=percent(result.withholding_rate_pct)),
    ]
    if result.k401_annual_cents:
        facts += [
            ExplainFact(
                label="401(k) contribution rate", value=percent(data.k401_contribution_pct)
            ),
            fact("401(k) contributions per year, before tax", result.k401_annual_cents),
        ]
    if result.health_premium_annual_cents:
        facts.append(
            fact("Health premiums per year, before tax", result.health_premium_annual_cents)
        )
    entries = (
        ("Step 3 credits per year", data.dependents_credit_cents),
        ("Step 4(a) other income per year", data.other_income_cents),
        ("Step 4(b) deductions per year", data.deductions_cents),
        ("Step 4(c) extra withholding per paycheck", data.extra_withholding_cents),
        ("Other jobs' wages per year", data.other_jobs_wages_cents),
        ("Other jobs' federal income tax withheld per year", data.other_jobs_withholding_cents),
    )
    facts += [fact(label, cents) for label, cents in entries if cents]
    if data.expected_deductions_cents is not None:
        facts.append(
            fact(
                "Deductions expected beyond the standard deduction", data.expected_deductions_cents
            )
        )
    if result.suggestion != "none":
        if result.suggested_extra_withholding_cents != data.extra_withholding_cents:
            facts.append(
                fact(
                    "Suggested Step 4(c) extra withholding per paycheck",
                    result.suggested_extra_withholding_cents,
                )
            )
        if result.suggested_deductions_cents != data.deductions_cents:
            facts.append(fact("Suggested Step 4(b) deductions", result.suggested_deductions_cents))
        facts += _refund_facts(
            "Projected refund with the suggested entries",
            result.suggested_refund_cents,
            result.suggested_standing,
        )
    facts += [
        fact("Salary", data.salary_cents),
        ExplainFact(label="Paychecks per year", value=str(data.pay_periods_per_year)),
        ExplainFact(label="Tax year", value=str(data.tax_year)),
    ]
    return facts


def name_numbers(calculator: str, inputs: Mapping[str, Any]) -> dict[str, list[Any]]:
    """The numbers inside health plan names ("Gold PPO 2", "Silver $500"), keyed so
    ``AllowedNumbers.from_decision`` reads them as plain, money and percent values.
    A plan's name is the user's confirmed text, not a figure the model made up."""
    if calculator != CalculatorKind.HEALTH_PLANS:
        return {}
    plain: list[int] = []
    cents: list[int] = []
    percents: list[str] = []
    for plan in inputs.get("plans", []):
        for token in extract_numbers(str(plan.get("name", ""))):
            value = abs(token.value)
            if token.kind == "money":
                cents.append(int(value * 100))
            elif token.kind == "percent":
                percents.append(str(value))
            elif value == value.to_integral_value():
                plain.append(int(value))
    extras: dict[str, list[Any]] = {}
    for key, values in (
        ("plan_name_numbers", plain),
        ("plan_name_cents", cents),
        ("plan_name_pct", percents),
    ):
        if values:
            extras[key] = values
    return extras


def _ordered(citations: Sequence[Citation], first: Sequence[str]) -> list[Citation]:
    """The result's own keys first, in its order, then the rest by key."""
    rank = {key: index for index, key in enumerate(first)}
    return sorted(citations, key=lambda c: (rank.get(c.key, len(rank)), c.key))


def explain_context(
    calculator: str,
    inputs: Mapping[str, Any],
    result: Mapping[str, Any],
    citations: Sequence[Citation],
    passages: Sequence[BenefitsPassage],
    *,
    pay_stub_pct: Decimal | None = None,
    pay_stub_withholding_cents: int | None = None,
) -> ExplainContext:
    """``pay_stub_pct`` is the newest confirmed stub's 401(k) rate (spec 008 rule
    7a), None without a stub; only a ``k401_match`` decision uses it.
    ``pay_stub_withholding_cents`` is what that stub withholds each paycheck when
    it is on the decision's pay schedule, else None (rule 7b); only a ``w4``
    decision uses it."""
    if calculator == CalculatorKind.HEALTH_PLANS:
        plans = HealthPlansInput.model_validate(inputs, context=STORED)
        compared = HealthPlansResult.model_validate(result)
        return ExplainContext(
            calculator=calculator,
            tax_year=plans.tax_year,
            facts=_health_facts(plans, compared),
            notes=health_notes(plans, compared),
            citations=[
                ExplainCitation(key=c.key, title=c.title, passage=c.passage)
                for c in _ordered(citations, compared.citation_keys)
            ],
            benefits_passages=[passage.text for passage in passages],
        )
    if calculator == CalculatorKind.W4:
        entries = W4Input.model_validate(inputs, context=STORED)
        projected = W4Result.model_validate(result)
        return ExplainContext(
            calculator=calculator,
            tax_year=entries.tax_year,
            facts=_w4_facts(entries, projected, pay_stub_withholding_cents),
            notes=w4_notes(
                entries, projected, pay_stub_withholding_cents=pay_stub_withholding_cents
            ),
            citations=[
                ExplainCitation(key=c.key, title=c.title, passage=c.passage)
                for c in _ordered(citations, projected.citation_keys)
            ],
            benefits_passages=[passage.text for passage in passages],
        )
    if calculator != CalculatorKind.K401_MATCH:
        raise ValueError(f"no explanation context for calculator {calculator!r} yet")
    data = K401MatchInput.model_validate(inputs, context=STORED)
    computed = K401MatchResult.model_validate(result)
    costs = rate_costs(data, pay_stub_pct)
    return ExplainContext(
        calculator=calculator,
        tax_year=data.tax_year,
        facts=_k401_facts(data, computed, pay_stub_pct, costs),
        notes=[
            STUB_NOTES[stub_rate(data.contribution_pct, pay_stub_pct)],
            *k401_notes(data, computed, costs),
        ],
        citations=[
            ExplainCitation(key=c.key, title=c.title, passage=c.passage)
            for c in _ordered(citations, computed.citation_keys)
        ],
        benefits_passages=[passage.text for passage in passages],
    )


def context_digest(context: ExplainContext) -> str:
    """The SHA-256 (lowercase hex) of the context as canonical JSON (spec 008
    rule 19a): sorted keys, no whitespace, UTF-8. The context holds every fact,
    note and passage a run is written from and checked against, so two runs
    with the same digest were given the same things."""
    canonical = json.dumps(
        context.model_dump(mode="json"),
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class ExplainSetup:
    """Everything a run of ``verify.flow.run_explain`` takes besides the model,
    built once from the same reading of the pay stub for ``POST /explain`` and the evals."""

    context: ExplainContext
    allowed_numbers: AllowedNumbers
    citation_keys: frozenset[str]
    fallback: ExplanationDraft

    @property
    def digest(self) -> str:
        """What every row of a run from this setup stores (rule 19a)."""
        return context_digest(self.context)


def explain_setup(
    calculator: str,
    inputs: Mapping[str, Any],
    result: Mapping[str, Any],
    citations: Sequence[Citation],
    passages: Sequence[BenefitsPassage],
    *,
    pay_stub_pct: Decimal | None,
    pay_stub_withholding_cents: int | None,
) -> ExplainSetup:
    """The context, the numbers the verifier allows, the citation keys and the
    fallback for one decision (spec 008 rules 7-17), all from the same reading of
    the newest stub: its 401(k) rate (rule 7a) and what it withholds each
    paycheck on the decision's pay schedule (rule 7b)."""
    keys = frozenset(citation.key for citation in citations)
    allowed = AllowedNumbers.from_decision(
        inputs,
        result,
        name_numbers(calculator, inputs),
        context_numbers(
            calculator,
            inputs,
            result,
            pay_stub_pct=pay_stub_pct,
            pay_stub_withholding_cents=pay_stub_withholding_cents,
        ),
    )
    about_even: set[Decimal] = set()
    if calculator == CalculatorKind.W4:
        entries = W4Input.model_validate(inputs, context=STORED)
        projected = W4Result.model_validate(result)
        if projected.projected_standing == "about_even":
            about_even.add(Decimal(abs(projected.projected_refund_cents)) / 100)
        if projected.suggestion != "none" and projected.suggested_standing == "about_even":
            about_even.add(Decimal(abs(projected.suggested_refund_cents)) / 100)
        at_stub = _at_stub(entries, projected, pay_stub_withholding_cents)
        if at_stub is not None and at_stub_standing(entries, projected, at_stub) == "about_even":
            about_even.add(Decimal(abs(at_stub.refund_cents)) / 100)
    return ExplainSetup(
        context=explain_context(
            calculator,
            inputs,
            result,
            citations,
            passages,
            pay_stub_pct=pay_stub_pct,
            pay_stub_withholding_cents=pay_stub_withholding_cents,
        ),
        # Rule 14a: no 401(k) cost the context gives is zero (rule 7c).
        allowed_numbers=replace(
            allowed,
            zero_cost=calculator != CalculatorKind.K401_MATCH,
            about_even_outcomes=frozenset(about_even),
        ),
        citation_keys=keys,
        fallback=fallback_draft(
            calculator,
            inputs,
            result,
            keys,
            pay_stub_pct=pay_stub_pct,
            pay_stub_withholding_cents=pay_stub_withholding_cents,
        ),
    )
