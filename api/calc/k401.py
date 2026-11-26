"""The 401(k) match calculator (spec 006).

``k401_match(K401MatchInput) -> K401MatchResult`` is pure: no I/O beyond the
committed tax-year constants, no clock, no randomness. Notation follows the
spec: ``S`` salary, ``c`` contribution percentage, ``F`` full-match
percentage, ``P`` pay periods, ``L`` deferral limit. Every intermediate value
is an exact ``Decimal``; each output is rounded once, half up, to whole cents.
Rule 8a sets beside rule 8's cost of reaching the full match what the chosen
rate takes from each paycheck against the rate the newest pay stub shows.
"""

from __future__ import annotations

from collections.abc import Sequence
from decimal import Decimal, localcontext
from itertools import pairwise
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from calc.brackets import marginal_rate
from calc.data import FilingStatus, K401Limits, UnknownTaxYear, tax_year
from calc.money import CONTEXT, pct_of, per_period, round_half_up
from calc.types import (
    Cents,
    PayPeriods,
    Percent,
    PositivePercent,
    ResultPercent,
    Salary,
    SignedCents,
)

__all__ = [
    "BASE_CITATION_KEYS",
    "CATCH_UP_KEY",
    "COMPENSATION_LIMIT_KEY",
    "MAX_TIERS",
    "K401MatchInput",
    "K401MatchResult",
    "MatchTier",
    "PayPeriods",
    "RateChange",
    "RateCosts",
    "cumulative_bounds",
    "deferral_limit_cents",
    "k401_match",
    "rate_change",
    "rate_costs",
    "tiers_ascending",
    "tiers_from_bands",
]

MAX_TIERS = 5

# Spec 006 rule 11, in this order.
BASE_CITATION_KEYS = (
    "k401.employer_match",
    "k401.pretax_deferral",
    "k401.deferral_limit",
    "k401.federal_brackets",
)
CATCH_UP_KEY = "k401.catch_up"
COMPENSATION_LIMIT_KEY = "k401.compensation_limit"

_ZERO = Decimal(0)
_HUNDRED = Decimal(100)


class MatchTier(BaseModel):
    """The employer puts in ``employer_pct`` of each dollar the employee
    contributes, up to ``employee_pct_upto`` percent of pay (spec 006)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    employee_pct_upto: PositivePercent
    employer_pct: PositivePercent


def tiers_ascending(tiers: Sequence[MatchTier]) -> None:
    """Tiers are cumulative: each bound must be above the one before it."""
    uptos = [tier.employee_pct_upto for tier in tiers]
    if any(later <= earlier for earlier, later in pairwise(uptos)):
        raise ValueError(
            "Each tier of the match must go up to a higher share of your pay than the one before it"
        )


def cumulative_bounds(bands: Sequence[Decimal]) -> list[Decimal]:
    """Each tier's upper bound: its band plus every band before it (spec 013 rule 8).
    Exact ``Decimal`` sums; a band must be positive."""
    bounds: list[Decimal] = []
    upto = _ZERO
    for band in bands:
        if band <= 0:
            raise ValueError(f"a match band must be positive, not {band}")
        upto += band
        bounds.append(upto)
    return bounds


def tiers_from_bands(bands: Sequence[tuple[Decimal, Decimal]]) -> list[MatchTier]:
    """``(band, share)`` pairs as a summary prints them ("100% of the first 3%,
    50% of the next 2%") become cumulative tiers (3@100, 5@50). Raises
    ``ValueError`` when the result is not a valid formula."""
    bounds = cumulative_bounds([band for band, _ in bands])
    return [
        MatchTier(employee_pct_upto=upto, employer_pct=share)
        for upto, (_, share) in zip(bounds, bands, strict=True)
    ]


class K401MatchInput(BaseModel):
    """The calculator's inputs, exactly as spec 006 lists them."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    salary_cents: Salary = Field(description="Annual base salary in cents")
    pay_periods_per_year: PayPeriods
    match_tiers: list[MatchTier] = Field(
        max_length=MAX_TIERS,
        description="The employer formula; cumulative bounds in percent of salary, ascending",
    )
    contribution_pct: Percent = Field(description="Pre-tax deferral rate in percent of salary")
    tax_year: int = Field(strict=True, description="The pay stub's tax year")
    filing_status: FilingStatus
    age: int = Field(
        strict=True, ge=0, le=130, description="Age reached by December 31 of tax_year"
    )
    pay_stub_contribution_pct: Percent | None = Field(
        default=None,
        description="The rate the newest confirmed pay stub shows going in now, for rule 8a's"
        " comparison only; null means no stub rate is known",
    )

    @field_validator("tax_year")
    @classmethod
    def _known_year(cls, value: int) -> int:
        try:
            tax_year(value)
        except UnknownTaxYear as exc:
            raise ValueError(f"We do not have the federal tax figures for {value} yet") from exc
        return value

    @model_validator(mode="after")
    def _tiers_ascending(self) -> Self:
        tiers_ascending(self.match_tiers)
        return self


class K401MatchResult(BaseModel):
    # The rule 8a fields default to null so a result stored before them still
    # validates (like spec 014 rule 17a); every response sends them all the same.
    model_config = ConfigDict(frozen=True, json_schema_serialization_defaults_required=True)

    full_match_pct: ResultPercent = Field(
        description="Lowest contribution percentage that earns the whole match"
    )
    employer_match_cents_current: Cents
    employer_match_cents_full: Cents
    missed_cents: Cents
    employee_annual_cents_current: Cents
    employee_annual_cents_full: Cents
    per_paycheck_cost_delta_cents: Cents
    per_paycheck_after_tax_cost_cents: Cents
    marginal_rate_used: ResultPercent = Field(
        description="Federal bracket rate, in percent points, at the current contribution"
    )
    deferral_limit_cents: Cents
    capped: bool
    compensation_capped: bool
    citation_keys: list[str]
    per_paycheck_change_from_stub_cents: SignedCents | None = Field(
        default=None,
        description="Rule 8a: what the chosen rate takes from each paycheck before tax against"
        " the rate the pay stub shows, signed (negative: take-home pay goes up); null"
        " without a stub rate",
    )
    per_paycheck_after_tax_change_from_stub_cents: SignedCents | None = Field(
        default=None,
        description="Rule 8a: the same after federal income tax at the marginal rate; null"
        " without a stub rate",
    )


def deferral_limit_cents(limits: K401Limits, age: int) -> int:
    """402(g) limit plus the catch-up for ``age`` (spec 006 rule 1)."""
    if 60 <= age <= 63:
        catch_up = limits.catch_up_60_63_cents
    elif age >= 50:
        catch_up = limits.catch_up_50_cents
    else:
        catch_up = 0
    return limits.elective_deferral_limit_cents + catch_up


def _match(tiers: Sequence[MatchTier], match_base: Decimal, deferral: Decimal) -> Decimal:
    """``M(E)`` of rule 5: each tier matches its share of the deferral."""
    total = _ZERO
    lower = _ZERO
    for tier in tiers:
        upper = pct_of(match_base, tier.employee_pct_upto)
        portion = max(_ZERO, min(deferral, upper) - lower)
        total += portion * tier.employer_pct / _HUNDRED
        lower = upper
    return total


class RateChange(BaseModel):
    """What moving from another rate to the chosen one takes from each paycheck
    (spec 006 rule 15). Signed: positive when the chosen rate takes more, negative
    when it takes less (take-home pay goes up)."""

    model_config = ConfigDict(frozen=True)

    per_paycheck_cents: int
    per_paycheck_after_tax_cents: int


def _deferral(salary: Decimal, pct: Decimal, limit: int) -> Decimal:
    """``E(p)`` of rule 3: the yearly deferral at ``pct``, at most the limit."""
    return min(pct_of(salary, pct), Decimal(limit))


def _chosen_rate(data: K401MatchInput, current: Decimal) -> Decimal:
    """Rule 9: the marginal rate at the chosen contribution ``current``."""
    year = tax_year(data.tax_year)
    taxable = (
        Decimal(data.salary_cents) - current - year.standard_deduction.cents[data.filing_status]
    )
    return marginal_rate(year, data.filing_status, taxable)


def rate_change(data: K401MatchInput, from_pct: Decimal) -> RateChange:
    """Rule 15: ``E(c) - E(from_pct)`` per paycheck, before tax and after federal
    income tax at the rule 9 rate of the chosen contribution."""
    year = tax_year(data.tax_year)
    with localcontext(CONTEXT):
        salary = Decimal(data.salary_cents)
        limit = deferral_limit_cents(year.k401, data.age)
        current = _deferral(salary, data.contribution_pct, limit)
        difference = current - _deferral(salary, from_pct, limit)
        rate = _chosen_rate(data, current)
        periods = data.pay_periods_per_year
        return RateChange(
            per_paycheck_cents=round_half_up(per_period(difference, periods)),
            per_paycheck_after_tax_cents=round_half_up(
                per_period(difference * (1 - rate / _HUNDRED), periods)
            ),
        )


class RateCosts(BaseModel):
    """The costs an explanation states beside the decision's own result (spec 008
    rule 7c): the chosen rate against the stub's, and the part of it above the
    full-match rate. None where the move does not apply or changes nothing per
    paycheck, so no cost given is zero."""

    model_config = ConfigDict(frozen=True)

    against_stub: RateChange | None
    above_full_match: RateChange | None


def _nonzero(change: RateChange) -> RateChange | None:
    # Two rates that both reach the limit put in the same over the year.
    return change if change.per_paycheck_cents else None


def rate_costs(data: K401MatchInput, pay_stub_pct: Decimal | None) -> RateCosts:
    """``rate_change`` against ``pay_stub_pct`` (None without a stub; the same rate,
    compared by value, has no move) and against the full-match rate when the
    chosen rate is above it."""
    against_stub = None
    if pay_stub_pct is not None and pay_stub_pct != data.contribution_pct:
        against_stub = _nonzero(rate_change(data, pay_stub_pct))
    full_pct = max((tier.employee_pct_upto for tier in data.match_tiers), default=None)
    above = None
    if full_pct is not None and data.contribution_pct > full_pct:
        above = _nonzero(rate_change(data, full_pct))
    return RateCosts(against_stub=against_stub, above_full_match=above)


def k401_match(data: K401MatchInput) -> K401MatchResult:
    year = tax_year(data.tax_year)
    with localcontext(CONTEXT):
        salary = Decimal(data.salary_cents)
        limit = deferral_limit_cents(year.k401, data.age)
        full_pct = max((tier.employee_pct_upto for tier in data.match_tiers), default=_ZERO)

        requested = pct_of(salary, data.contribution_pct)
        capped = requested > limit
        current = _deferral(salary, data.contribution_pct, limit)
        full = _deferral(salary, full_pct, limit)

        compensation_limit = year.k401.compensation_limit_cents
        compensation_capped = data.salary_cents > compensation_limit
        match_base = min(salary, Decimal(compensation_limit))
        match_current = round_half_up(_match(data.match_tiers, match_base, current))
        match_full = round_half_up(_match(data.match_tiers, match_base, full))

        delta = max(_ZERO, full - current)
        rate = _chosen_rate(data, current)
        periods = data.pay_periods_per_year
        after_tax = per_period(delta * (1 - rate / _HUNDRED), periods)

        keys = list(BASE_CITATION_KEYS)
        if data.age >= 50:
            keys.append(CATCH_UP_KEY)
        if compensation_capped:
            keys.append(COMPENSATION_LIMIT_KEY)

        # Rule 8a: against what the pay stub shows going in now.
        from_stub: int | None = None
        after_tax_from_stub: int | None = None
        if data.pay_stub_contribution_pct is not None:
            moved = rate_change(data, data.pay_stub_contribution_pct)
            from_stub = moved.per_paycheck_cents
            after_tax_from_stub = moved.per_paycheck_after_tax_cents

        return K401MatchResult(
            full_match_pct=full_pct,
            employer_match_cents_current=match_current,
            employer_match_cents_full=match_full,
            missed_cents=match_full - match_current,
            employee_annual_cents_current=round_half_up(current),
            employee_annual_cents_full=round_half_up(full),
            per_paycheck_cost_delta_cents=round_half_up(per_period(delta, periods)),
            per_paycheck_after_tax_cost_cents=round_half_up(after_tax),
            marginal_rate_used=rate,
            deferral_limit_cents=limit,
            capped=capped,
            compensation_capped=compensation_capped,
            citation_keys=keys,
            per_paycheck_change_from_stub_cents=from_stub,
            per_paycheck_after_tax_change_from_stub_cents=after_tax_from_stub,
        )
