"""Exercise the release installer in disposable vaults without network or user writes."""

import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from setup.installers import github_assets as assets, install_xpkm as kit


SUITE = ".obsidian/plugins/xpkm-suite/"
THEME = ".obsidian/themes/XPKM/"
STATE = "@local/backups/github-components.json"


class GitHubInstallerTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="xpkm-release-")
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.vault = self.base / "私人库"
        self.demo = self.base / "Demo"
        self.version = "1.2.3"
        self.received = []
        for name, func in (("resolve", self.resolve), ("download", self.download)):
            mock = patch.object(assets, name, side_effect=func)
            mock.start()
            self.addCleanup(mock.stop)

    def resolve(self, components):
        return {c: assets.Asset(c, self.version, c + ".zip", "v" + self.version, "checksums") for c in components}

    def package(self, component):
        data = self.version.encode()
        if component == "xpkm-suite":
            return {"manifest.json": kit.encoded({"id": component, "version": self.version}),
                    "main.js": data, "styles.css": data, "data.json": b"defaults"}
        if component == "xpkm":
            return {"manifest.json": kit.encoded({"name": "XPKM", "version": self.version}),
                    "theme.css": data, "screenshot.png": data}
        if component == "xpkm-engine":
            return {"xpkm_core/__init__.py": b'__version__ = "' + data + b'"',
                    "xpkm.py": data, "mcp_server.py": data, "xpkm_core/config.py": data,
                    "@config/config.yaml": b"defaults"}
        if component == "xpkm-setup":
            return {
                **{"setup/installers/" + name: (kit.HERE / name).read_bytes() for name in kit.SCRIPTS},
                **{"engine/xpkm/" + file.relative_to(kit.TOOLS).as_posix(): file.read_bytes()
                   for file in [kit.TOOLS / "xpkm.py", kit.TOOLS / "mcp_server.py", *(kit.TOOLS / "xpkm_core").glob("*.py")]},
                "setup/templates/diary.md": data, "setup/guides/usage.md": data,
                "setup/syncthing.stignore": data, "setup/guides/knowledge-architecture.md": data,
                "setup/obsidian-base/fonts/0xProtoNerdFontMono-Regular.woff2": data,
                "setup/obsidian-base/snippets/awesome-brain-manager.css": data,
                "setup/obsidian-base/snippets/unexpected.css": b"unexpected",
                "setup/obsidian-base/appearance.json": b"defaults",
            }
        return {"@INDEX.md": data, "@config/config.yaml": b"vault: {}\n", "Home.md": data,
                ".obsidian/appearance.json": data,
                **{folder + key: val for folder, name in [(SUITE, "xpkm-suite"), (THEME, "xpkm"),
                                                           ("setup/tools/xpkm/", "xpkm-engine")]
                   for key, val in self.package(name).items() if not key.startswith("@config/")}}

    def download(self, asset):
        self.received.append(asset.component)
        return self.package(asset.component)

    def install(self, components, *extra, vault=None):
        argv = ["installer", "--github", "--vault", str(vault or self.vault), "--components", components, *map(str, extra)]
        output = io.StringIO()
        with patch.object(sys, "argv", argv), redirect_stdout(output), redirect_stderr(output):
            self.assertEqual(kit.main(), 0)
        return output.getvalue()

    def write(self, name, data=b"private", vault=None):
        path = (vault or self.vault) / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def test_renamed_note_backup_rollback_and_custom_copy(self):
        new, (old, _) = next(iter(kit.RENAMED_KIT_NOTES.items()))
        rule = {new: (old, kit.digest(b'official\n'))}
        previous = self.write(old, b'official\r\n')
        current = self.vault / new
        with patch.dict(kit.RENAMED_KIT_NOTES, rule):
            plan = kit.Plan(self.vault, False, False)
            plan.add(current, b'new', kind='example')
            self.assertTrue(previous.exists())
            self.assertEqual(plan.changes[previous], (b'official\r\n', None))
            plan.apply()
            self.assertFalse(previous.exists())
            self.assertEqual(current.read_bytes(), b'new')
            backup = next(plan.base.glob('install-*/*-' + previous.name))
            self.assertEqual(backup.read_bytes(), b'official\r\n')
            plan.rollback(plan.changes)
            self.assertEqual(previous.read_bytes(), b'official\r\n')
            self.assertFalse(current.exists())
            previous.write_bytes(b'my changes')
            plan = kit.Plan(self.vault, True, False)
            plan.add(current, b'new', kind='example')
            self.assertNotIn(previous, plan.changes)

    def test_selected_only_preview_idempotence_and_safe_update(self):
        self.install("xpkm-suite", "--dry-run")
        self.assertFalse(self.vault.exists())
        protected = [self.write(s) for s in ("Home.md", ".obsidian/appearance.json", SUITE + "data.json",
                                              ".obsidian/plugins/other/main.js", "@templates/diary.md")]
        self.install("xpkm-suite")
        self.assertIn("0 file change(s)", self.install("xpkm-suite"))
        self.version = "1.2.4"
        self.install("xpkm-suite")
        self.assertEqual(self.received, ["xpkm-suite"] * 4)
        self.assertEqual((self.vault / SUITE / "main.js").read_bytes(), b"1.2.4")
        self.assertFalse((self.vault / THEME).exists())
        self.assertTrue(all(path.read_bytes() == b"private" for path in protected))
        self.assertEqual(json.loads((self.vault / STATE).read_bytes()), {"xpkm-suite": self.version})

    def test_personal_scaffold_preserves_existing_files(self):
        home = self.write("Home.md")
        template = self.write("@templates/diary.md")
        config = self.write("@config/config.yaml", b"# private\n")
        self.install("personal", "--init")
        self.assertEqual(set(self.received), set(assets.COMPONENTS) - {"xpkm-demo"})
        self.assertTrue(kit.is_vault(self.vault))
        self.assertEqual(config.read_bytes(), b"# private\n")
        self.assertEqual(home.read_bytes(), b"private")
        self.assertEqual(template.read_bytes(), b"private")
        self.assertTrue((self.vault / "setup/tools/xpkm/xpkm.py").exists())

    def test_standalone_setup_has_isolated_runtime(self):
        self.install("xpkm-setup")
        self.assertFalse((self.vault / "setup/tools/xpkm").exists())
        self.assertEqual((self.vault / "setup/syncthing.stignore").read_bytes(), b"1.2.3")
        self.assertEqual((self.vault / "setup/knowledge-architecture.md").read_bytes(), b"1.2.3")
        launcher = self.vault / "setup/installers/install_xpkm.py"
        result = subprocess.run([sys.executable, "-B", launcher, "--help"], cwd=self.vault, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(b"--github", result.stdout)

    def test_plugin_mirror_follows_same_version_rebuild_without_copying_settings(self):
        mirror = "setup/obsidian/plugins/xpkm-suite/"
        self.install("xpkm-suite")
        self.assertFalse((self.vault / mirror).exists())
        settings = self.write(mirror + "data.json", b"local")
        self.write(mirror + "main.js", b"previous build")
        with self.assertRaisesRegex(ValueError, "No changes applied"):
            self.install("xpkm-suite")
        self.install("xpkm-suite", "--overwrite-tools")
        for name in ("manifest.json", "main.js", "styles.css"):
            self.assertEqual((self.vault / mirror / name).read_bytes(), (self.vault / SUITE / name).read_bytes())
        self.assertEqual(settings.read_bytes(), b"local")
        self.assertIn("0 file change(s)", self.install("xpkm-suite"))

    def test_theme_upgrade_keeps_existing_offline_kit_in_sync(self):
        mirror = "setup/obsidian/themes/XPKM/"
        self.install("xpkm")
        self.assertFalse((self.vault / mirror).exists())
        manifest = self.write(mirror + "manifest.json", kit.encoded({"name": "XPKM", "version": "1.0.0"}))
        self.write(mirror + "theme.css", b"legacy")
        with self.assertRaisesRegex(ValueError, "No changes applied"):
            self.install("xpkm")
        self.install("xpkm", "--overwrite-tools")
        self.version = "1.2.4"
        self.install("xpkm")
        for name in ("manifest.json", "theme.css"):
            self.assertEqual((self.vault / mirror / name).read_bytes(), (self.vault / THEME / name).read_bytes())
        manifest.write_bytes(kit.encoded({"name": "XPKM", "version": "1.3.0"}))
        with self.assertRaisesRegex(ValueError, "downgrade"):
            self.install("xpkm", "--overwrite-tools")

    def test_synced_setup_rebuilds_only_for_relevant_components(self):
        self.write("@config/config.yaml", b"vault: {}\n")
        self.write("study/lesson.md", b"# An offline note\n")
        (self.vault / ".stfolder").mkdir()
        (self.vault / ".git").mkdir()
        self.install("xpkm")
        local = ["@INDEX.md", "Home.md", "@local/wiki.db", ".stignore", ".gitignore"]
        self.assertFalse(any((self.vault / name).exists() for name in local))
        self.install("xpkm-engine", "--dry-run")
        self.assertFalse(any((self.vault / name).exists() for name in local))
        # This mocked engine contains no executable CLI. The installer must
        # use its own runtime, never the code just written to the vault.
        self.install("xpkm-engine")
        self.assertTrue(all((self.vault / name).exists() for name in local))
        self.assertIn(b"study/lesson.md", (self.vault / "Home.md").read_bytes())
        for name in local:
            (self.vault / name).unlink()
        self.install("xpkm-setup")
        self.assertTrue(all((self.vault / name).exists() for name in local))
        self.assertIn(b"study/lesson.md", (self.vault / "Home.md").read_bytes())

    def test_preserve_existing_rules_including_first_match_exceptions(self):
        old = b"// first\n.git\n@local\n_local\n/notes\n"
        rules = kit.merge_ignore_rules(old, git=False)
        self.assertTrue(rules.endswith(old.split(b"\n", 1)[1]))
        for pattern in kit.SYNC_RULES:
            self.assertEqual(rules.decode().splitlines().count(pattern), 1)
        self.assertEqual(kit.merge_ignore_rules(rules, git=False), rules)
        old = b"(?i)!**\n@INDEX.md\n@local\n"
        rules = kit.merge_ignore_rules(old, git=False)
        self.assertTrue(rules.endswith(old))
        self.assertIn(b"@INDEX.md\n/Home.md\n@local\n_local\n", rules)
        self.assertEqual(kit.merge_ignore_rules(rules, git=False), rules)
        old = b"/Home.md\n!*.md\n/@local/\n"
        rules = kit.merge_ignore_rules(old, git=True)
        self.assertTrue(rules.startswith(old))
        self.assertTrue(rules.endswith(b"@INDEX.md\n/Home.md\n/_local/\n/.stignore\n"))
        self.assertEqual(kit.merge_ignore_rules(rules, git=True), rules)

    def test_in_vault_update_uses_original_runtime_and_ignores_before_backup(self):
        self.write("@config/config.yaml", b"vault: {}\n")
        self.write("work/lesson.md", b"# A synced note\n")
        sync = self.write(".stignore", b"my-device\n")
        tools = self.vault / "setup/tools/xpkm"
        for path in (kit.TOOLS / "xpkm.py", *(kit.TOOLS / "xpkm_core").rglob("*.py")):
            self.write(tools / path.relative_to(kit.TOOLS), path.read_bytes())
        original = kit.atomic_write_bytes

        def check_order(path, data):
            if path.is_relative_to(self.vault / "@local"):
                self.assertIn(b"@INDEX.md\n/Home.md\n@local\n_local\n", sync.read_bytes())
            original(path, data)

        with patch.object(kit, "TOOLS", tools), patch.object(kit, "atomic_write_bytes", side_effect=check_order):
            self.install("xpkm-engine", "--overwrite-tools")
        self.assertEqual((tools / "xpkm.py").read_bytes(), self.version.encode())
        self.assertIn(b"work/lesson.md", (self.vault / "Home.md").read_bytes())
        backup, = (self.vault / "@local/backups").glob("install-*/*-.stignore")
        self.assertEqual(backup.read_bytes(), b"my-device\n")

    def test_standalone_setup_offline_frontend_has_actionable_hint(self):
        setup = self.base / "kit/setup"
        (setup / "obsidian-base").mkdir(parents=True)
        argv = ["installer", "--install-obsidian", "--vault", str(self.vault)]
        with patch.object(kit, "SETUP", setup), patch.object(kit, "ROOT", setup.parent), patch.object(sys, "argv", argv):
            with self.assertRaisesRegex(ValueError, "--github --components personal"):
                kit.main()
        self.assertFalse(self.vault.exists())

    def test_fresh_navigation_and_missing_only_frontend_assets(self):
        self.install("personal", "--init")
        home = self.vault / "Home.md"
        self.assertIn("setup/usage.md", home.read_text(encoding="utf-8"))
        self.assertIn("usage.md", (self.vault / "setup/@INDEX.md").read_text(encoding="utf-8"))
        base = self.vault / ".obsidian"
        font = base / "fonts/0xProtoNerdFontMono-Regular.woff2"
        snippet = base / "snippets/awesome-brain-manager.css"
        self.assertEqual(font.read_bytes(), b"1.2.3")
        self.assertEqual(snippet.read_bytes(), b"1.2.3")
        self.assertFalse((base / "snippets/unexpected.css").exists())
        self.assertFalse((base / "appearance.json").exists())
        for file in (home, font, snippet):
            file.write_bytes(b"private")
        self.version = "1.2.4"
        self.install("xpkm-setup", "--init", "--overwrite-tools")
        self.assertTrue(all(file.read_bytes() == b"private" for file in (home, font, snippet)))

    def test_conflict_aborts_all_and_never_advances_state(self):
        self.install("xpkm,xpkm-suite")
        css = self.write(THEME + "theme.css")
        self.version = "1.2.4"
        for args in ([], ["--overwrite-tools"]):
            with self.assertRaisesRegex(ValueError, "No changes applied"):
                self.install("xpkm-suite,xpkm", *args)
        self.assertEqual(css.read_bytes(), b"private")
        self.assertEqual((self.vault / SUITE / "main.js").read_bytes(), b"1.2.3")
        self.assertEqual(set(json.loads((self.vault / STATE).read_bytes()).values()), {"1.2.3"})
        self.version = "1.2.2"
        with self.assertRaisesRegex(ValueError, "downgrade"):
            self.install("xpkm")

    def test_adopt_untracked_tools_after_backup_but_no_downgrade(self):
        script = self.write(SUITE + "main.js")
        config = self.write(SUITE + "data.json")
        manifest = self.write(SUITE + "manifest.json", kit.encoded({"id": "xpkm-suite", "version": "1.2.5"}))
        with self.assertRaisesRegex(ValueError, "downgrade"):
            self.install("xpkm-suite", "--overwrite-tools")
        manifest.unlink()
        with self.assertRaisesRegex(ValueError, "No changes applied"):
            self.install("xpkm-suite")
        self.install("xpkm-suite", "--overwrite-tools")
        self.assertEqual(script.read_bytes(), b"1.2.3")
        self.assertEqual(config.read_bytes(), b"private")
        backup, = (self.vault / "@local/backups").glob("install-*/*-main.js")
        self.assertEqual(backup.read_bytes(), b"private")

    def test_demo_isolation_and_safe_update(self):
        self.write("notes.md")
        for args in ([], ["--demo-dir", self.vault], ["--demo-dir", self.vault / "child"]):
            with self.assertRaisesRegex(ValueError, "separate"):
                self.install("all", *args)
        with self.assertRaisesRegex(ValueError, "empty directory"):
            self.install("xpkm-demo")
        self.assertFalse(self.received)
        self.install("all", "--demo-dir", self.demo)
        self.assertFalse((self.vault / "Home.md").exists())
        private = [self.write(name, vault=self.demo) for name in ("Home.md", ".obsidian/appearance.json",
                                                                   SUITE + "data.json", "notes.md")]
        self.version = "1.2.4"
        self.install("xpkm-demo", vault=self.demo)
        self.assertTrue(all(p.read_bytes() == b"private" for p in private))
        self.assertEqual((self.demo / SUITE / "main.js").read_bytes(), b"1.2.4")

    def test_invalid_download_and_write_failure_roll_back_both_targets(self):
        self.install("xpkm-suite,xpkm-demo", "--demo-dir", self.demo)
        self.version = "1.2.4"
        with patch.object(assets, "download", side_effect=[self.package("xpkm-suite"), ValueError("checksum")]):
            with self.assertRaisesRegex(ValueError, "checksum"):
                self.install("xpkm-suite,xpkm-demo", "--demo-dir", self.demo)
        original = kit.atomic_write_bytes

        def fail(path, data):
            if path == self.demo / STATE:
                raise OSError("write interrupted")
            original(path, data)

        with patch.object(kit, "atomic_write_bytes", side_effect=fail):
            with self.assertRaisesRegex(OSError, "write interrupted"):
                self.install("xpkm-suite,xpkm-demo", "--demo-dir", self.demo)
        for target in (self.demo, self.vault):
            self.assertEqual((target / SUITE / "main.js").read_bytes(), b"1.2.3")
            self.assertEqual(set(json.loads((target / STATE).read_bytes()).values()), {"1.2.3"})

    def test_reject_demo_nested_in_existing_unrelated_vault(self):
        for index, marker in enumerate((".obsidian/app.json", "@config/config.yaml")):
            outer = self.base / str(index)
            self.write(marker, vault=outer)
            nested = outer / "folder" / "demo"
            with self.assertRaisesRegex(ValueError, "outside"):
                self.install("xpkm-demo", vault=nested)
            with self.assertRaisesRegex(ValueError, "outside"):
                self.install("all", "--demo-dir", nested)
            self.assertFalse(nested.exists())
        self.assertFalse(self.received)

    def test_retry_new_demo_after_interrupted_first_install(self):
        self.demo.mkdir()
        original = kit.atomic_write_bytes

        def fail(path, data):
            if path == self.demo / STATE:
                raise OSError("write interrupted")
            original(path, data)

        with patch.object(kit, "atomic_write_bytes", side_effect=fail):
            with self.assertRaisesRegex(OSError, "write interrupted"):
                self.install("all", "--demo-dir", self.demo)
        self.assertFalse(self.vault.exists())
        self.assertEqual(list(self.demo.iterdir()), [])
        self.install("all", "--demo-dir", self.demo)
        self.assertTrue((self.demo / "Home.md").is_file())

    def test_require_explicit_selection_and_no_unrestricted_overwrite(self):
        with self.assertRaises(SystemExit):
            self.install("xpkm", "--overwrite")
        with self.assertRaises(ValueError):
            self.install("xpkm,oops")
        with patch.object(sys, "argv", ["installer", "--github", "--components", "personal"]), redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                kit.main()
        self.assertFalse(self.received)

    def test_reject_linked_target_missing_files_and_mismatched_manifest(self):
        shared = self.write("personal.css")
        css = self.vault / THEME / "theme.css"
        css.parent.mkdir(parents=True)
        css.hardlink_to(shared)
        with self.assertRaisesRegex(ValueError, "hard links"):
            self.install("xpkm", "--overwrite-tools")
        self.assertEqual(shared.read_bytes(), b"private")
        package = self.package("xpkm-suite")
        self.version = "1.2.4"
        with patch.object(assets, "download", return_value=package):
            with self.assertRaisesRegex(ValueError, "Version mismatch"):
                self.install("xpkm-suite")
            del package["main.js"]
            with self.assertRaisesRegex(ValueError, "Incomplete"):
                self.install("xpkm-suite")
        self.assertFalse((self.vault / STATE).exists())
