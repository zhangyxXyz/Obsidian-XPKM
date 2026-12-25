"""Tests for parser.py, chunker.py, FTS5 special characters, Cross-Plan Contract (b), and 19292 clients mock resilience."""

from __future__ import annotations

import http.server
import json
import math
import socketserver
import tempfile
import threading
import unittest
from pathlib import Path
from typing import Any

from xpkm_core.chunker import check_chunks_invariants, chunk_parsed_page
from xpkm_core.clients import (
    EmbeddingClient,
    JudgeClient,
    dot_f32,
    l2_normalize,
    pack_f32,
    plan_dynamic_batches,
)
from xpkm_core.config import load_xpkm_context
from xpkm_core.ops import run_init
from xpkm_core.parser import gfm_slugify, parse_markdown_page
from xpkm_core.search import SearchFilters, build_fts_match_query, execute_query
from xpkm_core.store import WikiStore, connect_sqlite


class TestParserChunkerAndClients(unittest.TestCase):
    def test_obsidian_heading_fragments_preserve_punctuation_and_spaces(self) -> None:
        doc = (
            "[读写](#标签-READ、WRITE) [空格](#两个%20参数) [逗号](#标签-READ%EF%BC%8CWRITE)\n"
            "#### 标签-READ、WRITE\n#### 标签-READ、WRITE\n#### 两个 参数\n"
        )
        page = parse_markdown_page("study/example.md", doc)
        self.assertEqual([h.anchor for h in page.headings], ["标签-readwrite", "标签-readwrite-1", "两个-参数"])
        self.assertEqual(len(page.links), 3)
        for link in page.links[:2]:
            self.assertIn(link.anchor.lower(), page.anchor_set)
        self.assertNotIn(page.links[2].anchor.lower(), page.anchor_set)
        self.assertNotIn("标签-read-write", page.anchor_set)

    def test_cross_plan_contract_b_obsidian_comments_and_timeline_markers_stripped(self) -> None:
        md = """---
type: timeline
summary: Work timeline
updated: 2026-12-22
---

# 2026-12-22
[timeline95::timeline]

> [!thino] 09:30
> - [ ] Ship XPKM engine %% [id::a1b2c3d4e5f60718] [thinoType::TODO] %%
>   - [x] Write parser %%
multiline hidden hex deadbeefcafebabe
%% visible tail

```python
# Inside fenced code %% [id::keep_in_code] %% and [timeline99::timeline] stay intact
x = "%%not_a_comment%%"
```
"""
        parsed = parse_markdown_page("work/todo-timeline.md", md)
        self.assertEqual(parsed.line_count, len(md.splitlines()))
        self.assertEqual(len(parsed.cleaned_lines), parsed.line_count)

        joined_clean = "\n".join(parsed.cleaned_lines)
        self.assertNotIn("a1b2c3d4e5f60718", joined_clean)
        self.assertNotIn("thinoType::TODO", joined_clean)
        self.assertNotIn("deadbeefcafebabe", joined_clean)
        self.assertNotIn("[timeline95::timeline]", joined_clean)
        self.assertIn("visible tail", joined_clean)
        # Fenced code block contents must NOT be mangled!
        self.assertIn("keep_in_code", joined_clean)
        self.assertIn("[timeline99::timeline]", joined_clean)

        chunks = chunk_parsed_page(parsed, target_chars=400, max_chars=1400)
        self.assertTrue(check_chunks_invariants(chunks, max_chars=1400))
        all_ctx = "\n".join(c.contextual_text for c in chunks)
        self.assertNotIn("a1b2c3d4e5f60718", all_ctx)

    def test_gfm_heading_anchors_and_duplicate_suffixes(self) -> None:
        self.assertEqual(
            gfm_slugify("5. （可选）在全局 `AGENTS.md` 中追加极简提示"),
            "5-可选在全局-agentsmd-中追加极简提示",
        )
        self.assertEqual(gfm_slugify("Cloudflare 配置与实际流量"), "cloudflare-配置与实际流量")
        self.assertEqual(gfm_slugify("DDNS 更新职责"), "ddns-更新职责")

        doc = "# Overview\n## Setup\nText\n## Setup\nMore\n## Setup\n```bash\n# Not a heading\n```\n"
        parsed = parse_markdown_page("sop/test.md", doc)
        self.assertEqual([h.anchor for h in parsed.headings], ["overview", "setup", "setup-1", "setup-2"])

    def test_chunker_protects_tables_repeats_headers_and_caps_length(self) -> None:
        rows = ["| Service | Host | Port |", "|---|---|---:|"]
        for i in range(45):
            rows.append(f"| svc-{i:02d} | 172.29.40.{i} | {8000 + i} |")
        huge_line = "X" * 3000
        md = "---\nsummary: Big service table\nupdated: 2026-12-01\n---\n# Inventory\n\n" + "\n".join(rows) + f"\n\n## Long\n{huge_line}\n"
        parsed = parse_markdown_page("infra/home-lab/table.md", md)
        chunks = chunk_parsed_page(parsed, target_chars=500, max_chars=1000, repeat_table_header=True)
        self.assertTrue(check_chunks_invariants(chunks, max_chars=1000))

        table_chunks = [c for c in chunks if "svc-" in c.body_text]
        self.assertGreaterEqual(len(table_chunks), 2)
        # Every continuation table chunk must repeat the 2-line Markdown table header!
        for tc in table_chunks:
            self.assertTrue(tc.body_text.startswith("| Service | Host | Port |\n|---|---|---:|"))
            self.assertIn("[File: infra/home-lab/table.md | Section: Inventory", tc.contextual_text)

    def test_fts5_special_characters_never_syntax_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            run_init(vault)
            (vault / "infra" / "llm.md").write_text(
                "# LLM Server\nRun `llama-server --fit-target 512 -ub 4096` on `172.29.40.42:443`.\n计算宿主机承载容器。\n",
                encoding="utf-8",
            )
            ctx = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            WikiStore(ctx).sync_index(incremental=False, compute_embeddings=False)

            # Verify CJK phrase quoting produces `"计 算 宿 主 机"`
            fts_q = build_fts_match_query("计算宿主机")
            self.assertIn('"计 算 宿 主 机"', fts_q)

            hostile_queries = [
                "--fit-target 512",
                "172.29.40.42:443",
                'AND OR NOT NEAR () * + : "unclosed',
                "--- ::: ??? !!!",
                "'); DROP TABLE pages; --",
                "计算宿主机 172.29.40.42:443 --fit-target",
                "",
                "   ",
            ]
            for q in hostile_queries:
                res = execute_query(ctx, q, SearchFilters(mode="fts", no_sync=True))
                self.assertTrue(res["ok"], f"Query failed on {q!r}")

            r_flag = execute_query(ctx, "--fit-target 512", SearchFilters(mode="fts", no_sync=True))
            self.assertEqual(r_flag["hits"][0]["page_id"], "infra/llm.md")
            r_ip = execute_query(ctx, "172.29.40.42:443", SearchFilters(mode="fts", no_sync=True))
            self.assertEqual(r_ip["hits"][0]["page_id"], "infra/llm.md")

    def test_clients_dynamic_batching_binary_split_l2_and_judge_degradation(self) -> None:
        # 1. L2 normalization & NaN/Inf rejection
        v = l2_normalize([3.0, 4.0])
        self.assertAlmostEqual(v[0], 0.6, places=6)
        self.assertAlmostEqual(v[1], 0.8, places=6)
        self.assertAlmostEqual(dot_f32(v, pack_f32(v), 2), 1.0, places=6)
        with self.assertRaises(ValueError):
            l2_normalize([1.0, float("nan")])
        with self.assertRaises(ValueError):
            l2_normalize([0.0, 0.0])

        # 2. Dynamic batch budget planning (`max_batch_items=8, max_batch_chars=3200`)
        batches = plan_dynamic_batches(["a" * 1200, "b" * 1200, "c" * 1200], max_batch_items=8, max_batch_chars=3200)
        self.assertEqual([len(b) for b in batches], [2, 1])

        # 3. Mock HTTP server testing binary-split on batch>1 HTTP 400, Instruct prefix, and d3-nano min_success_ratio
        seen_embed_inputs: list[list[str]] = []
        judge_mode = {"fail_ratio": False}

        class _Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A003
                return

            def do_GET(self) -> None:  # noqa: N802
                if self.path == "/v1/models":
                    body = json.dumps({"data": [{"id": "qwen3-embedding-4b"}, {"id": "d3-nano"}]}).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(body)

            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                if self.path == "/v1/embeddings":
                    inp = payload["input"]
                    seen_embed_inputs.append(inp)
                    # Simulate `-ub 4096` HTTP 500 when batch size > 1!
                    if len(inp) > 1:
                        self.send_response(500)
                        self.end_headers()
                        self.wfile.write(b'{"error":"batch exceeds ubatch"}')
                        return
                    data = [{"index": 0, "embedding": [1.0, 0.0, 0.0, 0.0]}]
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(json.dumps({"data": data}).encode("utf-8"))
                elif self.path == "/v1/systemone":
                    # Verify `"questions"` + `"criteria"` contract!
                    assert "questions" in payload
                    assert "criteria" in payload["questions"]["fit"]
                    st = payload["state"]
                    if judge_mode["fail_ratio"] and "FAIL_ME" in st:
                        self.send_response(500)
                        self.end_headers()
                        self.wfile.write(b'{"error":"timeout"}')
                        return
                    ans = {
                        "answers": {
                            "rel": {"type": "noul", "noul": 0.85},
                            "fit": {"type": "score", "score": 1.80},
                        }
                    }
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(json.dumps(ans).encode("utf-8"))

        with socketserver.TCPServer(("127.0.0.1", 0), _Handler) as httpd:
            port = httpd.server_address[1]
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            base_url = f"http://127.0.0.1:{port}"

            emb_client = EmbeddingClient(
                {
                    "embedding": {
                        "enabled": True,
                        "base_url": base_url,
                        "model": "qwen3-embedding-4b",
                        "dimensions": 4,
                        "max_batch_items": 8,
                        "max_batch_chars": 3200,
                    }
                }
            )
            blobs = emb_client.embed_documents(["doc one", "doc two", "doc three"])
            self.assertEqual(len(blobs), 3)
            # Documents must NOT start with `Instruct:`, whereas query MUST start with `Instruct:`!
            self.assertFalse(seen_embed_inputs[0][0].startswith("Instruct:"))
            q_vec = emb_client.embed_query("how to deploy")
            self.assertTrue(seen_embed_inputs[-1][0].startswith("Instruct:"))
            self.assertTrue(math.isclose(sum(x * x for x in q_vec), 1.0, rel_tol=1e-5))

            # JudgeClient fallback URL failover + min_success_ratio (< 0.5 returns None)
            judge_client = JudgeClient(
                {
                    "judge": {
                        "enabled": True,
                        "base_url": "http://127.0.0.1:1",  # unreachable primary!
                        "fallback_urls": [base_url],       # live fallback!
                        "model": "d3-nano",
                        "min_success_ratio": 0.5,
                    }
                }
            )
            decs, meta = judge_client.judge_batch("q", [("c1", "good"), ("c2", "good")])
            self.assertIsNotNone(decs)
            self.assertEqual(meta["endpoint"], base_url)

            judge_mode["fail_ratio"] = True
            decs_fail, meta_fail = judge_client.judge_batch(
                "q", [("c1", "good"), ("c2", "FAIL_ME"), ("c3", "FAIL_ME"), ("c4", "FAIL_ME")]
            )
            self.assertIsNone(decs_fail)
            self.assertIn("below_0.5", str(meta_fail["fallback_reason"]))
            httpd.shutdown()
            t.join(timeout=2.0)

    def test_deprecated_page_raw_confidence_not_falsely_marked_low_confidence(self) -> None:
        """Section 6.3: `low_confidence` must be evaluated on raw `d3-nano` noul/score BEFORE `status` multiplier!"""
        class _DepJudgeHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A003
                return

            def do_GET(self) -> None:  # noqa: N802
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"data":[{"id":"qwen3-embedding-4b"},{"id":"d3-nano"}]}')

            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                if self.path == "/v1/embeddings":
                    items = [{"index": idx, "embedding": [1.0, 0.0, 0.0, 0.0]} for idx in range(len(payload["input"]))]
                    self.wfile.write(json.dumps({"data": items}).encode("utf-8"))
                else:
                    # Raw noul=0.20 (>= 0.15) & score=0.85 (>= 0.80): after 0.65x deprecated mult it'd drop if misordered!
                    self.wfile.write(b'{"answers":{"rel":{"noul":0.20},"fit":{"score":0.85}}}')

        with socketserver.TCPServer(("127.0.0.1", 0), _DepJudgeHandler) as httpd:
            port = httpd.server_address[1]
            srv_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            srv_thread.start()
            try:
                with tempfile.TemporaryDirectory() as tmp:
                    vault = Path(tmp)
                    run_init(vault)
                    (vault / "@local" / "config.yaml").write_text(
                        f'embedding:\n  base_url: "http://127.0.0.1:{port}"\n  dimensions: 4\n'
                        f'judge:\n  base_url: "http://127.0.0.1:{port}"\n',
                        encoding="utf-8",
                    )
                    (vault / "infra" / "legacy-vpn.md").write_text(
                        "---\nstatus: deprecated\nupdated: 2026-12-10\n---\n# Legacy VPN\nOld OpenVPN gateway config.\n",
                        encoding="utf-8",
                    )
                    ctx = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
                    WikiStore(ctx).sync_index(incremental=False, compute_embeddings=True)
                    res = execute_query(ctx, "Old OpenVPN gateway", SearchFilters(mode="auto", no_sync=True))
                    self.assertEqual(res["mode"], "hybrid+d3-nano")
                    self.assertFalse(res["low_confidence"])
                    self.assertTrue(any("deprecated" in w for w in res["warnings"]))
            finally:
                httpd.shutdown()
                srv_thread.join(timeout=2.0)


if __name__ == "__main__":
    unittest.main()
