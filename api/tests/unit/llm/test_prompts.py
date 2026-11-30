"""Prompt files: YAML front matter, a known schema and a body (spec 003 rule 20)."""

from __future__ import annotations

from pathlib import Path
from typing import get_args

import pytest
from pydantic import BaseModel

from db.enums import LlmPurpose
from llm import schemas
from llm.gateway import (
    CATEGORIZE_PROMPT,
    EXPLAIN_PROMPT,
    EXTRACT_PAY_STUB_PROMPT,
    JUDGE_RATE_CLAIM_PROMPT,
    JUDGE_WITHHOLDING_CLAIM_PROMPT,
)
from llm.prompts import PROMPTS_DIR, Prompt, PromptError, all_prompts, load_prompt, parse_prompt

VALID = """---
version: demo/v1
model: categorize
effort: low
max_tokens: 1000
schema: CategoryBatch
---
You label merchants.
"""


def test_every_prompt_file_loads() -> None:
    files = sorted(PROMPTS_DIR.glob("*/v*.md"))
    assert files, "no prompt files found"
    prompts = all_prompts()
    assert len(prompts) == len(files)
    for prompt in prompts:
        assert prompt.schema is getattr(schemas, prompt.schema.__name__)
        assert prompt.system.strip()


def test_version_matches_the_file_path() -> None:
    for path in PROMPTS_DIR.glob("*/v*.md"):
        prompt = parse_prompt(path.read_text(), source=path)
        assert prompt.version == f"{path.parent.name}/{path.stem}"


# The categories a released prompt came before: it is never edited, so it does
# not name them (spec 003 rule 9d: `cash` arrived with v4).
ADDED_AFTER: dict[str, set[str]] = {"v1": {"cash"}, "v2": {"cash"}, "v3": {"cash"}, "v4": set()}


@pytest.mark.parametrize("version", ["v1", "v2", "v3", "v4"])
def test_categorize_prompts(version: str) -> None:
    prompt = load_prompt("categorize", version)
    assert prompt.version == f"categorize/{version}"
    assert prompt.purpose is LlmPurpose.CATEGORIZE
    assert prompt.effort == "low"
    assert prompt.schema is schemas.CategoryBatch
    # The prompt names every category the schema accepted when it was released.
    for category in set(schemas.CATEGORIES) - ADDED_AFTER[version]:
        assert f"`{category}`" in prompt.system
    for category in ADDED_AFTER[version]:
        assert f"`{category}`" not in prompt.system


def test_the_gateways_categorize_prompt_names_every_category() -> None:
    system = load_prompt(*CATEGORIZE_PROMPT).system
    for category in schemas.CATEGORIES:
        assert f"`{category}`" in system


@pytest.mark.parametrize("version", ["v2", "v3", "v4"])
def test_categorize_explains_the_direction(version: str) -> None:
    """Spec 003 rule 9: the model is told what the direction means and that
    money in at a merchant is usually a refund unless it reads as pay."""
    system = load_prompt("categorize", version).system
    assert "`direction`" in system
    assert '`"in"`' in system
    assert '`"out"`' in system
    assert "usually a refund" in system
    assert "pay, payroll, deposit or transfer" in system


def test_categorize_v3_calls_a_nonprofit_membership_a_donation() -> None:
    """Spec 003 rule 9a (issue #146): v2 listed memberships under subscriptions,
    so the model labeled a public radio station's member dues a subscription.
    v3 defines such a membership as a donation, for every nonprofit, and names
    no merchant."""
    v2 = load_prompt("categorize", "v2").system
    v3 = load_prompt("categorize", "v3").system
    assert "news, memberships." in v2
    subscriptions = next(line for line in v3.splitlines() if line.startswith("- `subscriptions`"))
    assert "membership" not in subscriptions
    donations = next(line for line in v3.splitlines() if line.startswith("- `gifts_donations`"))
    assert "memberships or pledges to public radio and TV stations and other nonprofits" in (
        donations
    )
    assert "even when it recurs every month" in v3
    assert "kqed" not in v3.lower()


def definition(system: str, category: str) -> str:
    return next(line for line in system.splitlines() if line.startswith(f"- `{category}`"))


@pytest.mark.parametrize("version", ["v3", "v4"])
def test_categorize_definitions_agree_with_the_seed_rules(version: str) -> None:
    """Spec 003 rule 9b: a merchant the model labels gets the category a seed
    rule gives a merchant of the same kind (costco and sams club shopping, a
    credit card payment transfer, turbotax taxes)."""
    system = load_prompt("categorize", version).system
    assert "warehouse clubs" in definition(system, "shopping")
    assert "warehouse" not in definition(system, "groceries")
    assert "credit card payments" in definition(system, "transfer")
    assert "A credit card payment is `transfer`" in definition(system, "debt_payment")
    assert "tax preparation" in definition(system, "taxes")
    assert "tax refunds" in definition(system, "income")


def test_categorize_v4_calls_cash_withdrawn_cash() -> None:
    """Spec 003 rule 9d (issue #250): v3 listed ATM withdrawals under transfer,
    so cash taken out was left out of spending. v4 defines `cash` for them and
    keeps `transfer` for money moved between the person's own accounts; the
    rest of the prompt is v3's."""
    v3 = load_prompt("categorize", "v3").system
    v4 = load_prompt("categorize", "v4").system
    assert "ATM withdrawals" in definition(v3, "transfer")
    transfer = definition(v4, "transfer")
    assert "ATM" not in transfer
    assert "withdraw" not in transfer.lower()
    assert "moving money between the person's own accounts" in transfer
    cash = definition(v4, "cash")
    assert "ATM" in cash
    assert "teller" in cash
    assert "cash advance" in cash
    changed = {line for line in set(v3.splitlines()) ^ set(v4.splitlines()) if line.strip()}
    assert changed == {definition(v3, "transfer"), transfer, cash}


def test_the_gateway_uses_categorize_v4() -> None:
    assert CATEGORIZE_PROMPT == ("categorize", "v4")


@pytest.mark.parametrize(
    ("name", "schema", "nested"),
    [
        ("extract_pay_stub", schemas.PayStubExtraction, schemas.LineItem),
        ("extract_benefits", schemas.BenefitsExtraction, schemas.PlanExtraction),
    ],
)
def test_extraction_prompts_v1(name: str, schema: type[BaseModel], nested: type[BaseModel]) -> None:
    prompt = load_prompt(name, "v1")
    assert prompt.version == f"{name}/v1"
    assert prompt.purpose is LlmPurpose.EXTRACT
    assert prompt.effort == "low"
    assert prompt.schema is schema
    # The prompt explains every field the schema asks for, and the redaction marker.
    for field in [*schema.model_fields, *nested.model_fields]:
        assert f"`{field}`" in prompt.system, field
    assert "[REDACTED]" in prompt.system
    assert "YYYY-MM-DD" in prompt.system


def test_extract_benefits_v2() -> None:
    """Spec 013 rule 5: v2 adds the match and vesting to v1's plans."""
    prompt = load_prompt("extract_benefits", "v2")
    assert prompt.version == "extract_benefits/v2"
    assert prompt.purpose is LlmPurpose.EXTRACT
    assert prompt.effort == "low"
    assert prompt.schema is schemas.BenefitsSummaryExtraction
    for model in (
        schemas.BenefitsSummaryExtraction,
        schemas.PlanExtraction,
        schemas.MatchTierExtraction,
    ):
        for field in model.model_fields:
            assert f"`{field}`" in prompt.system, field
    assert "[REDACTED]" in prompt.system
    assert "YYYY-MM-DD" in prompt.system


@pytest.mark.parametrize("version", ["v1", "v2"])
def test_pay_stub_prompt_names_every_line_kind_and_field(version: str) -> None:
    prompt = load_prompt("extract_pay_stub", version)
    for kind in get_args(schemas.LineItemKind):
        assert f"`{kind}`" in prompt.system
    for frequency in get_args(schemas.PayFrequencyValue):
        assert f"`{frequency}`" in prompt.system


def test_extract_pay_stub_v2_reads_a_dash_as_zero() -> None:
    """Spec 005 rule 1a (issue 195): v1 told the model a dash was null, so the
    Acme stub's "401(k) -" could not be confirmed. v2 is v1 with that rule
    turned around: a printed dash or zero is 0, tied to its line; null is for a
    line the stub does not print. It is the version the gateway sends."""
    v1 = load_prompt("extract_pay_stub", "v1").system
    v2 = load_prompt("extract_pay_stub", "v2")
    rule = "a dash or a blank where an amount would be is null"
    assert rule in v1
    assert rule not in v2.system
    assert '"401(k) -"' in v2.system
    assert "0.00" in v2.system
    assert (v2.version, v2.schema, v2.effort) == (
        "extract_pay_stub/v2",
        schemas.PayStubExtraction,
        "low",
    )
    for field in [*schemas.PayStubExtraction.model_fields, *schemas.LineItem.model_fields]:
        assert f"`{field}`" in v2.system, field
    assert chr(0x2014) not in v2.system
    assert EXTRACT_PAY_STUB_PROMPT == ("extract_pay_stub", "v2")


@pytest.mark.parametrize("version", ["v1", "v2", "v3"])
def test_explain(version: str) -> None:
    prompt = load_prompt("explain", version)
    assert prompt.version == f"explain/{version}"
    assert prompt.purpose is LlmPurpose.EXPLAIN
    assert prompt.effort == "medium"
    assert prompt.schema is schemas.ExplanationDraft
    # The prompt explains every field it writes and every part of the context it reads.
    for field in schemas.ExplanationDraft.model_fields:
        assert f"`{field}`" in prompt.system, field
    for field in schemas.ExplainContext.model_fields:
        assert f"`context.{field}`" in prompt.system, field
    assert "`feedback`" in prompt.system
    # No em dash anywhere in what the model reads.
    assert chr(0x2014) not in prompt.system


def test_explain_v2_keeps_the_chosen_rate_apart_from_the_stub() -> None:
    """Spec 008 rule 8 (issue 132): v1 told the model to describe "their current
    contribution" with only the chosen rate in the facts; v2 names both facts and
    says the chosen rate "would" or "will" happen."""
    v1 = load_prompt("explain", "v1").system
    v2 = load_prompt("explain", "v2").system
    assert "at their current contribution" in v1
    assert "current contribution" not in v2
    for label in (
        "Contribution rate you chose",
        "401(k) contribution rate your latest pay stub shows",
    ):
        assert f"`{label}`" in v2, label
    # Plain guidance, not a description of a check: nothing rejects a draft
    # for its wording (spec 008 rule 8).
    assert '"would" or "will"' in v2
    assert "rejects" not in v2
    # The number habits behind most first-try failures: a tier's width and a
    # passage's percentages.
    assert '"the next 2%"' in v2
    assert '"100% vested"' in v2


def test_explain_v3_keeps_the_entries_withholding_apart_from_the_stub() -> None:
    """Spec 008 rules 7b and 8 (issue 181): v2 had no W-4 rules, so a draft called the
    entries' withholding what payroll withholds now. v3 is v2's text plus the W-4
    rules, names the facts they are about, and is the version the gateway sends."""
    v2 = load_prompt("explain", "v2").system
    v3 = load_prompt("explain", "v3").system
    # Every 401(k) and number rule of v2 is still there, word for word.
    kept = [line for line in v2.splitlines() if line.startswith("- ") and "notes" not in line]
    assert len(kept) > 15
    for line in kept:
        if line.startswith("- `text`"):
            assert line.removesuffix(".") in v3, line
        else:
            assert line in v3, line
    for label in (
        "Federal income tax these entries would withhold per paycheck",
        "Federal income tax your latest pay stub withholds per paycheck",
        "Projected refund with these entries",
        "Projected balance due at your pay stub's withholding",
    ):
        assert f"`{label}`" in v3, label
    assert "do not say what is withheld now" in v3
    assert "rejects" not in v3


def _section(system: str, heading: str) -> str:
    """A prompt's section: its heading and the list under it, to the blank line after."""
    lines: list[str] = []
    for line in system[system.index(heading) :].splitlines():
        if not line and any(item.startswith("- ") for item in lines):
            break
        lines.append(line)
    return "\n".join(lines)


RATE_SECTION = "The rate chosen and the rate in effect, for a 401(k) decision:"
WITHHOLDING_SECTION = (
    "The withholding the entries give and the withholding in effect, for a W-4 decision:"
)


def test_explain_v4_is_short_in_whole_dollars_and_quotes_no_passage() -> None:
    """Spec 008 rule 8 (issue 204): v3's drafts were long, wrote every amount with
    cents and quoted IRS passages. v4 keeps v3's rate and withholding rules word for
    word, asks for at most 150 words, whole dollars at $100 and over and no quoted
    passage, and is the version the gateway sends."""
    v3 = load_prompt("explain", "v3").system
    v4 = load_prompt("explain", "v4").system
    for heading in (RATE_SECTION, WITHHOLDING_SECTION):
        assert _section(v4, heading) == _section(v3, heading), heading
    # Every number rule but the money one is kept as it was.
    money = "- Write money exactly as a fact gives it"
    kept = [
        line
        for line in _section(v3, "Rules for numbers.").splitlines()
        if line.startswith("- ") and not line.startswith(money)
    ]
    assert len(kept) == 5
    for line in kept:
        assert line in v4, line
    assert money not in v4
    assert "two or three short paragraphs, at most 150 words in all" in v4
    assert "Write money of $100 or more as whole dollars (`$2,400`, `$3,919`)" in v4
    # A person checks an amount per paycheck against the pay stub, to the cent.
    assert "except an amount per paycheck: write that exactly as the fact gives it" in v4
    assert '("no extra cost")' in v4
    assert "Do not quote the citations or the benefits passages" in v4
    assert "Never mention the calculator" in v4
    assert "rejects" not in v4


COST_SECTION = "What a 401(k) rate costs per paycheck:"


def test_explain_v5_prices_each_move_and_never_calls_a_cost_zero() -> None:
    """Spec 008 rules 7c, 8 and 19d (issues 223 and 243): v4 asked, for every 401(k)
    decision, what the full-match rate "costs per paycheck", so above the match it
    restated the zero cost of reaching it. v5 keeps v4's rate and withholding rules
    and every number rule but the zero example, adds what each cost fact prices,
    forbids a zero cost, asks for sentence-case labels, and is the version sent."""
    v4 = load_prompt("explain", "v4").system
    v5 = load_prompt("explain", "v5").system
    for heading in (RATE_SECTION, WITHHOLDING_SECTION):
        assert _section(v5, heading) == _section(v4, heading), heading
    zero = 'Say a zero amount in words ("no extra cost")'
    for line in _section(v4, "Rules for numbers.").splitlines():
        if line.startswith("- ") and zero not in line:
            assert line in v5, line
    assert zero not in v5
    assert '("you miss none of the match")' in v5
    assert "what that costs per paycheck before and after federal income tax" not in v5
    costs = _section(v5, COST_SECTION)
    assert "at the rate you chose than at the rate your latest pay stub shows" in costs
    assert "to raise the rate you chose to the full-match rate" in costs
    assert "by the part of the rate you chose above the full-match rate" in costs
    assert "Never say a 401(k) choice costs nothing, no extra, no more or $0 per paycheck" in costs
    assert "a label of a few plain words in sentence case" in v5


def test_explain_v6_says_about_even_and_works_out_no_refund() -> None:
    """Spec 008 rule 8 and spec 014 rule 10b (issue 284): v5 asked for "the refund or
    balance due they lead to" for every W-4 decision, so inside payroll's rounding band
    it named cents the W-4 card calls about even. v6 is v5 with the about-even case
    added to the W-4 rules and nothing else changed, and is the version sent."""
    v5 = load_prompt("explain", "v5").system
    v6 = load_prompt("explain", "v6").system
    for heading in (RATE_SECTION, COST_SECTION, "Rules for numbers."):
        assert _section(v6, heading) == _section(v5, heading), heading
    for line in _section(v5, WITHHOLDING_SECTION).splitlines():
        if line.startswith("- "):
            assert line in v6, line
    withholding = _section(v6, WITHHOLDING_SECTION)
    assert "about even at tax time" in withholding
    assert "no refund or balance due figure" in withholding
    assert "not one worked out from the withholding and the tax" in withholding
    assert "or that they come out about even when a note says so" in v6
    assert EXPLAIN_PROMPT == ("explain", "v6")


def test_judge_rate_claim() -> None:
    """Spec 008 rule 24a: the explain eval's judge runs on the explain model, explains
    every field it reads and writes, and is the version the gateway sends."""
    prompt = load_prompt("judge_rate_claim", "v1")
    assert JUDGE_RATE_CLAIM_PROMPT == ("judge_rate_claim", "v1")
    assert prompt.version == "judge_rate_claim/v1"
    assert prompt.purpose is LlmPurpose.EXPLAIN
    assert prompt.schema is schemas.RateClaimVerdict
    for field in schemas.RateClaimVerdict.model_fields:
        assert f"`{field}`" in prompt.system, field
    for field in schemas.RateClaimRequest.model_fields:
        assert f"`{field}`" in prompt.system, field
    for field in schemas.ClaimDraft.model_fields:
        assert f"`draft.{field}`" in prompt.system, field
    # The cases the regular expressions could not tell apart (spec 008 rule 24): a
    # condition, a rate as the subject, and the full-match rate read against both rates.
    assert '"if you stay at ..."' in prompt.system
    assert '"The 6% you picked already gets the whole match"' in prompt.system
    assert "`pay_stub_rate` equals `full_match_rate`" in prompt.system
    assert chr(0x2014) not in prompt.system


def test_judge_withholding_claim() -> None:
    """Spec 008 rule 24d: the explain-w4 eval's judge runs on the explain model,
    explains every field it reads and writes, and is the version the gateway sends."""
    prompt = load_prompt("judge_withholding_claim", "v1")
    assert JUDGE_WITHHOLDING_CLAIM_PROMPT == ("judge_withholding_claim", "v1")
    assert prompt.version == "judge_withholding_claim/v1"
    assert prompt.purpose is LlmPurpose.EXPLAIN
    assert prompt.schema is schemas.WithholdingClaimVerdict
    for field in schemas.WithholdingClaimVerdict.model_fields:
        assert f"`{field}`" in prompt.system, field
    for field in schemas.WithholdingClaimRequest.model_fields:
        assert f"`{field}`" in prompt.system, field
    for field in schemas.ClaimDraft.model_fields:
        assert f"`draft.{field}`" in prompt.system, field
    # The cases rule 24d names: the entries as the subject, and an outcome read
    # against both withholdings.
    assert "the entries (or the amount they give) are the subject" in prompt.system
    assert "`pay_stub_outcome`" in prompt.system
    assert chr(0x2014) not in prompt.system


def test_parse_valid_prompt() -> None:
    prompt = parse_prompt(VALID, source=Path("demo/v1.md"))
    assert prompt == Prompt(
        version="demo/v1",
        purpose=LlmPurpose.CATEGORIZE,
        effort="low",
        max_tokens=1000,
        schema=schemas.CategoryBatch,
        system="You label merchants.",
    )


@pytest.mark.parametrize(
    ("text", "problem"),
    [
        ("You label merchants.\n", "front matter"),
        (VALID.replace("schema: CategoryBatch\n", ""), "schema"),
        (VALID.replace("CategoryBatch", "NoSuchSchema"), "NoSuchSchema"),
        (VALID.replace("model: categorize", "model: claude-haiku-5-5"), "model"),
        (VALID.replace("effort: low", "effort: extreme"), "effort"),
        (VALID.replace("max_tokens: 1000", "max_tokens: 0"), "max_tokens"),
        (VALID.replace("max_tokens: 1000", "max_tokens: lots"), "max_tokens"),
        (VALID.replace("version: demo/v1", "version: v1"), "version"),
        (VALID.replace("You label merchants.\n", "   \n"), "body"),
        (VALID.replace("effort: low\n", "effort: low\ntemperature: 0\n"), "temperature"),
        ("---\n[not, a, mapping]\n---\nbody\n", "mapping"),
    ],
)
def test_invalid_prompts_are_rejected(text: str, problem: str) -> None:
    with pytest.raises(PromptError, match=problem):
        parse_prompt(text, source=Path("demo/v1.md"))


def test_missing_prompt_is_an_error() -> None:
    with pytest.raises(PromptError, match="categorize/v99"):
        load_prompt("categorize", "v99")
