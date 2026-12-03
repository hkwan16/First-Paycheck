"""Recognize a money figure claimed as a W-4 refund or amount due (spec 008 rule 14b).

The stored result's small refund may coincide with a legitimate withholding or
another amount. Only a claim that attaches that figure to an outcome is refused.
"""

from __future__ import annotations

import re
from decimal import Decimal

from calc.money import round_half_up
from verify.numbers import extract_numbers

__all__ = ["about_even_labeled_claim", "about_even_outcome_claims"]

_MONEY = r"-?\$\d[\d,]*(?:\.\d+)?"
_OUTCOME_FIRST = re.compile(
    rf"\b(?:refund|balance due)\s+(?:(?:of|is|would be)\s+)?"
    rf"(?:about\s+)?(?P<amount>{_MONEY})"
    rf"|\b(?:owe|owed|owing|get back|receive back)\s+(?:about\s+)?"
    rf"(?P<owed>{_MONEY})",
    re.IGNORECASE,
)
_MONEY_FIRST = re.compile(
    rf"(?P<amount>{_MONEY})\s+(?:(?:as|in)\s+a\s+)?"
    r"(?:tax\s+)?(?:refund|balance due|due|back)\b",
    re.IGNORECASE,
)
_OUTCOME_LABEL = re.compile(r"\b(?:refund|balance due|amount due|owed)\b", re.IGNORECASE)


def about_even_outcome_claims(text: str, amounts: frozenset[Decimal]) -> tuple[str, ...]:
    """Money tokens presented as a refund or due amount inside the rounding band."""
    if not amounts:
        return ()
    rounded_amounts = frozenset(Decimal(round_half_up(amount)) for amount in amounts)
    claims: list[str] = []
    for pattern in (_OUTCOME_FIRST, _MONEY_FIRST):
        for match in pattern.finditer(text):
            raw = match.group("amount") or match.group("owed")
            tokens = extract_numbers(raw)
            if tokens and (
                abs(tokens[0].value) in amounts
                or (not tokens[0].has_cents and abs(tokens[0].value) in rounded_amounts)
            ):
                claims.append(raw)
    return tuple(claims)


def about_even_labeled_claim(
    value: str, label: str, amounts: frozenset[Decimal]
) -> tuple[str, ...]:
    """A structured number claim names its purpose in the label, not the value."""
    if not amounts or not _OUTCOME_LABEL.search(label):
        return ()
    return tuple(
        token.raw
        for token in extract_numbers(value)
        if token.kind == "money" and abs(token.value) in amounts
    )
