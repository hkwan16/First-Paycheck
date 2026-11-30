"""Run eval suites and compare them with the committed baseline.

    uv run python -m evals.run --suite free --max-cost-cents 0
    uv run python -m evals.run --suite extraction --max-cost-cents 200

``--suite`` takes a suite name or an alias: ``free`` (deterministic suites),
``llm`` (suites that call Claude) or ``all``. It can be repeated.

Exit codes: 0 every metric meets its baseline; 1 a regression or a suite with
no baseline; 2 the cost cap was hit, the arguments are wrong, or a suite that
cannot run here was asked for by name or is missing in CI.

A suite that cannot run here (no API key, no tesseract binary) is reported on
one line saying what is missing and the run goes on with the other suites. Asked
for through an alias on a laptop, that notice is all, and the exit code is the
suites' that ran (``make eval`` without tesseract still reports the suites it
could run). Asked for by name, or with ``CI`` set (CI installs what every suite
needs, so a missing requirement there is a broken job), the run exits 2.

Deterministic suites may not drop below their baseline at all (tolerance 0).
An LLM metric may drop by 2 points or by one case's worth, whichever is larger
(``tolerances``), so one answer the model gets wrong on one run and right on the
next does not fail a metric measured over few cases. A metric above its
baseline passes.

The baseline holds, per suite, ``metrics`` and, for an LLM suite, ``prompts``:
the gateway prompt versions the suite ran on when the entry was recorded (spec
003 rule 29a). A prompt the suite has since moved past is a regression (the
numbers were measured on other words), a metric the suite reports with no
baseline value is one too, and each metric with a target in its spec has a
floor (``FLOORS``) a run may not go under even at its baseline.
``--update-baseline`` rewrites the baseline from this run, prompts included, and
refuses to write a value under its floor; commit that change on its own.
``--report`` is written even when the cost cap stops the run, with the reason
under ``stopped``; the suites that could not run are under ``unavailable`` with
what each is missing.
"""

from __future__ import annotations

import argparse
import json
import os
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from evals.suites import SUITES
from evals.suites.base import Budget, CostCapExceeded, Suite, SuiteResult, SuiteUnavailable

DEFAULT_BASELINE = Path(__file__).resolve().parent / "baseline.json"
DETERMINISTIC_TOLERANCE = 0.0
LLM_TOLERANCE = 0.02
ALIASES = {"free", "llm", "all"}
# The target each spec sets for a metric, by suite then metric: a floor a run may
# not go under even when it equals its baseline, and that ``--update-baseline``
# refuses to write under (spec 003 rule 29a). A metric no spec sets a target for
# (rules_coverage, concise, whole_dollars, the framing and judge metrics) has no
# floor and is checked against its baseline alone.
FLOORS: Mapping[str, Mapping[str, float]] = {
    # Spec 013 rule 17: plan_field_accuracy 0.90, retirement_accuracy 0.80,
    # document_accuracy 0.60, cleared before the baseline records a measurement.
    "benefits-extraction": {
        "plan_field_accuracy": 0.90,
        "retirement_accuracy": 0.80,
        "document_accuracy": 0.60,
    },
    # Technical spec section 5: calculator correctness 100% against the
    # hand-worked IRS and plan examples.
    "calc": {"pass_rate": 1.0},
    # Spec 003 rule 29: accuracy at least 0.90 (the technical spec's 90% over 500
    # labeled transactions), llm_accuracy at least 0.80.
    "categorization": {"accuracy": 0.90, "llm_accuracy": 0.80},
    # Technical spec section 5: check-in findings correctness 100% against the
    # seeded scenarios (spec 015's finder table).
    "checkin": {"precision": 1.0, "recall": 1.0, "fields_exact": 1.0},
    # Spec 008 rule 24: first_try_verified >= 0.8, no_fallback >= 0.95 (the
    # technical spec's fallback rate of at most 5%), cited = 1.0 (every displayed
    # explanation cites a source).
    "explain": {"first_try_verified": 0.8, "no_fallback": 0.95, "cited": 1.0},
    # Spec 008 rule 24c: first_try_verified, no_fallback and cited as in rule 24.
    "explain-w4": {"first_try_verified": 0.8, "no_fallback": 0.95, "cited": 1.0},
    # Spec 005 rule 26: field accuracy at least 0.95 on the 34-stub set, document
    # accuracy 0.70.
    "extraction": {"field_accuracy": 0.95, "document_accuracy": 0.70},
    # Spec 005 rule 27: redaction_recall target 1.0 (every stub labeled with an
    # SSN is redacted before the model sees it).
    "extraction-smoke": {"redaction_recall": 1.0},
    # Technical spec section 5: at least 90% precision and recall on the seeded
    # sandbox accounts.
    "recurring": {"precision": 0.90, "recall": 0.90},
}


@dataclass(frozen=True)
class BaselineEntry:
    """One suite's committed baseline: the metrics it measured and, for an LLM
    suite, the gateway prompt versions it measured them on."""

    metrics: dict[str, float]
    prompts: dict[str, str] = field(default_factory=dict)

    @classmethod
    def from_json(cls, data: Mapping[str, Any]) -> BaselineEntry:
        return cls(metrics=dict(data["metrics"]), prompts=dict(data.get("prompts", {})))

    def to_json(self) -> dict[str, Any]:
        data: dict[str, Any] = {"metrics": self.metrics}
        if self.prompts:
            data["prompts"] = self.prompts
        return data


def select_suites(names: Sequence[str], registry: Mapping[str, Suite]) -> list[Suite]:
    selected: dict[str, Suite] = {}
    for name in names:
        if name == "all":
            matches = list(registry.values())
        elif name == "free":
            matches = [suite for suite in registry.values() if not suite.llm]
        elif name == "llm":
            matches = [suite for suite in registry.values() if suite.llm]
        elif name in registry:
            matches = [registry[name]]
        else:
            known = ", ".join(sorted({*registry, *ALIASES}))
            raise ValueError(f"unknown suite {name!r} (known: {known})")
        for suite in matches:
            selected.setdefault(suite.name, suite)
    return list(selected.values())


def tolerances(result: SuiteResult, *, llm: bool) -> dict[str, float]:
    """How far each metric may fall below its baseline: nothing for a deterministic
    suite; for an LLM suite the larger of 2 points and one case's worth (the
    suite's ``case_worth``, else ``1 / cases``)."""
    if not llm:
        return dict.fromkeys(result.metrics, DETERMINISTIC_TOLERANCE)
    default = 1 / result.cases if result.cases else 0.0
    return {
        metric: max(LLM_TOLERANCE, result.case_worth.get(metric, default))
        for metric in result.metrics
    }


def regressions(
    suite: Suite, result: SuiteResult, baseline: BaselineEntry, allowed: Mapping[str, float]
) -> list[str]:
    """How ``result`` falls short of ``baseline``: a prompt version the suite has
    moved past, a metric under its baseline past the tolerance, a metric the
    baseline has that the suite no longer reports, and a metric the suite
    reports that the baseline never recorded (spec 003 rule 29a)."""
    found = []
    update = "--update-baseline"
    for prompt in sorted({*baseline.prompts, *suite.prompts}):
        measured, current = baseline.prompts.get(prompt), suite.prompts.get(prompt)
        if measured == current:
            continue
        if current is None:
            found.append(
                f"{prompt}: baseline measured {measured}, {suite.name} no longer calls it "
                f"({update})"
            )
        else:
            was = f"measured {measured}" if measured is not None else "names no version"
            found.append(
                f"{prompt}: baseline {was}, {suite.name} runs {current} now "
                f"(measure it live and {update})"
            )
    for metric, expected in baseline.metrics.items():
        actual = result.metrics.get(metric)
        if actual is None:
            found.append(f"{metric} missing (baseline {expected:.4f})")
            continue
        tolerance = allowed[metric]
        if actual < expected - tolerance - 1e-12:
            found.append(
                f"{metric} {actual:.4f} < baseline {expected:.4f} (tolerance {tolerance:.4f})"
            )
    for metric, actual in result.metrics.items():
        if metric not in baseline.metrics:
            found.append(f"{metric} {actual:.4f} has no baseline (run with {update} and commit it)")
    return found


def under_floors(suite_name: str, metrics: Mapping[str, float]) -> list[str]:
    """The metrics of ``suite_name`` under the floor their spec sets (``FLOORS``)."""
    return [
        f"{metric} {metrics[metric]:.4f} < floor {floor:.4f} (the spec's target)"
        for metric, floor in FLOORS.get(suite_name, {}).items()
        if metric in metrics and metrics[metric] < floor - 1e-12
    ]


def run_suite(suite: Suite, budget: Budget) -> SuiteResult:
    """``suite``'s result; ``SuiteUnavailable`` when it names a missing requirement."""
    missing = suite.missing_requirement()
    if missing is not None:
        raise SuiteUnavailable(missing)
    return suite.run(budget)


def _parser(registry: Mapping[str, Suite]) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m evals.run", description=__doc__.split("\n")[0])
    parser.add_argument(
        "--suite",
        action="append",
        required=True,
        help=f"suite name or alias; one of {', '.join(sorted({*registry, *ALIASES}))}",
    )
    parser.add_argument(
        "--max-cost-cents",
        type=float,
        required=True,
        help="stop when the run's LLM spend would exceed this many cents",
    )
    parser.add_argument("--baseline", type=Path, default=DEFAULT_BASELINE)
    parser.add_argument("--report", type=Path, help="also write the results as JSON here")
    parser.add_argument(
        "--update-baseline",
        action="store_true",
        help="write this run's metrics and prompt versions into the baseline instead of comparing",
    )
    return parser


def main(argv: Sequence[str] | None = None, *, registry: Mapping[str, Suite] = SUITES) -> int:
    args = _parser(registry).parse_args(argv)
    try:
        suites = select_suites(args.suite, registry)
    except ValueError as exc:
        print(f"error: {exc}")
        return 2
    if not suites:
        print(f"no registered suites match {args.suite}; nothing to run")
        return 0

    baseline: dict[str, BaselineEntry] = {
        name: BaselineEntry.from_json(data)
        for name, data in (
            json.loads(args.baseline.read_text()).items() if args.baseline.exists() else ()
        )
    }
    named = {name for name in args.suite if name not in ALIASES}
    budget = Budget(args.max_cost_cents)
    report: dict[str, Any] = {"suites": {}, "unavailable": {}}
    failed = False
    unavailable = False
    for suite in suites:
        try:
            result = run_suite(suite, budget)
        except CostCapExceeded as exc:
            report["stopped"] = f"{suite.name}: stopped, {exc}"
            print(report["stopped"])
            _write_report(args.report, report, budget)
            return 2
        except SuiteUnavailable as exc:
            # An alias asks for whatever can run here; a name, or CI, asks for this one.
            report["unavailable"][suite.name] = str(exc)
            print(f"{suite.name}: unavailable, {exc}")
            unavailable = unavailable or suite.name in named or bool(os.environ.get("CI"))
            continue
        allowed = tolerances(result, llm=suite.llm)
        found = under_floors(suite.name, result.metrics)
        if args.update_baseline:
            if not found:
                baseline[suite.name] = BaselineEntry(dict(result.metrics), dict(suite.prompts))
        elif suite.name not in baseline:
            found.append(f"no baseline for {suite.name}: run with --update-baseline and commit it")
        else:
            found.extend(regressions(suite, result, baseline[suite.name], allowed))
        failed = failed or bool(found)
        metrics = ", ".join(f"{k}={v:.4f}" for k, v in sorted(result.metrics.items()))
        status = "REGRESSED" if found else "ok"
        print(
            f"{suite.name}: {status} ({result.cases} cases, {metrics}, "
            f"{result.cost_cents:.2f} cents)"
        )
        for line in [*found, *result.failures]:
            print(f"  {line}")
        report["suites"][suite.name] = {
            "metrics": result.metrics,
            "tolerances": allowed,
            "cases": result.cases,
            "failures": result.failures,
            "cost_cents": result.cost_cents,
            "regressions": found,
        }
    if args.update_baseline and failed:
        print(f"baseline not written: a metric is under its floor, {args.baseline} is unchanged")
    elif args.update_baseline:
        data = {name: entry.to_json() for name, entry in baseline.items()}
        args.baseline.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n")
        print(f"baseline written to {args.baseline}")
    _write_report(args.report, report, budget)
    if unavailable:
        return 2
    return 1 if failed else 0


def _write_report(path: Path | None, report: dict[str, Any], budget: Budget) -> None:
    if path is None:
        return
    report["spent_cents"] = budget.spent_cents
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    raise SystemExit(main())
