"""Optional desktop discovery must never be a requirement for Markdown retrieval."""

import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from xpkm_core import obsidian
from xpkm_core.config import load_xpkm_context
from xpkm_core.ops import run_doctor, run_init, run_read
from xpkm_core.safety import BlockedPathError
from xpkm_core.search import SearchFilters, execute_query


class TestObsidian(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve() / "笔记 vault"
        run_init(self.root)
        self.page = "study/demo/note.md"
        self.link = "study/demo/more.md"
        self.registry = self.root.parent / "obsidian.json"
        self.key = "abcd0123ef456789"
        self.register(self.root)
        self.put("@local/models.json", '{"mode":"offline"}')
        self.put(self.page, "# Alpha\n- [关联](more.md)\n")
        self.put(self.link, "# More\n")
        self.ctx = load_xpkm_context(cli_vault=self.root)
        for attr, value in (("_executable", Path("/bin/obsidian")), ("_registry", self.registry), ("_running", True)):
            mock = patch.object(obsidian, attr, return_value=value)
            mock.start()
            self.addCleanup(mock.stop)

    def register(self, folder, opened=True):
        data = {"vaults": {self.key: {"path": str(folder), "open": opened}}}
        self.registry.write_text(json.dumps(data), encoding="utf-8")

    def put(self, pid, body):
        dest = self.root / pid
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(body, encoding="utf-8")

    def test_plain_read_query_and_offline_diagnostics_never_invoke_desktop(self):
        with patch.object(obsidian, "_run", side_effect=AssertionError):
            self.assertFalse(run_read(self.ctx, self.page)["obsidian_links"])
            self.assertTrue(execute_query(self.ctx, "Alpha", SearchFilters(mode="tree"))["hits"])
            self.assertTrue(run_doctor(self.ctx, offline=True)["ok"])

    def test_blocked_vault_skips_even_discovery_for_allowed_source_and_keeps_local_links(self):
        self.put("@local/config.yaml", "vault:\n  blocked_paths: [life]\n")
        self.put("life/hidden.md", "# Private\n[ref](../study/demo/note.md)\n")
        ctx = load_xpkm_context(cli_vault=self.root)
        with patch.object(obsidian, "_executable", side_effect=AssertionError), \
             patch.object(obsidian, "_run", side_effect=AssertionError):
            self.assertIsNone(obsidian.discover(ctx))
            res = run_read(ctx, self.page, with_neighbors=True)
            self.assertFalse(res["obsidian_links"])
            self.assertEqual([x["page_id"] for x in res["neighbors_1hop"]], [self.link])
            report = run_doctor(ctx)
            check = next(c for c in report["checks"] if c["check"] == "obsidian_cli")
            self.assertIn("blocked_paths", check["detail"])
            with self.assertRaises(BlockedPathError):
                run_read(ctx, "life/hidden.md", with_neighbors=True)

    def test_closed_absent_wrong_or_invalid_registration_does_not_call_cli(self):
        with patch.object(obsidian, "_run", side_effect=AssertionError):
            with patch.object(obsidian, "_running", return_value=False):
                self.assertIsNone(obsidian.discover(self.ctx))
            with patch.object(obsidian, "_executable", return_value=None):
                self.assertIsNone(obsidian.discover(self.ctx))
            self.register(self.root, opened=False)
            self.assertIsNone(obsidian.discover(self.ctx))
            self.register(self.root.parent / "other" / self.root.name)
            self.assertIsNone(obsidian.discover(self.ctx))
            self.registry.write_text("{", encoding="utf-8")
            self.assertIsNone(obsidian.discover(self.ctx))

    def test_failure_is_local_only(self):
        for reply in ([str(self.root.parent)], [str(self.root), "Error: CLI unavailable"],
                      [str(self.root), "not JSON"], [subprocess.TimeoutExpired("obsidian", 2)]):
            with patch.object(obsidian, "_run", side_effect=reply):
                res = run_read(self.ctx, self.page, with_neighbors=True)
                self.assertFalse(res["obsidian_links"])
                self.assertEqual([n["page_id"] for n in res["neighbors_1hop"]], [self.link])

    def test_complements_markdown_without_importing_restricted_paths_or_untrusted_labels(self):
        self.put("study/demo/wiki link.md", "# Resolved title\n")
        self.put("study/demo/day.md", "---\ntype: diary\n---\n# Day\n")
        self.put("@raw/input.md", "# Raw\n")
        links = [self.link, "study/demo/wiki link.md", self.page, "study/demo/day.md", "life/hidden.md",
                 "@raw/input.md", "Home.md", "study/@INDEX.md", "study/../life/hidden.md", "unknown.md"]
        raw = json.dumps([{"file": name, "title": "untrusted title"} for name in links])
        with patch.object(obsidian, "_run", side_effect=[str(self.root), raw, ""]) as call:
            res = run_read(self.ctx, self.page, with_neighbors=True)
        self.assertTrue(res["obsidian_links"])
        self.assertEqual([(x["title"], x["direction"]) for x in res["neighbors_1hop"]],
                         [("More", "both"), ("Resolved title", "in")])
        for args in call.call_args_list:
            self.assertEqual(args.args[0][1], "vault=" + self.key)
        self.assertEqual(call.call_args_list[1].args[0][2:], ["backlinks", "path=" + self.page, "format=json"])
        self.assertEqual(call.call_args_list[2].args[0][2:], ["links", "path=" + self.page])
