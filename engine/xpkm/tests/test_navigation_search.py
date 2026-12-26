"""Verify offline routing with real links and independent note evidence."""

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import mcp_server
import xpkm
from xpkm_core.clients import EmbeddingClient, InferenceServiceError, pack_f32
from xpkm_core.config import load_xpkm_context
from xpkm_core.ops import run_doctor, run_init, run_read
from xpkm_core.safety import BlockedPathError, LockOrDependencyError
from xpkm_core.search import SearchFilters, execute_query
from xpkm_core.store import WikiStore


class TestNavigationSearch(unittest.TestCase):
    leaf = "study/light/scene/z.md"
    route = ["@INDEX.md", "study/@INDEX.md", "study/light/@INDEX.md", "study/light/scene/@INDEX.md"]

    def put(self, name, body):
        f = self.root / name
        f.parent.mkdir(exist_ok=True, parents=True)
        f.write_text(body, encoding="utf-8")

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        run_init(self.root)
        self.put("@local/config.yaml", 'vault:\n  blocked_paths: ["study/light/private"]\nembedding:\n  dimensions: 2\n')
        self.put("@local/aliases.yaml", 'aliases:\n  prism: ["prismatic"]\n')
        self.ctx = load_xpkm_context(cli_vault=self.root)
        self.put(self.route[1], "# 学习\n- [光照](light/@INDEX.md)\n")
        self.put(self.route[2], "# 光照\n- [场景](scene/@INDEX.md)\n- [excluded](private/@INDEX.md)\n")
        self.put(self.route[3], "# 场景\n- [甲](a.md)\n- [乙](z.md#x) — prism 导读专有词\n")
        for pid in (self.leaf, "study/light/scene/a.md", "study/light/private/x.md", "@raw/hidden.md"):
            self.put(pid, "---\ntags: [blue]\n---\n# Sample\nprism reflection\n")
        self.put("study/light/private/@INDEX.md", "- [secret](x.md) prism\n")

    def query(self, q="prism", mode="tree", **kwargs):
        return execute_query(self.ctx, q, SearchFilters(mode=mode, **kwargs))

    def test_tree_cli_and_mcp_need_no_db_models_or_writes(self):
        def snapshot():
            return {p: p.stat().st_mtime_ns for p in self.root.rglob("*")}
        before = snapshot()
        with patch("xpkm_core.search.connect_sqlite", side_effect=AssertionError), \
             patch.object(WikiStore, "sync_index", side_effect=AssertionError), \
             patch.object(EmbeddingClient, "embed_query", side_effect=AssertionError), \
             patch("xpkm_core.ops.probe_models_endpoint", side_effect=AssertionError):
            self.assertTrue(run_doctor(self.ctx, offline=True)["ok"])
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(xpkm.main(["--vault", str(self.root), "query", "prism", "--mode", "tree", "--json"]), 0)
            result = json.loads(out.getvalue())
            self.assertEqual(result["hits"][0]["page_id"], self.leaf)
            self.assertEqual(result["hits"][0]["index_path"], self.route)
            self.assertEqual(result["mode"], "tree")
            self.assertNotIn("private", out.getvalue())
            self.assertNotIn("@raw", out.getvalue())
            req = {"id": 1, "method": "tools/call", "params": {
                "name": "xpkm_query", "arguments": {"query": "prism", "mode": "tree", "top_k": 1}}}
            rpc = mcp_server.handle_rpc_request(req, cli_vault=str(self.root))
            data = json.loads(rpc["result"]["content"][0]["text"])
            self.assertEqual(data["hits"], result["hits"][:1])
            self.assertEqual(data["navigation"]["strategy"], "tree")
        self.assertEqual(before, snapshot())

    def test_label_is_only_a_hint_and_all_metadata_filters_apply(self):
        for mode in ("tree", "auto"):
            res = self.query("导读专有词", mode, domain="study/light/scene", tag="blue")
            self.assertEqual(res["hits"], [])
            self.assertTrue(res["low_confidence"])
            self.assertEqual(res["navigation"]["candidates"], [{"page_id": self.leaf, "index_path": self.route}])
            for filt in (dict(tag="other"), dict(page_type="sop"), dict(status="stale"), dict(brain="work")):
                empty = self.query("prism", mode, **filt)
                self.assertFalse(empty["hits"])
                self.assertFalse(empty.get("navigation", {}).get("candidates"))
            with self.assertRaises(BlockedPathError):
                self.query(mode=mode, domain="study/light/private")
            WikiStore(self.ctx).sync_index(compute_embeddings=False)

    def test_auto_survives_inference_and_fts_failures_while_explicit_vec_stays_strict(self):
        with patch.object(EmbeddingClient, "embed_documents", side_effect=lambda texts: [pack_f32([1, 0])] * len(texts)):
            WikiStore(self.ctx).sync_index(compute_embeddings=True)
        with patch.object(EmbeddingClient, "embed_query", side_effect=InferenceServiceError("offline")):
            result = self.query(mode="auto", no_sync=True)
            self.assertEqual(result["navigation"]["strategy"], "fts5+tree")
            self.assertEqual(result["hits"][0]["page_id"], self.leaf)
            self.assertEqual(result["hits"][0]["index_path"], self.route)
            with self.assertRaises(LockOrDependencyError):
                self.query(mode="vec", no_sync=True)
        exc = LockOrDependencyError("no FTS5", error_code="sqlite_fts5_unavailable")
        with patch("xpkm_core.search.ensure_sqlite_fts5_support", side_effect=exc):
            self.assertEqual(self.query(mode="auto", no_sync=True)["hits"][0]["index_path"], self.route)
            with self.assertRaises(LockOrDependencyError):
                self.query(mode="fts")

    def test_broken_chain_and_unlisted_notes_still_have_searchable_text(self):
        self.put(self.route[1], "# Study\n- [shortcut](light/scene/@INDEX.md)\n")
        self.put("study/light/scene/unlisted.md", "# newly added\nunlistedword\n")
        self.assertEqual(self.query()["hits"][0]["index_path"], [])
        self.assertFalse(self.query("导读专有词")["navigation"]["candidates"])
        self.assertEqual(self.query("unlistedword")["hits"][0]["page_id"], "study/light/scene/unlisted.md")
        self.assertEqual(self.query("prismatic")["hits"][0]["index_path"], [])

    def test_diary_and_sync_conflicts_do_not_escape_through_directory_hints(self):
        self.put(self.route[3], "- [prism](day.md)\n- [prism](draft.sync-conflict.md)\n")
        self.put("study/light/scene/day.md", "---\ntype: diary\n---\n# prism\n")
        self.put("study/light/scene/draft.sync-conflict.md", "# prism\n")
        self.assertFalse(self.query()["navigation"]["candidates"])
        self.assertFalse(self.query(page_type="timeline")["hits"])
        res = self.query(page_type="diary")
        self.assertEqual([h["page_id"] for h in res["hits"]], ["study/light/scene/day.md"])

    def test_blocked_or_missing_navigation_never_prevents_allowed_note_search(self):
        self.put("@local/config.yaml", 'vault:\n  blocked_paths: ["study/light/@INDEX.md", "study/light/private"]\n')
        self.ctx = load_xpkm_context(cli_vault=self.root)
        res = self.query()
        self.assertTrue(res["hits"])
        self.assertTrue(all(not h["index_path"] for h in res["hits"]))
        self.assertNotIn("private", json.dumps(res))

    def test_read_index_hides_restricted_links_but_keeps_line_numbers(self):
        text = (self.root / self.route[2]).read_text(encoding="utf-8")
        res = run_read(self.ctx, self.route[2], with_neighbors=True)
        self.assertIn("scene/@INDEX.md", res["content"])
        self.assertNotIn("private", json.dumps(res))
        self.assertNotIn("excluded", json.dumps(res))
        self.assertIn("restricted_index_entries_omitted", res["warnings"])
        self.assertEqual(res["total_lines"], len(text.splitlines()))
        self.assertEqual(text, (self.root / self.route[2]).read_text(encoding="utf-8"))
