#!/usr/bin/env python3
"""Tests for scripts/check-events-docs.py, run against throwaway contracts.

Usage: python3 scripts/check-events-docs.test.py
"""

from __future__ import annotations

import pathlib
import subprocess
import sys
import tempfile
import textwrap
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent / "check-events-docs.py"

LIB = """
#[contractevent(topics = ["contrib"], data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Contributed {
    pub amount: i128,
}

/// Doc comments and other attributes between the macro and the struct are skipped.
#[contractevent(topics = ["paused"])]
/// Emitted by `pause()`.
#[derive(Clone)]
pub struct Paused {
    #[topic]
    pub by: Address,
}

#[contracttype]
pub struct NotAnEvent {
    pub x: u32,
}
"""

DOCS = """
# Contract Events Reference

## Programme Events

### `Contributed`
- **Topics:** `["contrib"]`

### `Paused`

---

## Example payload
"""


class CheckEventsDocs(unittest.TestCase):
    def run_check(self, docs: str, libs: dict[str, str] | None = None):
        libs = {"program": LIB} if libs is None else libs
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            for contract, source in libs.items():
                src = root / "contracts" / contract / "src"
                src.mkdir(parents=True)
                (src / "lib.rs").write_text(textwrap.dedent(source))
            (root / "docs").mkdir()
            (root / "docs" / "events.md").write_text(textwrap.dedent(docs))
            return subprocess.run(
                [sys.executable, str(SCRIPT), "--root", str(root)],
                capture_output=True,
                text=True,
            )

    def test_passes_when_headings_match_the_structs(self):
        result = self.run_check(DOCS)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_fails_on_an_undocumented_event(self):
        result = self.run_check(DOCS.replace("### `Paused`\n", ""))
        self.assertEqual(result.returncode, 1)
        self.assertIn("program: event Paused is not documented", result.stderr)

    def test_fails_on_a_heading_for_an_event_that_does_not_exist(self):
        result = self.run_check(DOCS.replace("### `Paused`", "### `Paused`\n\n### `Resumed`"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("documents Resumed, but the contract has no such #[contractevent]", result.stderr)
        self.assertNotIn("NotAnEvent", result.stderr)

    def test_a_renamed_event_fails_in_both_directions(self):
        result = self.run_check(DOCS.replace("`Contributed`", "`Donated`"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("event Contributed is not documented", result.stderr)
        self.assertIn("documents Donated", result.stderr)

    def test_events_are_matched_within_their_own_contract(self):
        libs = {
            "program": LIB,
            "registry": "#[contractevent(topics = [\"created\"])]\npub struct Paused {}\n",
        }
        docs = DOCS + "\n## Registry Events\n\n### `Contributed`\n"
        result = self.run_check(docs, libs)
        self.assertEqual(result.returncode, 1)
        self.assertIn("registry: event Paused is not documented under `## Registry Events`", result.stderr)
        self.assertIn("registry: `## Registry Events` documents Contributed", result.stderr)

    def test_fails_on_a_contract_with_events_and_no_section(self):
        result = self.run_check(DOCS, {"program": LIB, "escrow": LIB})
        self.assertEqual(result.returncode, 1)
        self.assertIn("escrow: publishes events but has no section", result.stderr)

    def test_a_contract_without_events_needs_no_section(self):
        result = self.run_check(DOCS, {"program": LIB, "attest-integration": "pub fn helper() {}\n"})
        self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
