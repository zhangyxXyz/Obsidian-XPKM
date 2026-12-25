"""Topic/Domain context reuses the query vectors without adding artificial Markdown links."""

from __future__ import annotations

import contextlib
import io
import json
import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import mcp_server
import xpkm
from xpkm_core.clients import EmbeddingClient, InferenceServiceError, JudgeClient, JudgeDecision, pack_f32
from xpkm_core.config import load_xpkm_context
from xpkm_core.ops import run_init, run_read
from xpkm_core.search import SearchFilters, execute_query
from xpkm_core.store import WikiStore


class TestTopicSearch(unittest.TestCase):
    seed = "study/graphics/light/model.md"
    peer = "study/graphics/light/brdf.md"
    link = "study/graphics/light/evidence.md"
    direct = "study/graphics/shading.md"

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.vault = Path(tmp.name)
        run_init(self.vault)
        (self.vault / "@local/config.yaml").write_text(
            'vault:\n  blocked_paths: ["study/graphics/private"]\n'
            'embedding:\n  dimensions: 2\njudge:\n  enabled: false\n',
            encoding="utf-8",
        )
        self.ctx = load_xpkm_context(cli_vault=self.vault, allow_desktop_fallback=False)
        self.scores: dict[str, float] = {}
        mocked = patch.object(EmbeddingClient, "embed_query", return_value=[1.0, 0.0])
        self.embed_query = mocked.start()
        self.addCleanup(mocked.stop)

    def note(self, path: str, cosine: float, body: str = "", *, kind: str = "note",
             tag: str = "graphics", status: str = "current") -> None:
        target = self.vault / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            f"---\ntype: {kind}\nstatus: {status}\ntags: [{tag}]\n---\n# {target.stem}\n{body}\n",
            encoding="utf-8",
        )
        self.scores[path] = cosine

    def index(self) -> None:
        def embed(texts: list[str]) -> list[bytes]:
            blobs = []
            for text in texts:
                page_id = text.partition("[File: ")[2].partition(" | ")[0]
                x = self.scores.get(page_id, 0.0)
                blobs.append(pack_f32([x, math.sqrt(1 - x * x)]))
            return blobs

        with patch.object(EmbeddingClient, "embed_documents", side_effect=embed):
            WikiStore(self.ctx).sync_index(incremental=False, compute_embeddings=True)

    def query(self, mode: str = "vec", **kwargs):
        return execute_query(self.ctx, "radiance", SearchFilters(mode=mode, no_sync=True, top_k=1, **kwargs))

    def test_explicit_then_topic_then_domain_and_shared_budget(self) -> None:
        self.note(self.seed, 1, "radiance [source](evidence.md)")
        self.note(self.link, .99, "[model](model.md)")
        self.note(self.direct, .98)
        self.note(self.peer, .8, "## Definition\nFirst section.\n## Example\nSecond section.")
        self.note("study/graphics/shadows/visibility.md", .9)
        self.note("study/graphics/light/weak.md", .74)
        self.note("study/graphics/private/hidden.md", .99)
        self.note("study/geometry/light/other-domain.md", .99)
        self.note("work/graphics/light/other-brain.md", .99)
        self.note("study/graphics/light/diary.md", .99, kind="diary")
        self.index()
        result = self.query("hybrid")
        self.embed_query.assert_called_once()
        self.assertEqual([hit["page_id"] for hit in result["hits"]], [self.seed])
        self.assertEqual([(n["page_id"], n["direction"]) for n in result["neighbors_1hop"]], [(self.link, "both")])
        self.assertEqual(
            [(r["page_id"], r["relation"], r["similarity"]) for r in result["related_pages"]],
            [(self.peer, "topic", .8), (self.direct, "domain", .98), ("study/graphics/shadows/visibility.md", "domain", .9)],
        )
        self.assertTrue(all(r["via"] == self.seed for r in result["related_pages"]))
        self.assertEqual([n["page_id"] for n in run_read(self.ctx, self.seed, with_neighbors=True)["neighbors_1hop"]],
                         [self.link])
        for budget in (0, 1, 2):
            self.ctx.config["retrieval"]["neighbors_limit"] = budget
            result = self.query()
            self.assertEqual(len(result["neighbors_1hop"]), min(budget, 1))
            self.assertEqual(len(result["related_pages"]), max(0, budget - 1))

    def test_filters_apply_to_suggestions_and_explicit_neighbors(self) -> None:
        self.note(self.seed, 1, "[source](evidence.md)")
        self.note(self.link, .99, tag="other")
        self.note(self.peer, .8)
        self.note(self.direct, .99)
        self.note("study/graphics/light/wrong-type.md", .98, kind="sop")
        self.note("study/graphics/light/draft.md", .98, status="draft")
        self.note("study/graphics/light/missing-tag.md", .98, tag="other")
        self.index()
        result = self.query(domain="study/graphics/light", page_type="note", status="current", tag="graphics")
        self.assertEqual(result["neighbors_1hop"], [])
        self.assertEqual([r["page_id"] for r in result["related_pages"]], [self.peer])
        self.assertEqual(self.query(domain="study/missing")["related_pages"], [])

    def test_standalone_domain_has_no_implicit_topic_and_limits_recommendations(self) -> None:
        self.note(self.direct, .5)
        for i in range(5):
            self.note(f"study/graphics/peer-{i}.md", .45)
        self.note("study/graphics/draft.md", .46, status="draft")
        self.index()
        result = self.query()
        self.assertEqual(
            [(p["page_id"], p["relation"]) for p in result["related_pages"]],
            [(f"study/graphics/peer-{i}.md", "domain") for i in range(3)],
        )

    def test_low_confidence_raw_fts_diary_and_no_index(self) -> None:
        self.note(self.seed, 1, "radiance")
        self.note(self.peer, .99)
        self.note("study/diary/month/first.md", 1, kind="diary")
        self.note("study/diary/month/second.md", .99, kind="diary")
        self.note("@raw/clips/original.md", 1, "radiance")
        self.assertEqual(self.query("auto")["related_pages"], [])
        self.index()
        self.assertEqual(self.query("fts")["related_pages"], [])
        self.assertEqual(self.query("auto", raw_only=True)["related_pages"], [])
        self.assertEqual(execute_query(self.ctx, "???")["related_pages"], [])
        self.embed_query.assert_not_called()
        self.assertEqual(self.query(page_type="timeline")["related_pages"], [])
        self.assertEqual(self.query(page_type="diary")["related_pages"], [])
        self.ctx.config["judge"]["enabled"] = True
        with patch.object(JudgeClient, "judge_batch", side_effect=lambda q, chunks, **kw: (
            {cid: JudgeDecision(cid, .01, .01, .01) for cid, _ in chunks}, {}
        )):
            result = self.query("auto")
            self.assertTrue(result["low_confidence"])
            self.assertEqual(result["related_pages"], [])
        self.embed_query.side_effect = InferenceServiceError("offline")
        self.assertEqual(self.query("auto")["related_pages"], [])

    def test_cli_and_mcp_expose_separate_suggestions(self) -> None:
        self.note(self.seed, .5)
        self.note(self.peer, .4)
        self.note("study/graphics/light/weak.md", .377)
        self.index()
        args = ["query", "radiance", "--mode", "vec", "--no-sync", "--top-k", "1", "--vault", str(self.vault)]
        with contextlib.redirect_stdout(io.StringIO()) as buf:
            self.assertEqual(xpkm.main(args), 0)
        self.assertIn(f"Related (topic, cosine=0.4): {self.peer}", buf.getvalue())
        with contextlib.redirect_stdout(io.StringIO()) as buf:
            self.assertEqual(xpkm.main([*args, "--json"]), 0)
        cli = json.loads(buf.getvalue())
        response = mcp_server.handle_rpc_request({
            "jsonrpc": "2.0", "method": "tools/call", "id": 1,
            "params": {"name": "xpkm_query", "arguments": {
                "query": "radiance", "mode": "vec", "top_k": 1, "no_sync": True,
            }},
        }, cli_vault=str(self.vault))
        mcp = json.loads(response["result"]["content"][0]["text"])
        self.assertEqual(mcp["neighbors_1hop"], [])
        self.assertEqual(mcp["related_pages"], cli["related_pages"])
        self.assertEqual([p["page_id"] for p in mcp["related_pages"]], [self.peer])


if __name__ == "__main__":
    unittest.main()
