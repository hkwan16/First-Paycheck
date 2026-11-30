"""The .env.example contract with the GitHub workflows and web/.env.example.

api/tests/unit/test_config.py holds .env.example to app/config.py; this holds its
CI secrets block to what .github/workflows/*.yml read and its web section to
web/.env.example.
"""

from __future__ import annotations

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
ENV_EXAMPLE = REPO_ROOT / ".env.example"
WEB_ENV_EXAMPLE = REPO_ROOT / "web" / ".env.example"
WORKFLOWS = REPO_ROOT / ".github" / "workflows"

# The one secret every workflow gets for free; it never belongs in .env.example.
IMPLICIT_SECRETS = {"GITHUB_TOKEN"}
CI_SECRETS_HEADING = re.compile(r"^# -+ CI secrets$")
SECTION_HEADING = re.compile(r"^# -+ ")


def env_names(path: Path) -> set[str]:
    """Each ``KEY=value`` line, as api/tests/unit/test_config.py reads them."""
    names = set()
    for line in path.read_text().splitlines():
        match = re.match(r"^([A-Z][A-Z0-9_]*)=(.*)$", line)
        if match:
            names.add(match.group(1))
    return names


def ci_secrets_block() -> set[str]:
    """The names listed as ``#   NAME  what it is for`` under the CI secrets heading."""
    lines = ENV_EXAMPLE.read_text().splitlines()
    starts = [i for i, line in enumerate(lines) if CI_SECRETS_HEADING.match(line)]
    assert len(starts) == 1, ".env.example must have exactly one CI secrets block"
    names = set()
    for line in lines[starts[0] + 1 :]:
        if SECTION_HEADING.match(line):
            break
        match = re.match(r"^#\s{3}([A-Z][A-Z0-9_]*)\s", line)
        if match:
            names.add(match.group(1))
    return names


def workflow_secrets() -> set[str]:
    found = set()
    for workflow in sorted(WORKFLOWS.glob("*.yml")):
        found.update(re.findall(r"secrets\.([A-Z0-9_]+)", workflow.read_text()))
    return found - IMPLICIT_SECRETS


def test_ci_secrets_block_lists_what_the_workflows_read() -> None:
    assert ci_secrets_block() == workflow_secrets(), (
        "the CI secrets block of .env.example must name every secrets.NAME the "
        "workflows read, and nothing else"
    )


def test_web_public_variables_appear_in_the_root_file() -> None:
    web_public = {name for name in env_names(WEB_ENV_EXAMPLE) if name.startswith("NEXT_PUBLIC_")}
    missing = web_public - env_names(ENV_EXAMPLE)
    assert not missing, f"add these web variables to .env.example: {sorted(missing)}"
