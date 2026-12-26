"""Exercise privacy changes against an existing navigation tree and a populated vector DB."""

import json
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from xpkm_core.clients import EmbeddingClient, pack_f32
from xpkm_core.config import load_xpkm_context
from xpkm_core.lint import run_lint
from xpkm_core.ops import run_init, run_navigation, run_read
from xpkm_core.safety import BlockedPathError, LockOrDependencyError, is_rel_path_blocked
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
        self.assertNotIn("private/secret", json.dumps(result))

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
        # The public page used to embed a private label. Its old vector must
        # not be reused; unmodified, still-public chunks retain their vectors.
        with patch.object(EmbeddingClient, "embed_documents", return_value=[pack_f32([1, 0])]) as embed:
            heal = WikiStore(self.ctx).sync_index(incremental=True, compute_embeddings=True)["self_heal"]
        embed.assert_called_once()
        (projected,) = embed.call_args.args[0]
        self.assertIn(self.public, projected)
        self.assertNotIn("private/secret", projected)
        self.assertEqual(heal["reason"], "blocked_paths_hash_changed")
        self.assertEqual(heal["purged_blocked_pages"], 1)
        assert_db(visible=False)
        for db_file in (self.ctx.db_path, Path(str(self.ctx.db_path) + "-wal")):
            if db_file.exists():
                raw = db_file.read_bytes()
                self.assertFalse(self.secret.encode() in raw or self.private_vector in raw)
                self.assertNotIn(b"private/secret", raw)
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
            self.assertIsNotNone(conn.execute(
                "SELECT 1 FROM chunks WHERE page_id=? AND instr(body_text, 'private/secret')", (self.public,)
            ).fetchone())

    def test_local_artifacts_and_mirrors_are_not_content(self):
        self.configure(blocked=True)
        paths = [
            "@local/backups/navigation/legacy.bak", "_local/backups/copy.md",
            "@raw/clips/study/private/old.md", "@attachments/Study/Private/plan.png",
        ]
        for name in paths:
            path = self.vault / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(self.secret, encoding="utf-8")
            for raw in (False, True):
                with self.subTest(path=name, raw=raw), self.assertRaises(BlockedPathError):
                    run_read(self.ctx, name, allow_raw=raw)
        self.assertTrue(is_rel_path_blocked("@attachments/study/article/file.png", ["study/article.md"]))
        self.assertFalse(is_rel_path_blocked("@attachments/study/articles/file.png", ["study/article.md"]))
        run_navigation(self.ctx, apply=True)
        self.assertNotIn("private", run_read(self.ctx, "study/@INDEX.md")["content"])

    def test_sync_history_and_temporary_copies_are_never_notes(self):
        marker = "oldversion7399"
        copies = [
            ".stversions/setup/old.md", ".stfolder/old.md",
            "work/.STVERSIONS/old.md", "work/.stfolder", "study/public.md.~#0",
            "study/public.md.~#17", "study/.syncthing.public.md.tmp", "study/~syncthing~public.md.tmp",
        ]
        for name in copies:
            path = self.vault / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(f"# {marker}\n[bad](missing.md)\n", encoding="utf-8")
        for active in (False, True):
            self.configure(active)
            for name in copies:
                with self.subTest(name=name, active=active), self.assertRaises(BlockedPathError):
                    run_read(self.ctx, name, allow_raw=True)
            run_navigation(self.ctx, apply=True)
            self.assertNotIn(marker, (self.vault / "Home.md").read_text(encoding="utf-8"))
            self.assertNotIn("broken-link", run_lint(self.ctx)["by_rule"])
            WikiStore(self.ctx).sync_index(incremental=True, compute_embeddings=False)
            for mode in ("tree", "fts"):
                result = execute_query(self.ctx, marker, SearchFilters(mode=mode, no_sync=True))
                self.assertEqual(result["hits"], [])
            self.assertNotIn(marker.encode(), self.ctx.db_path.read_bytes())
            self.assertFalse(is_rel_path_blocked("study/.stversions-info/file.md", self.ctx.blocked_prefixes))

    def test_interrupted_policy_change_never_publishes_old_references(self):
        self.configure(blocked=True)
        with patch("xpkm_core.store._vacuum_and_truncate_wal", side_effect=LockOrDependencyError("busy")):
            with self.assertRaises(LockOrDependencyError):
                WikiStore(self.ctx).sync_index(compute_embeddings=False)
        with closing(connect_sqlite(self.ctx.db_path, read_only=True)) as conn:
            self.assertFalse(validate_readonly_db_snapshot(self.ctx, conn)[0])
        self.assert_public_only(self.query("auto"))
        WikiStore(self.ctx).sync_index(compute_embeddings=False)
        self.assert_public_only(self.query("fts"))

    def test_cross_boundary_references_are_found_but_not_echoed(self):
        self.configure(blocked=True)
        lines = [
            "---",
            'cover: "@attachments/study/private/hidden.png"',
            'banner: "../@attachments/study%2Fprivate/hidden.png"',
            'source: ["[[study/private/hidden]]", "https://host.test/study/private/not-local"]',
            'summary: "hidden [label](private/private-note.md)"',
            "sources:",
            "  - ../@raw/study/private/hidden.md",
            "  - https://host.test/study/private/not-local",
            "---",
            "# Public",
            "![hidden](../%40attachments/study/private/hidden.png)",
            "[hidden](private/hidden.md#Heading)",
            "![[../@attachments/study/private/hidden.png|420]]",
            "[[study%2Fprivate/hidden|alias]]",
            "[[private/hidden]]",
            "[hidden](private/)",
            "[peer](peer.md)",
            "See [online](https://host.test/study/private/not-local)",
            "`[sample](private/ignored.md)`",
            "```",
            "[example](private/ignored.md)",
            "```",
        ]
        path = self.vault / self.public
        original = "\n".join(lines)
        path.write_text(original, encoding="utf-8")
        report = run_lint(self.ctx, strict=True)
        problems = [i for i in report["issues"] if i["rule"] == "blocked-reference" and i["page_id"] == self.public]
        self.assertEqual([i["line"] for i in problems], [2, 3, 4, 5, 7, 11, 12, 13, 14, 15, 16])
        self.assertTrue(all(i["severity"] == "error" and not i["target"] for i in problems))
        self.assertNotIn("hidden", json.dumps(report))
        read = run_read(self.ctx, self.public, with_neighbors=True)
        self.assertNotIn("hidden", json.dumps(read))
        self.assertIn("restricted_references_omitted", read["warnings"])
        self.assertEqual(read["content"].splitlines()[16], lines[16])
        self.assertEqual(path.read_text(encoding="utf-8"), original)
        (self.vault / "study/@INDEX.md").write_text(original, encoding="utf-8")
        index = run_read(self.ctx, "study/@INDEX.md")
        self.assertIn("restricted_index_entries_omitted", index["warnings"])
        self.assertNotIn("hidden", json.dumps(index))
        run_navigation(self.ctx, apply=True)
        self.assertNotIn("hidden", (self.vault / "Home.md").read_text(encoding="utf-8"))
