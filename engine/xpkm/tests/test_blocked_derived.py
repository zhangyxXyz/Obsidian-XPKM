"""Exercise privacy changes against an existing navigation tree and a populated vector DB."""

import json
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from xpkm_core.clients import EmbeddingClient, pack_f32
from xpkm_core.config import load_xpkm_context
from xpkm_core.ops import run_init, run_navigation
from xpkm_core.safety import LockOrDependencyError
from xpkm_core.search import SearchFilters, execute_query
from xpkm_core.store import WikiStore, connect_sqlite, validate_readonly_db_snapshot


class TestBlockedDerived(unittest.TestCase):
    public = "study/public.md"
    private = "study/private/secret.md"
    peer = "study/peer.md"
    secret = "privatepayload9382"
    private_vector = pack_f32([0.8, 0.6])

    def configure(self, blocked):
        paths = ["study/private"] if blocked else []
        (self.vault / "@local/config.yaml").write_text(
            f"vault:\n  blocked_paths: {json.dumps(paths)}\n"
            "embedding:\n  dimensions: 2\njudge:\n  enabled: false\n",
            encoding="utf-8",
        )
        self.ctx = load_xpkm_context(cli_vault=self.vault, allow_desktop_fallback=False)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.vault = Path(tmp.name)
        run_init(self.vault)
        self.configure(blocked=False)
        self.notes = {
            self.public: "# Eclipse\ncommonterm\n[ref](private/secret.md) [peer](peer.md)\n",
            self.private: f"# Eclipse log\ncommonterm {self.secret}\n[ref](../public.md)\n",
            self.peer: "# Other\n",
        }
        for name, text in self.notes.items():
            path = self.vault / name
            path.parent.mkdir(exist_ok=True)
            path.write_text(text, encoding="utf-8")
        run_navigation(self.ctx, apply=True)
        self.assertTrue((self.vault / "study/private/@INDEX.md").is_file())

        def embed(texts):
            vectors = {self.private: self.private_vector, self.public: pack_f32([1, 0])}
            return [vectors.get(t.partition("[File: ")[2].partition(" | ")[0], pack_f32([0, 1])) for t in texts]

        with patch.object(EmbeddingClient, "embed_documents", side_effect=embed):
            WikiStore(self.ctx).sync_index(incremental=False, compute_embeddings=True)
        mock = patch.object(EmbeddingClient, "embed_query", return_value=[1, 0])
        self.embed_query = mock.start()
        self.addCleanup(mock.stop)

    def query(self, mode):
        term = "Eclipse" if mode == "tree" else "commonterm"
        return execute_query(self.ctx, term, SearchFilters(mode=mode, no_sync=True))

    def assert_public_only(self, result):
        self.assertIn(self.public, {item["page_id"] for item in result["hits"]})
        for group in ("hits", "neighbors_1hop", "related_pages"):
            self.assertNotIn(self.private, {item["page_id"] for item in result[group]})
        self.assertNotIn(self.secret, json.dumps(result))
        self.assertNotIn("study/private", json.dumps(result["navigation"]))

    def test_stale_navigation_and_untrusted_snapshot(self):
        for mode in ("tree", "fts", "auto", "vec"):
            with self.subTest(before=mode):
                self.assertIn(self.private, {item["page_id"] for item in self.query(mode)["hits"]})
        self.embed_query.reset_mock()
        self.configure(blocked=True)
        # The old navigation and DB are both still present. Reads must enforce the new policy immediately.
        self.assert_public_only(self.query("tree"))
        for mode in ("auto", "fts"):
            with self.subTest(after=mode):
                result = self.query(mode)
                self.assertEqual(result["mode"], "grep")
                self.assertIn("untrusted_db_snapshot:blocked_paths_hash_mismatch", str(result["warnings"]))
                self.assert_public_only(result)
        with self.assertRaisesRegex(LockOrDependencyError, "blocked_paths_hash_mismatch"):
            self.query("vec")
        self.embed_query.assert_not_called()
        with closing(connect_sqlite(self.ctx.db_path, read_only=True)) as conn:
            self.assertEqual(validate_readonly_db_snapshot(self.ctx, conn), (False, "blocked_paths_hash_mismatch"))
            self.assertIsNotNone(conn.execute("SELECT 1 FROM pages WHERE page_id=?", (self.private,)).fetchone())

    def test_incremental_purge_and_recovery(self):
        def assert_db(visible):
            with closing(connect_sqlite(self.ctx.db_path, read_only=True)) as conn:
                self.assertEqual(validate_readonly_db_snapshot(self.ctx, conn), (True, None))
                for sql, value in (
                    ("SELECT 1 FROM pages WHERE page_id=?", self.private),
                    ("SELECT 1 FROM chunks WHERE page_id=?", self.private),
                    ("SELECT 1 FROM chunks WHERE instr(body_text, ?)", self.secret),
                    ("SELECT 1 FROM chunks WHERE embedding=?", self.private_vector),
                    ("SELECT 1 FROM pages_fts WHERE page_key=?", self.private),
                    ("SELECT 1 FROM pages_fts WHERE pages_fts MATCH ?", self.secret),
                    ("SELECT 1 FROM links WHERE src=?", self.private),
                    ("SELECT 1 FROM links WHERE dst=?", self.private),
                ):
                    self.assertEqual(conn.execute(sql, (value,)).fetchone() is not None, visible, sql)
                self.assertIsNotNone(conn.execute(
                    "SELECT 1 FROM links WHERE src=? AND dst=?", (self.public, self.peer)
                ).fetchone())

        assert_db(visible=True)
        self.configure(blocked=True)
        heal = WikiStore(self.ctx).sync_index(incremental=True, compute_embeddings=False)["self_heal"]
        self.assertEqual(heal["reason"], "blocked_paths_hash_changed")
        self.assertEqual(heal["purged_blocked_pages"], 1)
        assert_db(visible=False)
        for db_file in (self.ctx.db_path, Path(str(self.ctx.db_path) + "-wal")):
            if db_file.exists():
                raw = db_file.read_bytes()
                self.assertFalse(self.secret.encode() in raw or self.private_vector in raw)
        for mode, expected in (("tree", "tree"), ("fts", "fts5+graph"), ("auto", "hybrid"), ("vec", "vector")):
            with self.subTest(mode=mode):
                result = self.query(mode)
                self.assertEqual(result["mode"], expected)
                self.assert_public_only(result)
        for name, text in self.notes.items():
            self.assertEqual((self.vault / name).read_text(encoding="utf-8"), text)

        # Reopening the directory should also restore links from unchanged, always-public pages.
        self.configure(blocked=False)
        WikiStore(self.ctx).sync_index(incremental=True, compute_embeddings=False)
        with closing(connect_sqlite(self.ctx.db_path, read_only=True)) as conn:
            self.assertIsNotNone(conn.execute(
                "SELECT 1 FROM links WHERE src=? AND dst=?", (self.public, self.private)
            ).fetchone())
