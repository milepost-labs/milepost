#!/usr/bin/env python3
"""Tests for scripts/check-pinned-actions.py, run against throwaway workflows.

Usage: python3 scripts/check-pinned-actions.test.py
"""

from __future__ import annotations

import pathlib
import subprocess
import sys
import tempfile
import textwrap
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent / "check-pinned-actions.py"
SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1"


class CheckPinnedActions(unittest.TestCase):
    def run_check(self, workflows: dict[str, str]):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            folder = root / ".github" / "workflows"
            folder.mkdir(parents=True)
            for name, text in workflows.items():
                (folder / name).write_text(textwrap.dedent(text))
            return subprocess.run(
                [sys.executable, str(SCRIPT), "--root", str(root)],
                capture_output=True,
                text=True,
            )

    def test_passes_when_every_action_names_a_sha(self):
        result = self.run_check({
            "ci.yml": f"""
                steps:
                  - uses: actions/checkout@{SHA} # v7
                  - name: Setup
                    uses: actions/setup-node@{SHA}
            """,
        })
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_fails_naming_each_tag_or_branch_ref(self):
        result = self.run_check({
            "ci.yml": f"""
                steps:
                  - uses: actions/checkout@{SHA} # v7
                  - uses: dtolnay/rust-toolchain@stable
            """,
            "release.yaml": """
                steps:
                  - name: Release
                    uses: "softprops/action-gh-release@v3"
            """,
        })
        self.assertEqual(result.returncode, 1)
        self.assertIn("ci.yml:4: dtolnay/rust-toolchain@stable", result.stderr)
        self.assertIn("release.yaml:4: softprops/action-gh-release@v3", result.stderr)
        self.assertIn("2 action(s)", result.stderr)

    def test_a_short_sha_is_not_a_pin(self):
        result = self.run_check({"ci.yml": "steps:\n  - uses: actions/checkout@3d3c42e\n"})
        self.assertEqual(result.returncode, 1)

    def test_a_sha_only_in_the_comment_is_not_a_pin(self):
        result = self.run_check({"ci.yml": f"steps:\n  - uses: actions/checkout@v7 # {SHA}\n"})
        self.assertEqual(result.returncode, 1)
        self.assertIn("actions/checkout@v7", result.stderr)

    def test_local_actions_and_docker_images_are_skipped(self):
        result = self.run_check({
            "ci.yml": """
                steps:
                  - uses: ./.github/actions/setup
                  - uses: docker://alpine:3.20
            """,
        })
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_reusable_workflow_calls_are_checked(self):
        result = self.run_check({
            "ci.yml": """
                jobs:
                  shared:
                    uses: octo-org/shared/.github/workflows/build.yml@main
            """,
        })
        self.assertEqual(result.returncode, 1)
        self.assertIn("build.yml@main", result.stderr)


if __name__ == "__main__":
    unittest.main()
