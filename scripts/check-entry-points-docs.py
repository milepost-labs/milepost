#!/usr/bin/env python3
"""Check that docs/entry-points.md lists every public contract function.

Usage: python3 scripts/check-entry-points-docs.py [--root DIR]

Collects the entry points of each contracts/*/src/lib.rs: every `pub fn` in a
`#[contractimpl]` block, and every `fn` in a `#[contractimpl] impl Trait for`
block (a trait's methods are exported without `pub`, e.g. `policy__`).
Compares them with the function names in the first column of the table under
that contract's `## ...` heading in docs/entry-points.md, and fails on a
difference in either direction. Arguments and the other columns are not
compared.
"""

from __future__ import annotations

import argparse
from pathlib import Path
import re
import sys

# Contract directory -> its section heading in docs/entry-points.md, up to the
# first " (" (the heading carries the source path after it).
SECTIONS = {
    "registry": "Registry",
    "program": "Programme",
    "attest": "Attest",
    "record": "Record",
    "policy-spend": "Policy Spend",
}

# Contracts in contracts/ that are not part of the protocol, with the reason.
NOT_DOCUMENTED = {
    "attest-integration": "an example of gating a call on an attestation, not a Milepost contract",
}

CONTRACTIMPL = re.compile(r"#\[contractimpl(?:\([^)]*\))?\]\s*impl\b([^{]*)\{")
FUNCTION = re.compile(r"\b(pub\s+)?fn\s+(\w+)")
DOC_ROW = re.compile(r"^\|\s*`(\w+)\s*\(")


def strip_comments_and_strings(source: str) -> str:
    """Blanks out comments and string/char literals, keeping offsets, so braces
    inside them do not count towards a block's depth."""
    out = []
    i, n = 0, len(source)
    while i < n:
        two = source[i : i + 2]
        if two == "//":
            end = source.find("\n", i)
            end = n if end == -1 else end
            out.append(" " * (end - i))
            i = end
        elif two == "/*":
            end = source.find("*/", i + 2)
            end = n if end == -1 else end + 2
            out.append(re.sub(r"[^\n]", " ", source[i:end]))
            i = end
        elif source[i] == '"':
            j = i + 1
            while j < n and source[j] != '"':
                j += 2 if source[j] == "\\" else 1
            out.append(" " * (j + 1 - i))
            i = j + 1
        elif source[i] == "'" and re.match(r"'(\\.|[^\\'])'", source[i : i + 4]):
            # A char literal such as '{'; a lifetime ('a) has no closing quote.
            length = len(re.match(r"'(\\.|[^\\'])'", source[i : i + 4]).group(0))
            out.append(" " * length)
            i += length
        else:
            out.append(source[i])
            i += 1
    return "".join(out)


def entry_points(source: str) -> set[str]:
    code = strip_comments_and_strings(source)
    names = set()
    for match in CONTRACTIMPL.finditer(code):
        is_trait_impl = re.search(r"\bfor\b", match.group(1)) is not None
        depth, start = 1, match.end()
        i = start
        while i < len(code) and depth:
            if code[i] == "{":
                depth += 1
            elif code[i] == "}":
                depth -= 1
            i += 1
        body = code[start : i - 1]
        # Only the block's own items: blank out everything nested deeper.
        top, level = [], 0
        for ch in body:
            if ch == "{":
                level += 1
            top.append(ch if level == 0 else " ")
            if ch == "}":
                level -= 1
        for fn in FUNCTION.finditer("".join(top)):
            if fn.group(1) or is_trait_impl:
                names.add(fn.group(2))
    return names


def contract_entry_points(root: Path) -> dict[str, set[str]]:
    found = {}
    for lib in sorted(root.glob("contracts/*/src/lib.rs")):
        names = entry_points(lib.read_text())
        if names:
            found[lib.parent.parent.name] = names
    return found


def documented_entry_points(text: str) -> dict[str, set[str]]:
    sections: dict[str, set[str]] = {}
    current = None
    for line in text.splitlines():
        if line.startswith("## "):
            current = line[3:].split(" (")[0].strip()
            sections.setdefault(current, set())
        elif current is not None:
            row = DOC_ROW.match(line)
            if row:
                sections[current].add(row.group(1))
    return sections


def problems_in(root: Path) -> list[str]:
    found = contract_entry_points(root)
    docs = documented_entry_points((root / "docs" / "entry-points.md").read_text())
    problems = []
    for contract in sorted(found.keys() - SECTIONS.keys() - NOT_DOCUMENTED.keys()):
        problems.append(
            f"{contract}: has public functions but no section in docs/entry-points.md "
            "(add one, and its heading to SECTIONS in scripts/check-entry-points-docs.py)"
        )
    for contract, section in SECTIONS.items():
        expected = found.get(contract, set())
        if section not in docs:
            if expected:
                problems.append(f"{contract}: docs/entry-points.md has no `## {section} (...)` section")
            continue
        actual = docs[section]
        for name in sorted(expected - actual):
            problems.append(f"{contract}: {name}() is public but not documented under `## {section}`")
        for name in sorted(actual - expected):
            problems.append(
                f"{contract}: `## {section}` documents {name}(), but the contract has no such public function"
            )
    return problems


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()

    problems = problems_in(args.root)
    for problem in problems:
        print(problem, file=sys.stderr)
    if problems:
        print(
            f"error: docs/entry-points.md is out of step with the contracts ({len(problems)} "
            "difference(s)). Add or remove the row, with who authorises the call; see CONTRIBUTING.md.",
            file=sys.stderr,
        )
        return 1
    found = contract_entry_points(args.root)
    total = sum(len(found.get(contract, ())) for contract in SECTIONS)
    print(f"docs/entry-points.md lists every public contract function ({total} checked).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
