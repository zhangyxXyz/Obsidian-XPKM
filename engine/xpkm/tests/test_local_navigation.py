"""CLI, refresh safety and cross-device privacy of local views."""

import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import xpkm
from xpkm_core import ops
from xpkm_core.config import load_xpkm_context
from xpkm_core.safety import ConfigOrArgError


class LocalNavigationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.put("@config/config.yaml", "schema_version: 1\n")
        self.put("work/note.md", "# A | B [C]\n")

    def put(self, name, text):
        p = self.root / name
        p.parent.mkdir(exist_ok=True, parents=True)
        p.write_bytes(text.encode())
        return p

    def get(self, name):
        return (self.root / name).read_bytes().decode()

    def context(self):
        return load_xpkm_context(cli_vault=self.root, env={})

    def cli(self, *args):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = xpkm.main(["navigation", "--vault", str(self.root), "--json", *args])
        self.assertEqual(rc, 0, buf.getvalue())
        return json.loads(buf.getvalue())

    def test_fresh_install_discovery_dry_run_regeneration_and_repeat(self):
        script = self.put("setup/tools/xpkm/xpkm.py", "")
        ctx = load_xpkm_context(env={}, script_path=script, allow_desktop_fallback=False)
        self.assertEqual(ctx.vault_root, self.root)
        result = self.cli("--dry-run")
        self.assertIn("Home.md", result["created"])
        self.assertFalse((self.root / "@INDEX.md").exists())
        self.assertEqual(result["changed"], self.cli("--apply")["changed"])
        self.assertIn(r"A \| B \[C\]", self.get("Home.md"))
        self.assertTrue(ops.run_home(ctx, check=True)["up_to_date"])
        self.assertEqual(self.cli("--apply")["changed"], [])
        self.assertFalse((self.root / "@local/wiki.db").exists())

    def test_preserve_custom_home_and_back_up_legacy_and_extended_home(self):
        raw = "# My home\n\nKeep this.\n"
        self.put("Home.md", raw)
        self.assertTrue(self.cli("--apply")["warnings"])
        self.assertEqual(raw, self.get("Home.md"))
        legacy = "\ufeff" + (ops._HOME_HEADER + ops._LEGACY_NOTICES[0] + "\n").replace("\n", "\r\n")
        self.put("Home.md", legacy)
        for original in (legacy, None):
            if original is None:
                original = self.get("Home.md") + "\r\n## My manual notes\r\nKeep this.\r\n"
                self.put("Home.md", original)
            self.assertIn("Home.md", self.cli()["would_backup"])
            self.assertEqual(self.get("Home.md"), original)
            path = self.cli("--apply")["backups"]["Home.md"]
            self.assertEqual(self.get(path), original)
            self.assertTrue(self.get("Home.md").startswith("\ufeff# Home · XPKM 知识库总览\r\n"))
            self.assertEqual(self.cli()["changed"], [])

    def test_partial_restriction_excludes_paths_and_preserves_visible_siblings(self):
        self.put("work/private/a.md", "# Hidden99\n")
        self.put("work/ref.md", "---\nsummary: 见work%2Fprivate/a.md\n---\n# work/private/a.md\n")
        self.cli("--apply")
        self.assertIn("Hidden99", self.get("Home.md"))
        self.put("@local/config.yaml", "vault:\n  blocked_paths: [work/private]\n")
        self.cli("--apply")
        for name in ("work/@INDEX.md", "Home.md"):
            self.assertNotIn("private", self.get(name))
            self.assertNotIn("Hidden99", self.get(name))
            self.assertIn("note.md", self.get(name))
        self.assertTrue(ops.run_read(self.context(), "Home.md")["ok"])
        self.assertEqual(self.cli("--apply")["changed"], [])
        self.put("@local/config.yaml", "vault:\n  blocked_paths: []\n")
        self.cli("--apply")
        self.assertIn("Hidden99", self.get("Home.md"))

    def test_legacy_restrictions_apply_without_importing_model_settings(self):
        self.put("_local/config.yaml", "vault:\n  blocked_paths: [work]\nembedding:\n  dimensions: 8\n")
        self.put("_local/private.md", "# Hidden metadata\n")
        self.assertEqual(self.context().blocked_prefixes, ["work"])
        self.assertNotEqual(self.context().config["embedding"]["dimensions"], 8)
        self.cli("--apply")
        self.assertFalse((self.root / "work/@INDEX.md").exists())
        self.assertNotIn("Hidden metadata", self.get("Home.md"))
        self.put("_local/config.yaml", "vault:\n  blocked_paths: null\n")
        with self.assertRaises(ConfigOrArgError):
            self.context()

    def test_concurrent_edit_or_policy_change_aborts_write(self):
        original = ops.generate_home_markdown
        for path in ("Home.md", "@local/config.yaml"):
            def render(ctx):
                result = original(ctx)
                self.put(path, "# Concurrent edit\n")
                return result

            self.put("Home.md", "")
            with patch.object(ops, "generate_home_markdown", side_effect=render):
                with self.assertRaises(ConfigOrArgError):
                    ops.run_navigation(self.context(), apply=True)
            self.assertEqual(self.get(path), "# Concurrent edit\n")

    def test_conflict_and_hard_link_are_not_replaced(self):
        conflict = self.put("Home.sync-conflict-local.md", "# Another edit\n")
        self.assertTrue(self.cli("--apply")["warnings"])
        self.assertFalse((self.root / "Home.md").exists())
        conflict.unlink()
        try:
            os.link(self.root / "work/note.md", self.root / "Home.md")
        except OSError:
            self.skipTest("Hard links unavailable")
        with self.assertRaises(ConfigOrArgError):
            ops.run_navigation(self.context(), apply=True)
        self.assertEqual(self.get("Home.md"), self.get("work/note.md"))
