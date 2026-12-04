"""Money arithmetic: exact ``Decimal`` intermediates, one half-up rounding at the end.

Amounts are integer cents. Rates are ``Decimal`` percent points (``4.5`` is
4.5%). Intermediate values stay exact ``Decimal`` (division runs at 50
significant digits, far beyond any cent), and each output is rounded once with
``round_half_up``. Floats never appear: ``tests/unit/calc/test_money.py``
fails on any float in ``calc/``.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Context, Decimal

__all__ = ["CONTEXT", "pct_of", "per_period", "rate_pct", "round_half_up", "whole_dollars_cents"]

# Every calculator divides in this context: 50 significant digits leaves no
# room for a quotient to land on the wrong side of a half cent.
CONTEXT = Context(prec=50, rounding=ROUND_HALF_UP)
_ONE = Decimal(1)
_HUNDRED = Decimal(100)
_HUNDREDTH = Decimal("0.01")


def round_half_up(value: Decimal) -> int:
    """Whole cents, ties away from zero (0.5 -> 1, -0.5 -> -1)."""
    if not isinstance(value, Decimal):
        raise TypeError(f"round_half_up takes a Decimal, not {type(value).__name__}")
    return int(value.quantize(_ONE, rounding=ROUND_HALF_UP))


def whole_dollars_cents(cents: int) -> int:
    """``cents`` rounded half up to a whole dollar, still in cents: ``6_499_992 ->
    6_500_000`` (spec 005 rule 24c, the salary a stub comes to)."""
    return round_half_up(Decimal(cents) / _HUNDRED) * 100


def pct_of(amount: int | Decimal, pct: Decimal) -> Decimal:
    """``pct`` percent of ``amount``, exactly (a product of finite decimals)."""
    return CONTEXT.divide(CONTEXT.multiply(Decimal(amount), pct), Decimal(100))


def rate_pct(part_cents: int, whole_cents: int) -> Decimal:
    """``part`` as a percentage of ``whole``, exact, then two places half up
    (``5417 / 270833 -> 2.00``): spec 015's ``actual_pct``, spec 005 rule 24b."""
    if whole_cents <= 0:
        raise ValueError(f"the whole must be positive, not {whole_cents}")
    share = CONTEXT.divide(CONTEXT.multiply(Decimal(part_cents), _HUNDRED), Decimal(whole_cents))
    return share.quantize(_HUNDREDTH, rounding=ROUND_HALF_UP)


def per_period(amount: int | Decimal, periods: int) -> Decimal:
    """``amount`` spread over ``periods`` pay periods, unrounded."""
    if periods <= 0:
        raise ValueError(f"periods must be positive, not {periods}")
    return CONTEXT.divide(Decimal(amount), Decimal(periods))
