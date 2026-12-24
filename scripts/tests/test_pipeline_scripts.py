"""Unit tests for Obsidian-XPKM release orchestration, version stamping, and demo assembly scripts."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parents[1]
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import assemble_demo  # noqa: E402
import cleanup_releases  # noqa: E402
import select_targets  # noqa: E402
import versions  # noqa: E402


class TestSelectTargets(unittest.TestCase):
    def setUp(self) -> None:
        self.available = ["xpkm", "xpkm-suite", "xpkm-engine"]
        self.vers = {
            "bundle": "1.2.0",
            "xpkm": "1.0.3",
            "xpkm-suite": "1.1.0",
            "xpkm-engine": "0.9.5",
        }

    def test_full_bundle_tag_selects_all_and_enables_demo_package(self) -> None:
        plan = select_targets.make_plan(
            event="push",
            ref="refs/tags/v1.2.0",
            selection="all",
            mode="check",
            include_demo=False,
            available=self.available,
            versions=self.vers,
        )
        self.assertEqual(plan["selected"], self.available)
        self.assertEqual(plan["mode"], "publish")
        self.assertTrue(plan["include_demo"])
        self.assertEqual(plan["trigger_tag"], "v1.2.0")

    def test_single_component_tag_disambiguates_xpkm_and_xpkm_suite(self) -> None:
        p_theme = select_targets.make_plan("push", "refs/tags/xpkm/v1.0.3", "all", "check", False, self.available, self.vers)
        self.assertEqual(p_theme["selected"], ["xpkm"])
        self.assertEqual(p_theme["mode"], "publish")
        self.assertFalse(p_theme["include_demo"])

        p_plugin = select_targets.make_plan("push", "refs/tags/xpkm-suite/v1.1.0", "all", "check", False, self.available, self.vers)
        self.assertEqual(p_plugin["selected"], ["xpkm-suite"])
        self.assertEqual(p_plugin["mode"], "publish")

        p_engine = select_targets.make_plan("push", "refs/tags/xpkm-engine/v0.9.5", "all", "check", False, self.available, self.vers)
        self.assertEqual(p_engine["selected"], ["xpkm-engine"])

    def test_mismatched_tag_version_raises(self) -> None:
        with self.assertRaises(ValueError):
            select_targets.make_plan("push", "refs/tags/xpkm-suite/v9.9.9", "all", "check", False, self.available, self.vers)
        with self.assertRaises(ValueError):
            select_targets.make_plan("push", "refs/tags/v9.9.9", "all", "check", False, self.available, self.vers)
        with self.assertRaises(ValueError):
            select_targets.make_plan("push", "refs/tags/v-1.2.0", "all", "check", False, self.available, self.vers)

    def test_workflow_dispatch_allows_custom_combinations(self) -> None:
        plan = select_targets.make_plan(
            event="workflow_dispatch",
            ref="refs/heads/main",
            selection="xpkm, xpkm-suite",
            mode="publish",
            include_demo=True,
            available=self.available,
            versions=self.vers,
        )
        self.assertEqual(plan["selected"], ["xpkm", "xpkm-suite"])
        self.assertEqual(plan["mode"], "publish")
        self.assertTrue(plan["include_demo"])

    def test_regular_push_to_main_forces_check_mode(self) -> None:
        plan = select_targets.make_plan("push", "refs/heads/main", "xpkm", "publish", True, self.available, self.vers)
        self.assertEqual(plan["selected"], self.available)
        self.assertEqual(plan["mode"], "check")
        self.assertFalse(plan["include_demo"])


class TestVersionsAndAssembly(unittest.TestCase):
    def test_read_versions_and_sync_manifest(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "themes" / "xpkm").mkdir(parents=True)
            manifest = root / "themes" / "xpkm" / "manifest.json"
            manifest.write_text(json.dumps({"name": "XPKM", "version": "0.0.1"}), encoding="utf-8")
            ini = root / "versions.ini"
            ini.write_text("[bundle]\nversion = 1.0.0\n\n[xpkm]\nversion = 1.2.3\n", encoding="utf-8")
            catalog = {"xpkm": {"manifest": "themes/xpkm/manifest.json"}}

            parsed = versions.read_versions(ini, catalog)
            self.assertEqual(parsed["xpkm"], "1.2.3")
            with self.assertRaises(ValueError):
                versions.sync_target(root, "xpkm", "1.2.3", catalog, check_only=True)

            versions.sync_target(root, "xpkm", "1.2.3", catalog, check_only=False)
            self.assertEqual(json.loads(manifest.read_text(encoding="utf-8"))["version"], "1.2.3")
            versions.sync_target(root, "xpkm", "1.2.3", catalog, check_only=True)

    def test_sync_files_detects_drift_and_prunes_stale(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src.txt"
            src.write_text("hello", encoding="utf-8")
            managed = root / "demo" / "out"
            dst = managed / "src.txt"
            stale = managed / "old.txt"
            managed.mkdir(parents=True)
            stale.write_text("obsolete", encoding="utf-8")

            drifts = assemble_demo.sync_files(root, {dst: src}, [managed], check_only=True)
            self.assertEqual(len(drifts), 2)

            assemble_demo.sync_files(root, {dst: src}, [managed], check_only=False)
            self.assertTrue(dst.is_file())
            self.assertFalse(stale.exists())
            self.assertEqual(assemble_demo.sync_files(root, {dst: src}, [managed], check_only=True), [])


class TestCleanupReleases(unittest.TestCase):
    def test_retains_only_current_versions_and_prunes_old_and_temp_drafts(self) -> None:
        catalog = {"xpkm": {}, "xpkm-suite": {}, "xpkm-engine": {}}
        vers = {"bundle": "1.1.0", "xpkm": "1.0.2", "xpkm-suite": "1.2.0", "xpkm-engine": "1.0.0"}
        rels = [
            {"id": 1, "tag_name": "v1.0.0", "draft": False, "prerelease": False},
            {"id": 2, "tag_name": "v1.1.0", "draft": False, "prerelease": False},
            {"id": 3, "tag_name": "xpkm/v1.0.1", "draft": False, "prerelease": False},
            {"id": 4, "tag_name": "xpkm/v1.0.2", "draft": False, "prerelease": False},
            {"id": 5, "tag_name": "xpkm-suite/v1.1.0", "draft": False, "prerelease": False},
            {"id": 6, "tag_name": "xpkm-suite/v1.2.0", "draft": False, "prerelease": False},
            # xpkm-engine has no current 1.0.0 published yet -> must keep 0.9.0 (fail-safe)
            {"id": 7, "tag_name": "xpkm-engine/v0.9.0", "draft": False, "prerelease": False},
            {"id": 8, "tag_name": "tmp-xpkm-123-1-v1.0.2", "draft": True, "prerelease": False},
            {"id": 9, "tag_name": "custom-notes", "draft": False, "prerelease": False},
        ]
        keep, remove = cleanup_releases.build_cleanup_plan(rels, catalog, vers)
        self.assertEqual([r["tag_name"] for r in keep], ["v1.1.0", "xpkm/v1.0.2", "xpkm-suite/v1.2.0", "xpkm-engine/v0.9.0", "custom-notes"])
        self.assertEqual([r["tag_name"] for r in remove], ["v1.0.0", "xpkm/v1.0.1", "xpkm-suite/v1.1.0", "tmp-xpkm-123-1-v1.0.2"])


if __name__ == "__main__":
    unittest.main()
