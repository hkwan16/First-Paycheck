"""How numbers are written in explanations: the forms the verifier reads back."""

from __future__ import annotations

from decimal import Decimal

from calc.w4 import Standing

__all__ = ["ABOUT_EVEN", "dollars", "net_cost", "percent", "refund"]

# A refund inside payroll's rounding band (spec 014 rule 10b), as the W-4 card's
# headline says it, in a row: naming the cents would claim a precision the
# projection does not have.
ABOUT_EVEN = "About even"


def dollars(cents: int) -> str:
    """``180000`` -> ``$1,800.00``; negative amounts lead with the sign."""
    sign = "-" if cents < 0 else ""
    whole, part = divmod(abs(cents), 100)
    return f"{sign}${whole:,}.{part:02d}"


def net_cost(cents: int) -> str:
    """A yearly net cost (spec 012 rule 17): ``202500`` -> ``$2,025.00``, and a
    negative one as the amount ahead, ``-40300`` -> ``$403.00 ahead``. The sign
    is the calculator's; this only picks the words."""
    return f"{dollars(abs(cents))} ahead" if cents < 0 else dollars(cents)


def refund(cents: int, standing: Standing | None = None) -> str:
    """A refund at tax time in words (spec 014 rule 21): ``8`` -> ``$0.08 refund``, a
    negative one as an amount due, ``-344992`` -> ``$3,449.92 due``, and zero as
    ``Nothing due, no refund``. With the result's standing (spec 014 rule 10b, issue
    284) ``about_even`` is ``About even`` with no figure; ``refund`` and ``due`` agree
    with the sign and keep theirs, and a result stored before the rule has none. The
    sign and the standing are the calculator's; this only picks the words."""
    if standing == "about_even":
        return ABOUT_EVEN
    if cents > 0:
        return f"{dollars(cents)} refund"
    if cents < 0:
        return f"{dollars(-cents)} due"
    return "Nothing due, no refund"


def percent(value: Decimal) -> str:
    """``Decimal("4.50")`` -> ``4.5%``; trailing zeros dropped."""
    text = format(value.normalize(), "f")
    return f"{text}%"
