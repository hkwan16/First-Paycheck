"""The eval runner: suite selection, cost cap, baseline comparison and the CLI."""

from __future__ import annotations

import json
import shutil
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import pytest

from evals import run
from evals.suites.base import Budget, CostCapExceeded, Suite, SuiteResult, SuiteUnavailable
from llm.prompts import load_prompt


def fixed(
    name: str,
    *,
    llm: bool = False,
    cases: int = 100,
    case_worth: dict[str, float] | None = None,
    prompts: dict[str, str] | None = None,
    **metrics: float,
) -> Suite:
    def execute(budget: Budget) -> SuiteResult:
        return SuiteResult(
            metrics=dict(metrics), cases=cases, case_worth=dict(case_worth or {}), cost_cents=0
        )

    return Suite(name=name, llm=llm, run=execute, prompts=dict(prompts or {}))


def entry(prompts: Mapping[str, str] | None = None, **metrics: float) -> dict[str, Any]:
    """One suite's baseline entry: its metrics and, for an LLM suite, its prompt versions."""
    data: dict[str, Any] = {"metrics": metrics}
    if prompts is not None:
        data["prompts"] = dict(prompts)
    return data


def spending(name: str, cents: float) -> Suite:
    def execute(budget: Budget) -> SuiteResult:
        budget.charge(cents)
        return SuiteResult(metrics={"accuracy": 1.0}, cases=1, failures=[], cost_cents=cents)

    return Suite(name=name, llm=True, run=execute)


REGISTRY = {
    "calc": fixed("calc", pass_rate=1.0),
    "rules": fixed("rules", accuracy=0.9),
    "extraction": fixed("extraction", llm=True, field_accuracy=0.95),
}


def test_select_by_name_and_alias() -> None:
    assert [s.name for s in run.select_suites(["calc"], REGISTRY)] == ["calc"]
    assert [s.name for s in run.select_suites(["free"], REGISTRY)] == ["calc", "rules"]
    assert [s.name for s in run.select_suites(["llm"], REGISTRY)] == ["extraction"]
    assert len(run.select_suites(["all"], REGISTRY)) == 3


def test_select_deduplicates_and_keeps_order() -> None:
    names = [s.name for s in run.select_suites(["rules", "free"], REGISTRY)]
    assert names == ["rules", "calc"]


def test_unknown_suite_is_an_error() -> None:
    with pytest.raises(ValueError, match="nope"):
        run.select_suites(["nope"], REGISTRY)


def test_budget_refuses_spend_past_the_cap() -> None:
    budget = Budget(max_cents=5)
    budget.charge(3)
    with pytest.raises(CostCapExceeded):
        budget.charge(3)
    assert budget.spent_cents == 6


def test_deterministic_suites_allow_no_drop() -> None:
    result = SuiteResult(metrics={"pass_rate": 0.99}, cases=5, failures=[], cost_cents=0)
    tolerances = run.tolerances(result, llm=False)
    assert tolerances == {"pass_rate": 0.0}
    baseline = run.BaselineEntry(metrics={"pass_rate": 1.0})
    assert run.regressions(REGISTRY["calc"], result, baseline, tolerances) == [
        "pass_rate 0.9900 < baseline 1.0000 (tolerance 0.0000)"
    ]


def test_llm_suites_allow_two_points() -> None:
    suite = REGISTRY["extraction"]
    result = SuiteResult(metrics={"field_accuracy": 0.935}, cases=100, failures=[], cost_cents=1)
    tolerances = run.tolerances(result, llm=True)
    assert tolerances == {"field_accuracy": 0.02}
    baseline = run.BaselineEntry(metrics={"field_accuracy": 0.95})
    assert run.regressions(suite, result, baseline, tolerances) == []
    worse = SuiteResult(metrics={"field_accuracy": 0.92}, cases=100, failures=[], cost_cents=1)
    assert run.regressions(suite, worse, baseline, tolerances)


def test_an_llm_metric_over_few_cases_allows_one_case() -> None:
    result = SuiteResult(metrics={"document_accuracy": 0.8}, cases=5)
    assert run.tolerances(result, llm=True) == {"document_accuracy": pytest.approx(0.2)}


def test_a_reported_case_worth_replaces_one_over_cases() -> None:
    result = SuiteResult(
        metrics={"accuracy": 0.9, "llm_accuracy": 0.9, "rules": 1.0},
        cases=534,
        case_worth={"accuracy": 14 / 534, "llm_accuracy": 14 / 119},
    )
    assert run.tolerances(result, llm=True) == {
        "accuracy": pytest.approx(14 / 534),
        "llm_accuracy": pytest.approx(14 / 119),
        "rules": 0.02,
    }


def test_a_metric_over_no_cases_gets_the_two_point_floor() -> None:
    result = SuiteResult(metrics={"recall": 1.0}, cases=0, case_worth={"recall": 0.0})
    assert run.tolerances(result, llm=True) == {"recall": 0.02}
    assert run.tolerances(SuiteResult(metrics={"recall": 1.0}, cases=0), llm=True) == {
        "recall": 0.02
    }


def test_missing_metric_is_a_regression() -> None:
    result = SuiteResult(metrics={}, cases=0, failures=[], cost_cents=0)
    baseline = run.BaselineEntry(metrics={"pass_rate": 1.0})
    tolerances = run.tolerances(result, llm=False)
    assert run.regressions(REGISTRY["calc"], result, baseline, tolerances) == [
        "pass_rate missing (baseline 1.0000)"
    ]


def test_a_prompt_the_suite_has_moved_past_is_a_regression() -> None:
    """Issue 353: the categorization baseline was measured on categorize/v3; the
    gateway runs v4 now, so the numbers say nothing about today's prompt."""
    suite = fixed("categorization", llm=True, prompts={"categorize": "v4"}, accuracy=1.0)
    result = suite.run(Budget(0))
    baseline = run.BaselineEntry(metrics={"accuracy": 1.0}, prompts={"categorize": "v3"})
    found = run.regressions(suite, result, baseline, run.tolerances(result, llm=True))
    assert found == [
        "categorize: baseline measured v3, categorization runs v4 now "
        "(measure it live and --update-baseline)"
    ]
    # A prompt the baseline never recorded, and one the suite no longer calls.
    unrecorded = run.BaselineEntry(metrics={"accuracy": 1.0})
    assert run.regressions(suite, result, unrecorded, run.tolerances(result, llm=True)) == [
        "categorize: baseline names no version, categorization runs v4 now "
        "(measure it live and --update-baseline)"
    ]
    stale = run.BaselineEntry(metrics={"accuracy": 1.0}, prompts={"categorize": "v4", "x": "v1"})
    assert run.regressions(suite, result, stale, run.tolerances(result, llm=True)) == [
        "x: baseline measured v1, categorization no longer calls it (--update-baseline)"
    ]
    # The same versions pass.
    current = run.BaselineEntry(metrics={"accuracy": 1.0}, prompts={"categorize": "v4"})
    assert run.regressions(suite, result, current, run.tolerances(result, llm=True)) == []


def test_a_reported_metric_with_no_baseline_is_a_regression() -> None:
    """Issue 353: the runner compared only the baseline's metrics, so one a suite
    added later passed unchecked."""
    suite = fixed("rules", accuracy=0.9, recall=0.5)
    result = suite.run(Budget(0))
    baseline = run.BaselineEntry(metrics={"accuracy": 0.9})
    assert run.regressions(suite, result, baseline, run.tolerances(result, llm=False)) == [
        "recall 0.5000 has no baseline (run with --update-baseline and commit it)"
    ]


def write_baseline(path: Path, data: dict[str, dict[str, Any]]) -> Path:
    path.write_text(json.dumps(data))
    return path


def test_cli_passes_when_results_meet_the_baseline(tmp_path: Path) -> None:
    baseline = write_baseline(tmp_path / "baseline.json", {"calc": entry(pass_rate=1.0)})
    argv = ["--suite", "calc", "--max-cost-cents", "0", "--baseline", str(baseline)]
    assert run.main(argv, registry=REGISTRY) == 0


def test_cli_fails_on_regression(tmp_path: Path) -> None:
    baseline = write_baseline(tmp_path / "baseline.json", {"rules": entry(accuracy=0.95)})
    argv = ["--suite", "rules", "--max-cost-cents", "0", "--baseline", str(baseline)]
    assert run.main(argv, registry=REGISTRY) == 1


def test_cli_fails_on_a_prompt_version_the_baseline_did_not_measure(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    suite = fixed("categorization", llm=True, prompts={"categorize": "v4"}, accuracy=1.0)
    baseline = write_baseline(
        tmp_path / "baseline.json",
        {"categorization": entry(prompts={"categorize": "v3"}, accuracy=1.0)},
    )
    argv = ["--suite", "categorization", "--max-cost-cents", "0", "--baseline", str(baseline)]
    assert run.main(argv, registry={suite.name: suite}) == 1
    out = capsys.readouterr().out
    assert "categorization: REGRESSED" in out
    assert "categorize: baseline measured v3, categorization runs v4 now" in out


def test_cli_fails_on_a_metric_the_baseline_lacks(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    suite = fixed("rules", accuracy=0.9, recall=0.5)
    baseline = write_baseline(tmp_path / "baseline.json", {"rules": entry(accuracy=0.9)})
    argv = ["--suite", "rules", "--max-cost-cents", "0", "--baseline", str(baseline)]
    assert run.main(argv, registry={suite.name: suite}) == 1
    assert "recall 0.5000 has no baseline" in capsys.readouterr().out


def test_cli_fails_when_a_suite_has_no_baseline(tmp_path: Path) -> None:
    baseline = write_baseline(tmp_path / "baseline.json", {})
    argv = ["--suite", "calc", "--max-cost-cents", "0", "--baseline", str(baseline)]
    assert run.main(argv, registry=REGISTRY) == 1


def test_cli_stops_at_the_cost_cap(tmp_path: Path) -> None:
    baseline = write_baseline(tmp_path / "baseline.json", {"pricey": entry(accuracy=1.0)})
    registry = {"pricey": spending("pricey", cents=50)}
    argv = ["--suite", "pricey", "--max-cost-cents", "10", "--baseline", str(baseline)]
    assert run.main(argv, registry=registry) == 2


def test_cli_reports_an_unavailable_suite(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    def execute(budget: Budget) -> SuiteResult:
        raise SuiteUnavailable("ANTHROPIC_API_KEY is not set")

    baseline = write_baseline(tmp_path / "baseline.json", {"keyed": entry(accuracy=1.0)})
    registry = {"keyed": Suite(name="keyed", llm=True, run=execute)}
    argv = ["--suite", "keyed", "--max-cost-cents", "10", "--baseline", str(baseline)]
    assert run.main(argv, registry=registry) == 2
    assert "keyed: unavailable, ANTHROPIC_API_KEY is not set" in capsys.readouterr().out


def test_cli_with_no_matching_suites_is_a_no_op(tmp_path: Path) -> None:
    baseline = write_baseline(tmp_path / "baseline.json", {})
    registry = {"calc": REGISTRY["calc"]}
    argv = ["--suite", "llm", "--max-cost-cents", "100", "--baseline", str(baseline)]
    assert run.main(argv, registry=registry) == 0


UPDATE = ["--max-cost-cents", "0", "--update-baseline", "--baseline"]


def test_update_baseline_writes_the_new_metrics(tmp_path: Path) -> None:
    baseline = write_baseline(tmp_path / "baseline.json", {"calc": entry(pass_rate=0.5)})
    assert run.main(["--suite", "free", *UPDATE, str(baseline)], registry=REGISTRY) == 0
    assert json.loads(baseline.read_text()) == {
        "calc": entry(pass_rate=1.0),
        "rules": entry(accuracy=0.9),
    }


def test_update_baseline_records_an_llm_suites_prompt_versions(tmp_path: Path) -> None:
    """What the entry measured: the gateway prompts the suite ran, by version. A
    free suite calls none and records none."""
    suite = fixed("explain", llm=True, prompts={"explain": "v5", "judge": "v1"}, cited=1.0)
    baseline = write_baseline(tmp_path / "baseline.json", {})
    registry = {"explain": suite, "calc": REGISTRY["calc"]}
    assert run.main(["--suite", "all", *UPDATE, str(baseline)], registry=registry) == 0
    assert json.loads(baseline.read_text()) == {
        "calc": entry(pass_rate=1.0),
        "explain": entry(prompts={"explain": "v5", "judge": "v1"}, cited=1.0),
    }


def test_report_is_written_as_json(tmp_path: Path) -> None:
    baseline = write_baseline(tmp_path / "baseline.json", {"calc": entry(pass_rate=1.0)})
    report = tmp_path / "out" / "report.json"
    argv = [
        "--suite",
        "calc",
        "--max-cost-cents",
        "0",
        "--baseline",
        str(baseline),
        "--report",
        str(report),
    ]
    assert run.main(argv, registry=REGISTRY) == 0
    data = json.loads(report.read_text())
    assert data["suites"]["calc"]["metrics"] == {"pass_rate": 1.0}
    assert data["suites"]["calc"]["tolerances"] == {"pass_rate": 0.0}
    assert data["suites"]["calc"]["regressions"] == []


def run_one(tmp_path: Path, suite: Suite, baseline: float) -> int:
    """The CLI's exit code for ``suite`` against a baseline of ``baseline``."""
    path = write_baseline(
        tmp_path / "baseline.json", {suite.name: entry(prompts=suite.prompts, score=baseline)}
    )
    argv = ["--suite", suite.name, "--max-cost-cents", "0", "--baseline", str(path)]
    return run.main(argv, registry={suite.name: suite})


def test_a_run_under_its_floor_fails_even_at_its_baseline(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Issue 353: the spec's target is a floor, not a number the baseline may
    drift under two points at a time."""
    monkeypatch.setattr(run, "FLOORS", {"judge": {"score": 0.9}})
    assert run_one(tmp_path, fixed("judge", llm=True, score=0.85), baseline=0.85) == 1
    assert "score 0.8500 < floor 0.9000 (the spec's target)" in capsys.readouterr().out
    assert run_one(tmp_path, fixed("judge", llm=True, score=0.9), baseline=0.9) == 0
    # A suite or metric with no floor is checked against its baseline alone.
    assert run_one(tmp_path, fixed("rules", score=0.5), baseline=0.5) == 0
    assert run.under_floors("judge", {"other": 0.5}) == []


def test_update_baseline_refuses_a_value_under_its_floor(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(run, "FLOORS", {"judge": {"score": 0.9}})
    before = {"judge": entry(prompts={}, score=0.95), "calc": entry(pass_rate=0.5)}
    baseline = write_baseline(tmp_path / "baseline.json", before)
    registry = {"judge": fixed("judge", llm=True, score=0.85), "calc": REGISTRY["calc"]}
    assert run.main(["--suite", "all", *UPDATE, str(baseline)], registry=registry) == 1
    out = capsys.readouterr().out
    assert "score 0.8500 < floor 0.9000 (the spec's target)" in out
    assert "baseline not written" in out
    assert json.loads(baseline.read_text()) == before


def test_cli_holds_deterministic_suites_at_tolerance_zero(tmp_path: Path) -> None:
    """The plan: deterministic suites are compared with tolerance 0."""
    assert run.DETERMINISTIC_TOLERANCE == 0.0
    assert run_one(tmp_path, fixed("rules", score=0.9), baseline=0.9) == 0
    assert run_one(tmp_path, fixed("rules", score=0.9), baseline=0.9001) == 1
    # An improvement passes; the baseline is raised in its own commit.
    assert run_one(tmp_path, fixed("rules", score=0.95), baseline=0.9) == 0


def test_cli_gives_llm_suites_two_points(tmp_path: Path) -> None:
    """The plan: LLM suites are compared with a tolerance of at least 2 points."""
    assert run.LLM_TOLERANCE == 0.02
    assert run_one(tmp_path, fixed("judge", llm=True, score=0.88), baseline=0.9) == 0
    assert run_one(tmp_path, fixed("judge", llm=True, score=0.8799), baseline=0.9) == 1
    # The same drop in a deterministic suite is a regression.
    assert run_one(tmp_path, fixed("rules", score=0.88), baseline=0.9) == 1


def test_cli_gives_an_llm_metric_over_few_cases_one_case(tmp_path: Path) -> None:
    """Over 5 cases one case is 20 points: one miss from a perfect baseline passes,
    a second fails."""
    assert run_one(tmp_path, fixed("judge", llm=True, cases=5, score=0.8), baseline=1.0) == 0
    assert run_one(tmp_path, fixed("judge", llm=True, cases=5, score=0.6), baseline=1.0) == 1
    # A deterministic suite over 5 cases still tolerates nothing.
    assert run_one(tmp_path, fixed("rules", cases=5, score=0.8), baseline=1.0) == 1


def test_cli_uses_the_case_worth_a_suite_reports(tmp_path: Path) -> None:
    """One label covers 14 of the 119 rows the model labels: losing it passes,
    losing one row more fails, though the suite has 534 cases."""

    def labels(score: float) -> Suite:
        return fixed("labels", llm=True, cases=534, case_worth={"score": 14 / 119}, score=score)

    assert run_one(tmp_path, labels(1 - 14 / 119), baseline=1.0) == 0
    assert run_one(tmp_path, labels(1 - 15 / 119), baseline=1.0) == 1


def test_a_stopped_run_still_writes_its_report(tmp_path: Path) -> None:
    """The nightly workflow reads the report even when the cap stops the run."""
    baseline = write_baseline(
        tmp_path / "baseline.json", {"calc": entry(pass_rate=1.0), "pricey": entry(accuracy=1.0)}
    )
    report = tmp_path / "report.json"
    registry = {"calc": REGISTRY["calc"], "pricey": spending("pricey", cents=50)}
    argv = ["--suite", "all", "--max-cost-cents", "10", "--baseline", str(baseline)]
    assert run.main([*argv, "--report", str(report)], registry=registry) == 2
    data = json.loads(report.read_text())
    assert data["suites"]["calc"]["regressions"] == []
    assert data["stopped"] == "pricey: stopped, spent 50.00 cents, cap is 10.00 cents"


TESSERACT_MISSING = (
    "tesseract is not installed; extraction-smoke needs it "
    "(brew install tesseract on macOS, apt-get install tesseract-ocr on Debian)"
)


def needing(name: str, missing: str) -> Suite:
    """A free suite this machine lacks ``missing`` for; running it would be a bug."""

    def execute(budget: Budget) -> SuiteResult:
        raise AssertionError(f"{name} ran without {missing}")

    return Suite(name=name, llm=False, run=execute, missing_requirement=lambda: missing)


def test_a_suite_declares_nothing_missing_by_default() -> None:
    assert REGISTRY["calc"].missing_requirement() is None


def test_extraction_smoke_says_what_it_needs(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(shutil, "which", lambda name: None)
    assert run.SUITES["extraction-smoke"].missing_requirement() == TESSERACT_MISSING
    monkeypatch.setattr(shutil, "which", lambda name: "/usr/bin/tesseract")
    assert run.SUITES["extraction-smoke"].missing_requirement() is None


def test_an_alias_skips_an_unavailable_suite_and_runs_the_rest(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """``make eval`` on a laptop without tesseract: one line says what is missing
    and how to install it, the other free suites run and the exit code is theirs."""
    monkeypatch.delenv("CI", raising=False)
    baseline = write_baseline(
        tmp_path / "baseline.json",
        {"ocr": entry(ssn_free=1.0), "calc": entry(pass_rate=1.0), "rules": entry(accuracy=0.9)},
    )
    registry = {"ocr": needing("ocr", TESSERACT_MISSING), **REGISTRY}
    report = tmp_path / "report.json"
    argv = ["--suite", "free", "--max-cost-cents", "0", "--baseline", str(baseline)]
    assert run.main([*argv, "--report", str(report)], registry=registry) == 0
    out = capsys.readouterr().out
    assert f"ocr: unavailable, {TESSERACT_MISSING}" in out
    assert "calc: ok" in out
    assert "rules: ok" in out
    data = json.loads(report.read_text())
    assert data["unavailable"] == {"ocr": TESSERACT_MISSING}
    assert set(data["suites"]) == {"calc", "rules"}
    # A regression among the suites that ran is still exit 1.
    write_baseline(baseline, {"ocr": entry(ssn_free=1.0), "calc": entry(pass_rate=1.0)})
    assert run.main(argv, registry=registry) == 1


def test_a_suite_asked_for_by_name_must_run(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("CI", raising=False)
    baseline = write_baseline(
        tmp_path / "baseline.json", {"ocr": entry(ssn_free=1.0), "calc": entry(pass_rate=1.0)}
    )
    registry = {"ocr": needing("ocr", TESSERACT_MISSING), "calc": REGISTRY["calc"]}
    argv = ["--suite", "ocr", "--suite", "calc", "--max-cost-cents", "0"]
    assert run.main([*argv, "--baseline", str(baseline)], registry=registry) == 2
    out = capsys.readouterr().out
    assert f"ocr: unavailable, {TESSERACT_MISSING}" in out
    # The run still goes on, so the person sees what did run.
    assert "calc: ok" in out


def test_ci_has_no_unavailable_suites(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """CI installs what every suite needs, so a suite that cannot run there is a
    broken job, not a laptop, whichever way it was asked for."""
    monkeypatch.setenv("CI", "true")
    baseline = write_baseline(
        tmp_path / "baseline.json", {"ocr": entry(ssn_free=1.0), "calc": entry(pass_rate=1.0)}
    )
    registry = {"ocr": needing("ocr", TESSERACT_MISSING), "calc": REGISTRY["calc"]}
    argv = ["--suite", "free", "--max-cost-cents", "0", "--baseline", str(baseline)]
    assert run.main(argv, registry=registry) == 2


def test_extraction_smoke_without_tesseract_is_one_plain_line(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Issue 280: the runner says what is missing before pytesseract can raise."""
    monkeypatch.delenv("CI", raising=False)
    monkeypatch.setattr(shutil, "which", lambda name: None)
    assert run.main(["--suite", "extraction-smoke", "--max-cost-cents", "0"]) == 2
    assert capsys.readouterr().out == f"extraction-smoke: unavailable, {TESSERACT_MISSING}\n"


def test_the_committed_baseline_covers_every_registered_suite() -> None:
    baseline = json.loads(run.DEFAULT_BASELINE.read_text())
    assert set(baseline) == set(run.SUITES)
    for name, data in baseline.items():
        assert set(data) <= {"metrics", "prompts"}, name
        assert data["metrics"], name


def test_every_llm_suite_names_the_gateway_prompts_it_runs() -> None:
    """Each prompt a suite declares is a gateway prompt file, so the baseline
    records what ran. Free suites call no prompt."""
    for suite in run.SUITES.values():
        if suite.llm:
            assert suite.prompts, suite.name
            for name, version in suite.prompts.items():
                assert load_prompt(name, version).version == f"{name}/{version}"
        else:
            assert suite.prompts == {}, suite.name


def test_the_committed_baseline_records_each_llm_suites_prompts() -> None:
    """The entry names the prompts the suite runs (the versions are the
    runner's to compare: a mismatch is a regression, not a broken file)."""
    baseline = json.loads(run.DEFAULT_BASELINE.read_text())
    for suite in run.SUITES.values():
        if suite.llm:
            assert set(baseline[suite.name]["prompts"]) == set(suite.prompts), suite.name
        else:
            assert "prompts" not in baseline[suite.name], suite.name


def test_unmeasured_prompt_versions_do_not_claim_the_old_baseline() -> None:
    """The recorded versions are the ones that produced the numbers, even when
    the suite has moved on; a live run must fail until it remeasures them."""
    baseline = json.loads(run.DEFAULT_BASELINE.read_text())
    measured = {
        "categorization": ("categorize", "v3"),
        "explain": ("explain", "v4"),
        "explain-w4": ("explain", "v4"),
    }
    for suite_name, (prompt, version) in measured.items():
        entry = run.BaselineEntry.from_json(baseline[suite_name])
        assert entry.prompts[prompt] == version
        result = SuiteResult(
            metrics=entry.metrics,
            cases=1,
            cost_cents=0,
        )
        assert any(
            f"{prompt}: baseline measured {version}" in finding
            for finding in run.regressions(
                run.SUITES[suite_name], result, entry, run.tolerances(result, llm=True)
            )
        )


def test_the_committed_baseline_meets_every_floor() -> None:
    """Every floor names a registered suite, and the committed numbers clear
    them, so a run at its baseline is never under a floor."""
    baseline = json.loads(run.DEFAULT_BASELINE.read_text())
    assert set(run.FLOORS) <= set(run.SUITES)
    for name, floors in run.FLOORS.items():
        for metric, floor in floors.items():
            assert metric in baseline[name]["metrics"], f"{name} {metric}"
            assert baseline[name]["metrics"][metric] >= floor, f"{name} {metric}"
        assert run.under_floors(name, baseline[name]["metrics"]) == []


def test_free_suites_pass_against_the_committed_baseline(tesseract: None) -> None:
    """The free alias includes extraction-smoke, which OCRs the stubs."""
    assert run.main(["--suite", "free", "--max-cost-cents", "0"]) == 0
