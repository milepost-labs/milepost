#!/usr/bin/env python3
"""Tests for scripts/check-entry-points-docs.py, run against throwaway contracts.

Usage: python3 scripts/check-entry-points-docs.test.py
"""

from __future__ import annotations

import pathlib
import subprocess
import sys
import tempfile
import textwrap
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent / "check-entry-points-docs.py"

LIB = """
#[contract]
pub struct Programme;

#[contractimpl]
impl Programme {
    /// Doc comments are not functions: fn not_a_function() is ignored.
    pub fn __constructor(env: Env, admin: Address) {}

    pub fn contribute(env: Env, donor: Address, amount: i128) -> Result<(), Error> {
        if amount <= 0 {
            // A brace in a comment does not end the block: }
            return Err(Error::InvalidAmount);
        }
        let _ = "a brace in a string does not either: }";
        let _ = '}';
        Ok(())
    }

    // Not public, so not an entry point.
    fn require_phase(env: &Env) -> Result<(), Error> {
        fn nested_helper() {}
        Ok(())
    }

    pub fn pause<'a>(env: Env) -> Result<(), Error> {
        Ok(())
    }
}

impl Programme {
    pub fn outside_contractimpl() {}
}

#[contractimpl]
impl PolicyInterface for Programme {
    fn policy__(env: Env, source: Address) {}
}
"""

DOCS = """
# Entry Point Reference

## Programme (`contracts/program/src/lib.rs`)

| Function | Authorises |
|---|---|
| `__constructor(admin)` | None |
| `contribute(donor, amount)` | `donor` |
| `pause()` | Creator |
| `policy__(source)` | `source` |

---

## Notes

- `contribute(...)` outside a table row is not read.
"""


class CheckEntryPointsDocs(unittest.TestCase):
    def run_check(self, docs: str, libs: dict[str, str] | None = None):
        libs = {"program": LIB} if libs is None else libs
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            for contract, source in libs.items():
                src = root / "contracts" / contract / "src"
                src.mkdir(parents=True)
                (src / "lib.rs").write_text(textwrap.dedent(source))
            (root / "docs").mkdir()
            (root / "docs" / "entry-points.md").write_text(textwrap.dedent(docs))
            return subprocess.run(
                [sys.executable, str(SCRIPT), "--root", str(root)],
                capture_output=True,
                text=True,
            )

    def test_passes_when_the_tables_match_the_contracts(self):
        result = self.run_check(DOCS)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("4 checked", result.stdout)

    def test_fails_on_an_undocumented_function(self):
        result = self.run_check(DOCS.replace("| `pause()` | Creator |\n", ""))
        self.assertEqual(result.returncode, 1)
        self.assertIn("program: pause() is public but not documented under `## Programme`", result.stderr)

    def test_fails_on_a_documented_function_that_is_gone(self):
        result = self.run_check(DOCS.replace("| `pause()` | Creator |", "| `pause()` | Creator |\n| `sweep()` | Anyone |"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("documents sweep(), but the contract has no such public function", result.stderr)

    def test_a_renamed_function_fails_in_both_directions(self):
        result = self.run_check(DOCS.replace("`contribute(donor, amount)`", "`donate(donor, amount)`"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("contribute() is public but not documented", result.stderr)
        self.assertIn("documents donate()", result.stderr)

    def test_private_nested_and_non_contract_functions_are_not_entry_points(self):
        result = self.run_check(DOCS)
        for name in ("require_phase", "nested_helper", "outside_contractimpl", "not_a_function"):
            self.assertNotIn(name, result.stderr)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_trait_methods_count_without_pub(self):
        result = self.run_check(DOCS.replace("| `policy__(source)` | `source` |\n", ""))
        self.assertEqual(result.returncode, 1)
        self.assertIn("policy__() is public but not documented", result.stderr)

    def test_functions_are_matched_within_their_own_contract(self):
        libs = {"program": LIB, "registry": "#[contractimpl]\nimpl Registry {\n    pub fn pause(env: Env) {}\n}\n"}
        docs = DOCS + "\n## Registry (`contracts/registry/src/lib.rs`)\n\n| Function |\n|---|\n| `contribute()` |\n"
        result = self.run_check(docs, libs)
        self.assertEqual(result.returncode, 1)
        self.assertIn("registry: pause() is public but not documented under `## Registry`", result.stderr)
        self.assertIn("registry: `## Registry` documents contribute()", result.stderr)

    def test_fails_on_a_contract_with_no_section(self):
        result = self.run_check(DOCS, {"program": LIB, "escrow": LIB})
        self.assertEqual(result.returncode, 1)
        self.assertIn("escrow: has public functions but no section", result.stderr)

    def test_fails_when_a_known_contract_loses_its_section(self):
        result = self.run_check("# Entry Point Reference\n")
        self.assertEqual(result.returncode, 1)
        self.assertIn("program: docs/entry-points.md has no `## Programme (...)` section", result.stderr)

    def test_the_example_contract_needs_no_section(self):
        example = "#[contractimpl]\nimpl GatedAction {\n    pub fn gated_action(env: Env) {}\n}\n"
        result = self.run_check(DOCS, {"program": LIB, "attest-integration": example})
        self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
