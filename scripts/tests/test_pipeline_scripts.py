"""Unit tests for Obsidian-XPKM release orchestration, version stamping, and demo assembly scripts."""

from __future__ import annotations

import hashlib
import io
import itertools
import json
import os
import sys
import tempfile
import unittest
import zipfile
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch

SCRIPTS_DIR = Path(__file__).resolve().parents[1]
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import assemble_demo  # noqa: E402
import cleanup_releases  # noqa: E402
import select_targets  # noqa: E402
import versions  # noqa: E402
from xpkm_core.example_paths import example_sources, parse_example_manifest  # noqa: E402


class TestSelectTargets(unittest.TestCase):
    def setUp(self) -> None:
        self.available = ["xpkm", "xpkm-suite", "xpkm-engine", "xpkm-setup", "xpkm-demo"]
        self.vers = {
            "bundle": "1.2.0",
            "xpkm": "1.0.3",
            "xpkm-suite": "1.1.0",
            "xpkm-engine": "0.9.5",
            "xpkm-setup": "1.0.2",
            "xpkm-demo": "1.0.4",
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
        self.assertTrue(plan["bundle"])

    def test_every_single_tag_and_all_31_nonempty_dispatch_combinations(self):
        for name in self.available:
            tag = f"{name}/v{self.vers[name]}"
            plan = select_targets.parse_release_tag(tag, self.available, self.vers)
            self.assertEqual(plan["selected"], [name])
            self.assertFalse(plan["bundle"])
        for n in range(1, 6):
            for names in itertools.combinations(self.available, n):
                plan = select_targets.make_plan("workflow_dispatch", "refs/heads/main", ",".join(names),
                                                "publish", False, self.available, self.vers)
                self.assertEqual(plan["selected"], list(names))
                self.assertEqual(plan["bundle"], n == 5)
                self.assertEqual(plan["include_demo"], "xpkm-demo" in names)
        for selection in ("all,unknown", "xpkm-invalid", ",,"):
            with self.assertRaises(ValueError):
                select_targets.parse_selection(selection, self.available)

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
        self.assertEqual(plan["selected"], ["xpkm", "xpkm-suite", "xpkm-demo"])
        self.assertFalse(plan["bundle"])
        self.assertEqual(plan["mode"], "publish")
        self.assertTrue(plan["include_demo"])

    def test_regular_push_to_main_forces_check_mode(self) -> None:
        plan = select_targets.make_plan("push", "refs/heads/main", "xpkm", "publish", True, self.available, self.vers)
        self.assertEqual(plan["selected"], self.available)
        self.assertEqual(plan["mode"], "check")
        self.assertFalse(plan["bundle"])


class TestVersionsAndAssembly(unittest.TestCase):
    def test_upgrade_preserves_extra_sources_and_personal_preferences(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder) / "data.json"
            defaults = Path(folder) / "defaults.json"
            default = {"id": "work", "label": "Work", "path": "work/diary"}
            defaults.write_text(json.dumps({"todoTracks": [default]}), encoding="utf-8")
            custom = {"id": "lab", "label": "Lab", "path": "lab"}
            data.write_text(json.dumps({"color": "blue", "workTimelinePath": "work", "todoTracks": [
                {**default, "path": "work", "paths": ["work", "extra"]}, custom]}), encoding="utf-8")
            result = assemble_demo.upgrade_demo_tracks(data, defaults)
            updated = json.loads(result)
            self.assertNotIn("workTimelinePath", updated)
            self.assertEqual(updated["color"], "blue")
            self.assertEqual(updated["todoTracks"], [
                {**default, "onlyDiary": True, "paths": ["work/diary", "extra"]}, custom])
            data.write_bytes(result)
            self.assertEqual(assemble_demo.upgrade_demo_tracks(data, defaults), data)

    def test_assembly_retire_known_copy_only(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            demo = root / "demo"
            new, (old, _) = next(iter(assemble_demo.RENAMED_KIT_NOTES.items()))
            source = demo / old
            source.parent.mkdir(parents=True)
            source.write_bytes(b"official\r\n")
            rules = {new: (old, hashlib.sha256(b"official\n").hexdigest())}
            with patch.dict(assemble_demo.RENAMED_KIT_NOTES, rules):
                files = {demo / new: b"current"}
                self.assertIn(f"stale-file: demo/{old}", assemble_demo.sync_files(root, files, [], True))
                self.assertTrue(source.exists())
                assemble_demo.sync_files(root, files, [], False)
                self.assertFalse(source.exists())
                source.write_bytes(b"personal")
                assemble_demo.sync_files(root, files, [], False)
                self.assertEqual(source.read_bytes(), b"personal")

    def test_example_pack_checks_drift_and_excludes_local_notes_and_drawings(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "setup/examples"
            demo = root / "demo"
            index = "@example/01-guide.md"
            diagram = "@example/@attachments/drawio/one.drawio.svg"
            sample = {index: b"![Flow](@attachments/drawio/one.drawio.svg)", diagram: b"public drawing"}
            personal = {
                "@example/extra.md": b"practice",
                "@example/custom/secret.md": b"private note",
                "@example/@attachments/drawio/private.drawio.svg": b"unlisted local image",
                "@attachments/drawio/one.drawio.svg": b"legacy drawing still used by other notes",
                "@attachments/drawio/personal.drawio.svg": b"private drawing",
                "@attachments/showcase/personal.svg": b"private image",
                "@attachments/banners/new-photo.jpg": b"private banner",
                "@attachments/file.jpg": b"private root attachment",
            }
            shared = {
                "@attachments/banners/layered-blue-ridge-mountains.jpg": b"shared banner",
                "@attachments/showcase/xpkm-avatar-badge.svg": b"shared icon",
            }
            for folder, files in [(src, sample), (demo, {**personal, **shared})]:
                for rel, data in files.items():
                    (folder / rel).parent.mkdir(parents=True, exist_ok=True)
                    (folder / rel).write_bytes(data)
            scan = os.scandir

            def only_public(path):
                self.assertNotEqual(Path(path), demo / "@example/custom")
                return scan(path)

            logs = io.StringIO()
            with patch("os.scandir", only_public), redirect_stderr(logs):
                files, dirs = assemble_demo.build_assembly_map(root, {})
                self.assertEqual(len(assemble_demo.sync_files(root, files, dirs, check_only=True)), 3)
                self.assertFalse((demo / index).exists())
                assemble_demo.sync_files(root, files, dirs, check_only=False)
                self.assertEqual(assemble_demo.sync_files(root, files, dirs, check_only=True), [])
                manifest = demo / "setup/examples.json"
                self.assertEqual(parse_example_manifest(manifest.read_bytes()),
                                 {rel: hashlib.sha256(data).hexdigest() for rel, data in sample.items()})
                self.assertFalse((demo / "setup/examples").exists())
                (demo / diagram).write_bytes(b"local edit")
                manifest.write_bytes(b"{}")
                self.assertEqual(len(assemble_demo.sync_files(root, files, dirs, check_only=True)), 2)
                self.assertEqual((demo / diagram).read_bytes(), b"local edit")
                archive = assemble_demo.package_demo_zip(root, root / "demo.zip")
            self.assertIn("extra.md", logs.getvalue())
            self.assertNotIn("secret.md", logs.getvalue())
            for rel, data in {**shared, **personal}.items():
                self.assertEqual((demo / rel).read_bytes(), data)
            with zipfile.ZipFile(archive) as package:
                prefix = "Obsidian-XPKM-demo/"
                self.assertCountEqual(package.namelist(),
                                      [prefix + name for name in (*sample, *shared, "setup/examples.json", "@example/@INDEX.md")])
                self.assertEqual(package.read(prefix + diagram), sample[diagram])
                generated = package.read(prefix + "@example/@INDEX.md")
                self.assertIn(b"xpkm-local: true", generated)
                self.assertNotIn(b"extra.md", generated)
                self.assertIn(b"01-guide.md", generated)
                self.assertIn(index, parse_example_manifest(package.read(prefix + "setup/examples.json")))

    def test_examples_cannot_fall_back_to_other_vault_images(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "setup/examples"
            index = src / "@example/01-guide.md"
            nested = src / "@example/@attachments/showcase/xpkm-avatar-badge.svg"
            legacy = root / "demo/@attachments/showcase/xpkm-avatar-badge.svg"
            for image in (nested, legacy):
                image.parent.mkdir(parents=True, exist_ok=True)
                image.write_bytes(b"<svg/>")
            index.write_text('---\nbanner: "@example/@attachments/showcase/xpkm-avatar-badge.svg"\n---\n'
                             '![Avatar](@attachments/showcase/xpkm-avatar-badge.svg)', encoding="utf-8")
            assemble_demo.build_assembly_map(root, {})
            for text in (
                "![Avatar](../@attachments/showcase/xpkm-avatar-badge.svg)",
                "![Avatar](@attachments/showcase/missing.svg)",
                "![[@attachments/showcase/xpkm-avatar-badge.svg]]",
                "---\nbanner: '@attachments/showcase/xpkm-avatar-badge.svg'\n---",
                "---\ncover_local: '@attachments/showcase/xpkm-avatar-badge.svg'\n---",
                '```yaml\nbanner: "@attachments/showcase/xpkm-avatar-badge.svg"\n```',
            ):
                index.write_text(text, encoding="utf-8")
                with self.subTest(text=text), self.assertRaisesRegex(ValueError, "@example/@attachments/"):
                    assemble_demo.build_assembly_map(root, {})
            with self.assertRaisesRegex(ValueError, "@example/@attachments/"):
                assemble_demo.package_demo_zip(root, root / "demo.zip")

    def test_example_pack_rejects_private_sources_and_invalid_manifest_paths(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "setup/examples"
            (src / "@example/custom").mkdir(parents=True)
            (src / "@example/01-guide.md").write_bytes(b"index")
            with self.assertRaisesRegex(ValueError, "custom"):
                example_sources(src)
        digest = "a" * 64
        for path in ("@example/custom/x.md", "@example/../x.md", "@example/a:stream.md",
                     "@example/a.js", "@attachments/a.py", "@example/@index.md", "@example/@INDEX.md", "other/file.md",
                     "@attachments/showcase/xpkm-avatar-badge.svg", "@example/@attachments/custom/local.svg"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                parse_example_manifest(json.dumps({"version": 1, "files": {
                    "@example/01-guide.md": digest, path: digest,
                }}).encode())

    def test_optional_plugin_installs_survive_assembly_without_entering_release(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "setup" / "obsidian-base" / "plugins" / "dataview"
            src.mkdir(parents=True)
            (src / "data.json").write_text("{}", encoding="utf-8")
            local = root / "demo" / ".obsidian" / "plugins" / "dataview"
            local.mkdir(parents=True)
            (local / "main.js").write_text("// installed", encoding="utf-8")
            backup = root / "demo" / "@local" / "backups" / "install-test"
            backup.mkdir(parents=True)
            (backup / "manifest.json").write_text("{}", encoding="utf-8")
            (backup / "original.md").write_text("private", encoding="utf-8")
            for path in (".gitignore", ".stignore", ".stfolder/marker", ".stversions/note.md",
                         ".trash/private.md", "_local/config.yaml", "Home.sync-conflict-test.md"):
                private = root / "demo" / path
                private.parent.mkdir(parents=True, exist_ok=True)
                private.write_text("private", encoding="utf-8")
            files, dirs = assemble_demo.build_assembly_map(root, {})
            assemble_demo.sync_files(root, files, dirs, check_only=False)
            self.assertTrue((local / "main.js").exists())
            self.assertEqual(assemble_demo.sync_files(root, files, dirs, check_only=True), [])
            archive = assemble_demo.package_demo_zip(root, root / "demo.zip")
            with zipfile.ZipFile(archive) as zf:
                self.assertEqual(zf.namelist(), ["Obsidian-XPKM-demo/.obsidian/plugins/dataview/data.json"])

    def test_published_architecture_is_the_vault_article(self) -> None:
        root = SCRIPTS_DIR.parent
        article = "demo/setup/knowledge-architecture.md"
        self.assertEqual((root / article).read_bytes(), (root / "setup/guides/knowledge-architecture.md").read_bytes())
        for name in ("README.md", "README.zh-CN.md"):
            self.assertIn(article, (root / name).read_text(encoding="utf-8"))
        rules = (root / "setup/syncthing.stignore").read_text(encoding="utf-8")
        self.assertEqual(rules, (root / "demo/setup/syncthing.stignore").read_text(encoding="utf-8"))
        active = {line.strip() for line in rules.splitlines() if not line.startswith("//")}
        self.assertTrue({"@INDEX.md", "/Home.md", "@local", "_local", ".obsidian/workspaces.json"} <= active)
        self.assertFalse({"INDEX.md", "Home.md", "*.db", ".bf", "*.md"} & active)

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

    def test_runtime_and_lock_versions_follow_catalog(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            py = root / "__init__.py"
            py.write_text('__version__ = "1.0.0"\nSCHEMA_VERSION = 1\n', encoding="utf-8")
            lock = root / "package-lock.json"
            packages = {"": {"version": "1.0.0"}, "node_modules/dep": {"version": "9.0.0"}}
            lock.write_text(json.dumps({"version": "1.0.1", "packages": packages}), encoding="utf-8")
            catalog = {"plugin": {"package_lock": lock.name}, "engine": {"python_version_file": py.name}}
            for name in catalog:
                with self.assertRaises(ValueError):
                    versions.sync_target(root, name, "1.0.1", catalog, check_only=True)
                self.assertEqual(len(versions.sync_target(root, name, "1.0.1", catalog)), 1)
                self.assertEqual(versions.sync_target(root, name, "1.0.1", catalog, check_only=True), [])
            self.assertEqual(py.read_text(encoding="utf-8"), '__version__ = "1.0.1"\nSCHEMA_VERSION = 1\n')
            packages[""]["version"] = "1.0.1"
            self.assertEqual(json.loads(lock.read_text(encoding="utf-8"))["packages"], packages)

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
    catalog = versions.load_catalog()

    def release(self, rid, version, name="bundle", **extra):
        names = self.catalog if name == "bundle" else [name]
        files = [f"{cleanup_releases.archive_prefix(n)}{version}.zip" for n in names]
        files.append(f"{name}-{version}.sha256")
        return {"id": rid, "tag_name": ("" if name == "bundle" else name + "/") + "v" + version,
                "assets": [{"name": f, "state": "uploaded", "size": 123} for f in files], **extra}

    def assert_removed(self, rels, ids):
        _, remove = cleanup_releases.build_cleanup_plan(rels, self.catalog)
        self.assertEqual([r["id"] for r in remove], ids)

    def test_bundle_coverage_and_independent_components(self):
        rels = [self.release(1, "1.0.1"), self.release(2, "1.0.2"),
                self.release(3, "1.0.2", "xpkm"), self.release(4, "1.0.1", "xpkm-demo"),
                self.release(5, "1.0.3", "xpkm-suite"), self.release(6, "1.0.10", "xpkm-suite"),
                self.release(7, "1.0.4", "xpkm-setup")]
        rels[0]["assets"].pop(3)  # legacy bundle with no standalone setup archive
        self.assert_removed(rels, [1, 3, 4, 5])
        self.assert_removed(rels + [self.release(8, "1.0.11")], [1, 2, 3, 4, 5, 6, 7])

    def test_actual_component_versions_take_priority_over_bundle_tag(self):
        older, newer = self.release(1, "1.0.1"), self.release(2, "2.0.0")
        newer["assets"][0]["name"] = "xpkm-theme-1.0.0.zip"
        self.assert_removed([older, newer], [])
        self.assert_removed([older, newer, self.release(3, "1.0.3", "xpkm")], [1])

    def test_drafts_prereleases_unrelated_and_incomplete_replacements(self):
        invalid = self.release(2, "1.0.2")
        invalid["assets"][-1]["state"] = "starter"
        rels = [self.release(1, "1.0.1"), invalid, self.release(3, "1.0.3", prerelease=True),
                self.release(4, "1.0.4", draft=True), {"id": 5, "tag_name": "tmp-release", "draft": True},
                {"id": 6, "tag_name": "custom-notes"}, self.release(7, "1.0.2", "xpkm-engine")]
        self.assert_removed(rels, [])

    def test_newer_single_release_with_same_version_is_preserved(self):
        single = self.release(1, "1.0.2", "xpkm-demo", published_at="2026-01-02")
        bundle = self.release(2, "1.0.2", published_at="2026-01-01")
        self.assert_removed([single, bundle], [])
        bundle["published_at"] = "2026-01-03"
        self.assert_removed([single, bundle], [1])


if __name__ == "__main__":
    unittest.main()
