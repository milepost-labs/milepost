#!/usr/bin/env python3
"""Check that every action a workflow uses is pinned to a full commit SHA.

Usage: python3 scripts/check-pinned-actions.py [--root DIR]

Scans .github/workflows/*.yml and *.yaml. Local actions (`uses: ./path`) and
Docker images (`uses: docker://...`) are not fetched by ref, so they are skipped.
frontend/.github/ is not read by GitHub and is not checked.
"""

from __future__ import annotations

import argparse
from pathlib import Path
import re
import sys

USES = re.compile(r"^\s*(?:-\s+)?uses:\s*['\"]?([^\s'\"#]+)")
PINNED = re.compile(r"@[0-9a-f]{40}$")


def unpinned(root: Path) -> list[str]:
    found = []
    workflows = root / ".github" / "workflows"
    files = sorted(list(workflows.glob("*.yml")) + list(workflows.glob("*.yaml")))
    for path in files:
        for number, line in enumerate(path.read_text().splitlines(), 1):
            match = USES.match(line)
            if not match:
                continue
            action = match.group(1)
            if action.startswith("./") or action.startswith("docker://"):
                continue
            if not PINNED.search(action):
                found.append(f"{path.relative_to(root)}:{number}: {action}")
    return found


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()

    found = unpinned(args.root)
    for entry in found:
        print(f"unpinned: {entry}", file=sys.stderr)
    if found:
        print(
            f"error: {len(found)} action(s) not pinned to a commit SHA. Pin each to the commit "
            "its tag points at, with the tag in a trailing comment (see CONTRIBUTING.md, Pinned actions).",
            file=sys.stderr,
        )
        return 1
    print("Every action in .github/workflows is pinned to a commit SHA.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
