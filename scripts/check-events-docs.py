#!/usr/bin/env python3
"""Check that docs/events.md lists every event the contracts publish.

Usage: python3 scripts/check-events-docs.py [--root DIR]

Compares the #[contractevent] structs in each contracts/*/src/lib.rs with the
`### \`Name\`` headings under that contract's `## ... Events` section of
docs/events.md, and fails on a difference in either direction. Field lists
are not compared.
"""

from __future__ import annotations

import argparse
from pathlib import Path
import re
import sys

# Contract directory -> its section heading in docs/events.md.
SECTIONS = {
    "registry": "Registry Events",
    "program": "Programme Events",
    "attest": "Attest Events",
    "record": "Record Events",
    "policy-spend": "Policy Spend Events",
}

EVENT = re.compile(
    r"#\[contractevent(?:\([^)]*\))?\]\s*(?:(?:#\[[^\]]*\]|///[^\n]*)\s*)*pub\s+struct\s+(\w+)"
)


def contract_events(root: Path) -> dict[str, set[str]]:
    events = {}
    for lib in sorted(root.glob("contracts/*/src/lib.rs")):
        names = set(EVENT.findall(lib.read_text()))
        if names:
            events[lib.parent.parent.name] = names
    return events


def documented_events(text: str) -> dict[str, set[str]]:
    sections: dict[str, set[str]] = {}
    current = None
    for line in text.splitlines():
        if line.startswith("## "):
            current = line[3:].strip()
            sections.setdefault(current, set())
        elif line.startswith("### ") and current is not None:
            sections[current].add(line[4:].strip().strip("`"))
    return sections


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()

    events = contract_events(args.root)
    docs = documented_events((args.root / "docs" / "events.md").read_text())
    problems = []
    for contract in sorted(events.keys() - SECTIONS.keys()):
        problems.append(
            f"{contract}: publishes events but has no section in docs/events.md "
            "(add one, and its heading to SECTIONS in scripts/check-events-docs.py)"
        )
    for contract, section in SECTIONS.items():
        expected = events.get(contract, set())
        if section not in docs:
            if expected:
                problems.append(f"{contract}: docs/events.md has no `## {section}` section")
            continue
        actual = docs[section]
        for name in sorted(expected - actual):
            problems.append(f"{contract}: event {name} is not documented under `## {section}`")
        for name in sorted(actual - expected):
            problems.append(f"{contract}: `## {section}` documents {name}, but the contract has no such #[contractevent]")
    for problem in problems:
        print(problem, file=sys.stderr)
    if problems:
        print(f"error: {len(problems)} difference(s) between the contracts and docs/events.md", file=sys.stderr)
        return 1
    print("docs/events.md lists every #[contractevent] struct, and nothing else.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
