import os
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import package_setup
from versions import load_catalog, read_versions


class PackageSetupTests(unittest.TestCase):
    def test_release_contains_standalone_installer(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            subprocess.run(
                [sys.executable, "-B", ROOT / "scripts/package_setup.py", "--directory", directory],
                # Preserve empty Git config values after mock.patch.dict on Windows.
                cwd=directory, check=True, env=dict(os.environ),
            )
            version = read_versions(ROOT / "versions.ini", load_catalog(ROOT))["xpkm-setup"]
            with zipfile.ZipFile(directory / f"xpkm-setup-{version}.zip") as archive:
                self.assertTrue(all(name.startswith("xpkm-setup/") for name in archive.namelist()))
                names = {name.removeprefix("xpkm-setup/") for name in archive.namelist()}
                self.assertTrue(package_setup.REQUIRED <= names)
                self.assertNotIn("setup/templates/todo-timeline-entry.md", names)
                self.assertNotIn("setup/examples/@example/06-legacy-diary-and-timeline.md", names)
                for path in ("setup/agents/xpkm-collector.toml", "setup/templates/diary.md",
                             "setup/guides/knowledge-architecture.md", "setup/syncthing.stignore",
                             "setup/guides/usage.md", "setup/guides/article-layout.md", "setup/obsidian-base/app.json",
                             "setup/obsidian-base/fonts/LICENSES.md", "engine/xpkm/xpkm_core/ops.py"):
                    self.assertIn(path, names)
                shell = archive.getinfo("xpkm-setup/setup/installers/install-xpkm.sh")
                self.assertEqual((shell.external_attr >> 16) & 0o777, 0o755)
                archive.extractall(directory)
            vault = directory / "new-vault"
            command = [sys.executable, "-B", directory / "xpkm-setup/setup/installers/install_xpkm.py"]
            result = subprocess.run(
                [*command, "--vault", vault, "--init", "--skip-user", "--dry-run",
                 "--non-interactive", "--with-examples"],
                cwd=directory, capture_output=True, text=True, encoding="utf-8",
                env={**os.environ, "PYTHONUTF8": "1", "PYTHONPATH": "", "XPKM_ROOT": ""},
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertFalse(vault.exists())
            result = subprocess.run(
                [*command, "--vault", vault, "--init", "--skip-user", "--syncthing", "--non-interactive"],
                cwd=directory, capture_output=True, text=True, encoding="utf-8",
                env={**os.environ, "PYTHONUTF8": "1", "PYTHONPATH": "", "XPKM_ROOT": ""},
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            for name in ("@INDEX.md", "Home.md", "@local/wiki.db", ".stignore", "setup/syncthing.stignore"):
                self.assertTrue((vault / name).is_file(), name)

    def test_omit_local_sources_and_third_party_runtime(self):
        for name in (
            "setup/installers/local.py", "setup/examples/@example/CUSTOM/private.md",
            "setup/templates/@local/note.md", "setup/obsidian-base/workspace.json",
            "setup/obsidian-base/plugins/dataview/main.js", "setup/skills/xpkm/.env",
            "setup/templates/diary.sync-conflict-2026.md", "engine/xpkm/@config/config.yaml",
            "engine/xpkm/xpkm_core/__pycache__/private.py", "engine/xpkm/tests/test_cli.py",
        ):
            with self.subTest(name=name):
                self.assertFalse(package_setup.public_path(name))
