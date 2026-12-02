"""Every lint or type suppression says why, on the same line (CLAUDE.md rule 6).

A ruff suppression carries its reason in parentheses after the code, "S104 (the
container must listen on all interfaces)"; a mypy one carries it as a trailing comment,
"ignore[arg-type]  # the point of the test". Either form is accepted for both. A
suppression with no code is never accepted. This file is left out of the scan, since
its sample lines are the patterns themselves.
"""

from __future__ import annotations

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCANNED = ("api", "evals", "scripts")
SKIPPED_PARTS = {".venv", "node_modules", "__pycache__", "alembic"}
THIS_FILE = Path(__file__).resolve()

SUPPRESSION = re.compile(
    r"#\s*(?P<kind>noqa|type:\s*ignore)(?P<codes>:\s*[A-Z0-9, ]+|\[[^\]]+\])?(?P<rest>.*)$"
)
REASON = re.compile(r"^\s*(\(.+\)|#\s*\S.*)\s*$")


def python_files() -> list[Path]:
    files: list[Path] = []
    for top in SCANNED:
        for path in (REPO_ROOT / top).rglob("*.py"):
            if path != THIS_FILE and not SKIPPED_PARTS.intersection(path.parts):
                files.append(path)
    return sorted(files)


def unexplained(path: Path) -> list[str]:
    found: list[str] = []
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        match = SUPPRESSION.search(line)
        if match is None:
            continue
        if match.group("codes") is None or not REASON.match(match.group("rest")):
            found.append(f"{path.name}:{number}: {line.strip()}")
    return found


def test_every_suppression_names_its_code_and_says_why() -> None:
    offenders = [
        f"{path.relative_to(REPO_ROOT).parent}/{line}"
        for path in python_files()
        for line in unexplained(path)
    ]
    assert offenders == [], "\n".join(["a suppression with no reason:", *offenders])


def test_the_check_reads_both_forms(tmp_path: Path) -> None:
    sample = tmp_path / "sample.py"
    sample.write_text(
        "a = 1  # noqa: S101 (a stated reason)\n"
        "b = 2  # type: ignore[arg-type]  # the point of the test\n"
        "c = 3  # noqa: E731\n"
        "d = 4  # type: ignore[arg-type]\n"
        "e = 5  # noqa\n",
        encoding="utf-8",
    )
    lines = unexplained(sample)
    assert [line.split(": ", 1)[1] for line in lines] == [
        "c = 3  # noqa: E731",
        "d = 4  # type: ignore[arg-type]",
        "e = 5  # noqa",
    ]
