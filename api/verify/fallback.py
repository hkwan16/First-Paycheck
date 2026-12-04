"""The plain calculator result, written by code (spec 008 rule 17, spec 012 rule 16,
spec 014 rule 19).

Shown when two drafts fail verification or the model cannot be reached. It
uses only the decision's numbers, so it verifies, and it cites the result's
own citation keys that the seed holds.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from decimal import Decimal
from typing import Any

from calc.health_plans import HealthPlansInput, HealthPlansResult
from calc.k401 import K401MatchInput, K401MatchResult, RateChange, rate_costs
from calc.pay_stub import StubRate, StubWithholding, stub_rate, stub_withholding
from calc.types import STORED
from calc.w4 import AtWithholding, Standing, W4Input, W4Result, at_withholding, standing
from llm.schemas import ExplanationDraft, NumberClaim
from verify.format import dollars, net_cost, percent

__all__ = ["FALLBACK_VERSION", "at_stub_standing", "fallback_draft"]

# Stored as a fallback row's prompt_version: the text comes from this module,
# not a prompt, so a change to it is a new version here. v2 (issue 132): the
# 401(k) text speaks of the rate chosen, states the pay stub's rate, and says
# "already" only when the stub shows the rate chosen. v3 (issue 154): a
# negative health plan cost reads as an amount ahead (spec 012 rule 17). v4
# (issue 181): the W-4 text says what the entries would withhold, states what
# the pay stub withholds now and the refund or balance due at it (spec 008
# rule 7b). v5 (issue 223): the 401(k) text says what the rate chosen takes from
# each paycheck against the stub's rate and for the part above the full match
# (spec 008 rule 7c). v6 (issue 284): the W-4 text says "about even" where a
# standing is about_even (spec 014 rule 10b) and names no refund or balance due
# for that case.
FALLBACK_VERSION = "fallback/v6"

K401_CONCEPT = "Your employer's 401(k) match and what it costs you to earn all of it."
HEALTH_CONCEPT = "Comparing health plans by what each costs you in a year, not just by the premium."
W4_CONCEPT = (
    "How your Form W-4 entries set the federal income tax taken from each paycheck, and"
    " whether that covers the year's tax."
)


# What the newest pay stub shows against the rate chosen (spec 008 rule 7a),
# and how the full match is put when nothing is missed: as earned only when the
# stub shows the rate chosen. No stub, no stub sentence.
STUB_SENTENCES: dict[StubRate, str | None] = {
    StubRate.NONE: None,
    StubRate.CHOSEN: (
        "Your latest pay stub shows {stub} going to your 401(k), so the rate you chose is in"
        " effect now."
    ),
    StubRate.OTHER: (
        "Your latest pay stub shows {stub} going to your 401(k), so the rate you chose takes"
        " effect once you change your election with your employer."
    ),
}
FULL_MATCH_SENTENCES: dict[StubRate, str] = {
    StubRate.NONE: "That rate earns the full match of {full} a year.",
    StubRate.CHOSEN: "You already earn the full match of {full} a year.",
    StubRate.OTHER: "That rate earns the full match of {full} a year.",
}


def _stub_sentence(case: StubRate, pay_stub_pct: Decimal | None) -> list[str]:
    template = STUB_SENTENCES[case]
    if template is None or pay_stub_pct is None:
        return []
    return [template.format(stub=percent(pay_stub_pct))]


def _against_stub(change: RateChange | None) -> tuple[list[str], list[NumberClaim]]:
    """What the chosen rate takes from each paycheck against the stub's (spec 008
    rule 7c), once the election is changed; nothing when there is no such move."""
    if change is None:
        return [], []
    before = dollars(abs(change.per_paycheck_cents))
    after = dollars(abs(change.per_paycheck_after_tax_cents))
    if change.per_paycheck_cents > 0:
        sentence = (
            f"Once it does, each paycheck has {before} more taken before tax, or about {after}"
            " less take-home pay after federal income tax."
        )
        label = "More taken per paycheck than at your pay stub's rate"
    else:
        sentence = (
            f"Once it does, each paycheck has {before} less taken before tax, or about {after}"
            " more take-home pay after federal income tax."
        )
        label = "Less taken per paycheck than at your pay stub's rate"
    return [sentence], [NumberClaim(value=before, label=label)]


def _k401(
    data: K401MatchInput, result: K401MatchResult, pay_stub_pct: Decimal | None
) -> tuple[str, list[NumberClaim]]:
    rate = percent(data.contribution_pct)
    full = percent(result.full_match_pct)
    yours = dollars(result.employee_annual_cents_current)
    case = stub_rate(data.contribution_pct, pay_stub_pct)
    costs = rate_costs(data, pay_stub_pct)
    stub_cost, stub_claims = _against_stub(costs.against_stub)
    sentences: list[str] = []
    claims = [NumberClaim(value=yours, label="Your yearly contribution at the rate you chose")]
    if not data.match_tiers:
        sentences.append(
            f"Your plan has no employer match. At the {rate} you chose, you put in {yours} a year."
        )
        sentences += _stub_sentence(case, pay_stub_pct)
        sentences += stub_cost
        claims += stub_claims
    else:
        match_now = dollars(result.employer_match_cents_current)
        match_full = dollars(result.employer_match_cents_full)
        sentences.append(
            f"At the {rate} you chose, you put in {yours} a year and your employer adds"
            f" {match_now}."
        )
        sentences += _stub_sentence(case, pay_stub_pct)
        sentences += stub_cost
        claims += stub_claims
        claims.append(NumberClaim(value=match_full, label="Full employer match per year"))
        if result.missed_cents > 0:
            missed = dollars(result.missed_cents)
            sentences.append(
                f"Contributing {full} of pay earns the full match of {match_full} a year,"
                f" so the rate you chose leaves {missed} a year of match behind."
            )
            claims.append(NumberClaim(value=missed, label="Match you miss per year"))
        else:
            sentences.append(FULL_MATCH_SENTENCES[case].format(full=match_full))
        if result.per_paycheck_cost_delta_cents > 0:
            before = dollars(result.per_paycheck_cost_delta_cents)
            after = dollars(result.per_paycheck_after_tax_cost_cents)
            sentences.append(
                f"Moving to {full} takes {before} more from each paycheck before tax, or about"
                f" {after} after federal income tax at your {percent(result.marginal_rate_used)}"
                " marginal rate."
            )
            claims += [
                NumberClaim(
                    value=before, label="Extra per paycheck before tax to reach the full match"
                ),
                NumberClaim(
                    value=after,
                    label="Extra per paycheck after federal income tax to reach the full match",
                ),
            ]
        above = costs.above_full_match
        if above is not None:
            before = dollars(above.per_paycheck_cents)
            after = dollars(above.per_paycheck_after_tax_cents)
            sentences.append(
                f"The part of your rate above {full} earns no match and takes {before} from each"
                f" paycheck before tax, or about {after} after federal income tax."
            )
            claims.append(
                NumberClaim(value=before, label="Per paycheck for the part above the full match")
            )
    sentences.append(
        f"Your {data.tax_year} limit on 401(k) contributions is"
        f" {dollars(result.deferral_limit_cents)}."
    )
    if result.capped:
        sentences.append(
            "Your rate asks for more than that limit, so your contributions stop once you reach"
            " it, and a plan that matches each paycheck may stop matching then too."
        )
    if result.compensation_capped:
        sentences.append(
            "Your salary is above the yearly compensation limit, so the match is figured on pay"
            " up to that limit."
        )
    return " ".join(sentences), claims


def _health(data: HealthPlansInput, result: HealthPlansResult) -> tuple[str, list[NumberClaim]]:
    names = [plan.name for plan in result.plans]
    usage = {
        "low": data.usage_low_cents,
        "medium": data.usage_medium_cents,
        "high": data.usage_high_cents,
    }[data.expected_usage]

    def cost_at_usage(index: int) -> int:
        plan = result.plans[index]
        return {
            "low": plan.low_cost_cents,
            "medium": plan.medium_cost_cents,
            "high": plan.high_cost_cents,
        }[data.expected_usage]

    # A negative net cost reads as coming out ahead (spec 012 rule 17).
    best = result.recommended_index
    best_cost = net_cost(cost_at_usage(best))
    opening = (
        f"At {data.expected_usage} medical use, about {dollars(usage)} of care a year,"
        f" {names[best]} costs you the least"
    )
    if cost_at_usage(best) < 0:
        opening += (
            f" and leaves you {best_cost} a year: the employer's HSA money and the tax an HSA"
            " contribution saves are more than its premiums and your share of the care."
        )
    else:
        opening += (
            f": {best_cost} a year after premiums, your share of the care, the employer's HSA"
            " money and the tax an HSA contribution saves."
        )
    sentences = [opening]
    claims = [NumberClaim(value=best_cost, label=f"{names[best]} yearly cost")]
    selected = result.selected_index
    if selected is not None and selected != best:
        picked = net_cost(cost_at_usage(selected))
        verb = "leaves you" if cost_at_usage(selected) < 0 else "costs"
        sentences.append(f"You picked {names[selected]}, which {verb} {picked} a year at that use.")
        claims.append(NumberClaim(value=picked, label=f"{names[selected]} yearly cost"))
    for pair in result.pairs:
        if pair.break_even_spends_cents:
            spends = " and ".join(dollars(spend) for spend in pair.break_even_spends_cents)
            sentences.append(
                f"Between {names[pair.plan_a_index]} and {names[pair.plan_b_index]}, the cheaper"
                f" plan changes at {spends} of care a year."
            )
    for plan in result.plans:
        if plan.hsa_eligible and plan.employee_hsa_cents > 0:
            saved = dollars(plan.hsa_tax_savings_cents)
            sentences.append(
                f"With {plan.name}, your HSA contribution of {dollars(plan.employee_hsa_cents)}"
                f" saves {saved} of federal income tax at your"
                f" {percent(result.marginal_rate_used)} rate."
            )
            claims.append(NumberClaim(value=saved, label=f"{plan.name} HSA tax saved"))
    if any(plan.kind == "hdhp" for plan in result.plans):
        sentences.append(
            f"The {data.tax_year} limit on HSA contributions for self-only coverage is"
            f" {dollars(result.hsa_limit_cents)}."
        )
    return " ".join(sentences), claims


def at_stub_standing(data: W4Input, result: W4Result, at: AtWithholding) -> Standing | None:
    """Spec 014 rule 10b's standing of the outcome at the stub's withholding, by the
    calculator's own rule over rule 10a's figures, for a result that carries standings;
    None for one stored before the rule, whose words follow the sign as the W-4 card's
    "If you change nothing" does (spec 014 rule 21)."""
    if result.projected_standing is None:
        return None
    return standing(at.refund_cents, data.pay_periods_per_year)


def _projection_words(cents: int, outcome: Standing | None) -> str:
    """A projected refund (positive) or balance due (negative) in words; about even
    (spec 014 rule 10b) names no cents."""
    if outcome == "about_even":
        return "about even at tax time"
    if cents > 0:
        return f"a refund of about {dollars(cents)}"
    if cents < 0:
        return f"a balance due of about {dollars(-cents)}"
    return "no refund and nothing to pay"


def _w4_stub_sentences(
    data: W4Input, result: W4Result, pay_stub_withholding_cents: int | None
) -> tuple[list[str], list[NumberClaim]]:
    """What the newest stub withholds against the entries (spec 008 rule 7b): the
    same, so they are in effect; another amount, with the year at it; or nothing."""
    case = stub_withholding(result.withholding_per_paycheck_cents, pay_stub_withholding_cents)
    if case is StubWithholding.NONE or pay_stub_withholding_cents is None:
        return [], []
    stub = dollars(pay_stub_withholding_cents)
    claims = [NumberClaim(value=stub, label="Your latest pay stub withholds per paycheck")]
    if case is StubWithholding.ENTRIES:
        return [
            f"Your latest pay stub withholds {stub} a paycheck, the same as these entries, so they"
            " are in effect now."
        ], claims
    at = at_withholding(data, result, pay_stub_withholding_cents)
    amount = dollars(abs(at.refund_cents))
    if at_stub_standing(data, result, at) == "about_even":
        outcome = "come out about even at tax time"
    elif at.refund_cents > 0:
        outcome = f"get a refund of about {amount}"
        claims.append(NumberClaim(value=amount, label="Refund at your pay stub's withholding"))
    elif at.refund_cents < 0:
        outcome = f"owe about {amount}"
        claims.append(NumberClaim(value=amount, label="Balance due at your pay stub's withholding"))
    else:
        outcome = "owe nothing and get nothing back"
    return [
        f"Your latest pay stub withholds {stub} a paycheck now.",
        f"If every paycheck this year withholds that, {dollars(at.annual_withholding_cents)} in"
        f" all, you would {outcome}.",
        "These entries change that once you give your employer your updated Form W-4.",
    ], claims


def _w4(
    data: W4Input, result: W4Result, pay_stub_withholding_cents: int | None
) -> tuple[str, list[NumberClaim]]:
    per_paycheck = dollars(result.withholding_per_paycheck_cents)
    yearly = dollars(result.annual_withholding_cents)
    tax = dollars(result.projected_tax_after_credits_cents)
    sentences = [
        f"These Form W-4 entries would withhold {per_paycheck} of federal income tax from each"
        f" paycheck, {yearly} over the year.",
    ]
    claims = [
        NumberClaim(value=per_paycheck, label="These entries would withhold per paycheck"),
        NumberClaim(value=tax, label="Projected federal income tax after credits"),
    ]
    tax_sentence = f"Your projected federal income tax for {data.tax_year} is {tax}"
    if data.dependents_credit_cents:
        tax_sentence += f" after {dollars(data.dependents_credit_cents)} of credits"
    if data.other_jobs_wages_cents:
        tax_sentence += (
            f", counting {dollars(data.other_jobs_wages_cents)} of wages from your other job and"
            f" the {dollars(data.other_jobs_withholding_cents)} it withholds"
        )
    refund = result.projected_refund_cents
    if result.projected_standing == "about_even":
        sentences.append(
            f"{tax_sentence}, so with these entries you would come out about even at tax time."
        )
    elif refund > 0:
        sentences.append(
            f"{tax_sentence}, so with these entries you would get a refund of about"
            f" {dollars(refund)}."
        )
    elif refund < 0:
        sentences.append(
            f"{tax_sentence}, so with these entries you would owe about {dollars(-refund)}."
        )
    else:
        sentences.append(f"{tax_sentence}, which matches what these entries would withhold.")
    stub_sentences, stub_claims = _w4_stub_sentences(data, result, pay_stub_withholding_cents)
    sentences += stub_sentences
    claims += stub_claims
    pretax = []
    if result.k401_annual_cents:
        pretax.append(f"{dollars(result.k401_annual_cents)} of 401(k) contributions")
    if result.health_premium_annual_cents:
        pretax.append(f"{dollars(result.health_premium_annual_cents)} of health premiums")
    if pretax:
        sentences.append(
            f"Your {' and '.join(pretax)} a year come out before tax, which lowers what is"
            " withheld."
        )
    if data.multiple_jobs:
        sentences.append(
            "Step 2 is checked, so the withholding uses half the standard deduction and half of"
            " each tax bracket."
        )
    after = _projection_words(result.suggested_refund_cents, result.suggested_standing)
    extra = dollars(result.suggested_extra_withholding_cents)
    if result.suggestion == "increase_extra_withholding":
        sentences.append(
            f"Entering {extra} a paycheck in Step 4(c) changes the projection to {after}."
        )
        claims.append(NumberClaim(value=extra, label="Suggested Step 4(c)"))
    elif result.suggestion == "decrease_extra_withholding":
        sentences.append(
            f"Lowering Step 4(c) to {extra} a paycheck changes the projection to {after}."
        )
        claims.append(NumberClaim(value=extra, label="Suggested Step 4(c)"))
    elif result.suggestion == "increase_deductions":
        deductions = dollars(result.suggested_deductions_cents)
        lead = (
            f"Lowering Step 4(c) to {extra} a paycheck and entering"
            if result.suggested_extra_withholding_cents != data.extra_withholding_cents
            else "Entering"
        )
        sentences.append(
            f"{lead} {deductions} in Step 4(b) lowers what is withheld and changes the"
            f" projection to {after}; keep your expected deductions as they are when you save it."
        )
        claims.append(NumberClaim(value=deductions, label="Suggested Step 4(b)"))
    if result.k401_capped:
        sentences.append(
            "Your 401(k) rate asks for more than the yearly limit, so only the limit is counted."
        )
    return " ".join(sentences), claims


def fallback_draft(
    calculator: str,
    inputs: Mapping[str, Any],
    result: Mapping[str, Any],
    allowed_citation_keys: Collection[str],
    *,
    pay_stub_pct: Decimal | None = None,
    pay_stub_withholding_cents: int | None = None,
) -> ExplanationDraft:
    """The code-written explanation; ``pay_stub_pct`` (spec 008 rule 7a) is the
    newest stub's 401(k) rate, None without a stub, read for ``k401_match`` only;
    ``pay_stub_withholding_cents`` (rule 7b) is what that stub withholds each
    paycheck on the decision's pay schedule, None otherwise, read for ``w4`` only."""
    if calculator == "w4":
        entries = W4Input.model_validate(inputs, context=STORED)
        projected = W4Result.model_validate(result)
        text, claims = _w4(entries, projected, pay_stub_withholding_cents)
        return ExplanationDraft(
            concept=W4_CONCEPT,
            text=text,
            numbers=claims,
            what_ifs=[],
            citation_keys=[key for key in projected.citation_keys if key in allowed_citation_keys],
        )
    if calculator == "health_plans":
        plans = HealthPlansInput.model_validate(inputs, context=STORED)
        compared = HealthPlansResult.model_validate(result)
        text, claims = _health(plans, compared)
        return ExplanationDraft(
            concept=HEALTH_CONCEPT,
            text=text,
            numbers=claims,
            what_ifs=[],
            citation_keys=[key for key in compared.citation_keys if key in allowed_citation_keys],
        )
    if calculator != "k401_match":
        raise ValueError(f"no fallback text for calculator {calculator!r} yet")
    data = K401MatchInput.model_validate(inputs, context=STORED)
    computed = K401MatchResult.model_validate(result)
    text, claims = _k401(data, computed, pay_stub_pct)
    return ExplanationDraft(
        concept=K401_CONCEPT,
        text=text,
        numbers=claims,
        what_ifs=[],
        citation_keys=[key for key in computed.citation_keys if key in allowed_citation_keys],
    )
