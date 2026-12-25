"""End-to-end profile selection with disposable vaults and no network access."""

import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from xpkm_core.clients import EmbeddingClient, InferenceServiceError, JudgeClient
from xpkm_core.config import load_xpkm_context
from xpkm_core.model_profile import apply_model_profile
from xpkm_core.ops import run_doctor, run_init, run_status
from xpkm_core.safety import ConfigOrArgError, LockOrDependencyError
from xpkm_core.search import SearchFilters, execute_query
from xpkm_core.store import WikiStore


class TestModelProfile(unittest.TestCase):
    remote = dict(mode="remote", base_url="https://models.example.org/api/v1/",
                  embedding_model="example-embedding", embedding_dim=2)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.profile = self.root / "@local/models.json"
        run_init(self.root)
        self.local = self.root / "@local/config.yaml"
        self.local.write_text(
            'vault:\n  blocked_paths: ["life"]\n'
            'embedding:\n  base_url: https://previous.example.org\n  api_key: previous-secret\n'
            'judge:\n  base_url: https://judge.example.org\n  api_key: previous-judge\n'
            '  fallback_urls: ["https://backup.example.org"]\n', encoding="utf-8")
        # Disable real HTTP, including the loopback proxy bypass.
        transport = patch("urllib.request.OpenerDirector.open", side_effect=AssertionError("unexpected HTTP"))
        self.http = transport.start()
        self.addCleanup(transport.stop)
        desktop = patch("xpkm_core.ops.discover", return_value=None)
        desktop.start()
        self.addCleanup(desktop.stop)
        env = patch.dict(os.environ, {
            "XPKM_EMBEDDING_API_KEY": "old-embedding", "XPKM_JUDGE_API_KEY": "old-judge",
            "XPKM_API_KEY": "old-generic", "OPENAI_API_KEY": "old-general",
            "XPKM_LOCAL_EMBEDDING_API_KEY": "", "XPKM_LOCAL_JUDGE_API_KEY": "",
            "XPKM_REMOTE_EMBEDDING_API_KEY": "", "XPKM_REMOTE_JUDGE_API_KEY": "",
        })
        env.start()
        self.addCleanup(env.stop)

    def context(self, data=None, **kwargs):
        if data is not None:
            self.profile.write_text(json.dumps(data), encoding="utf-8")
        return load_xpkm_context(cli_vault=self.root, env={}, **kwargs)

    def test_config_restores_original_yaml_and_keeps_privacy(self):
        before = self.local.read_bytes()
        default = self.context()
        self.assertEqual(default.config["model_mode"], "config")
        self.assertEqual(EmbeddingClient(default.config).api_key, "previous-secret")
        self.assertEqual(self.context(self.remote).blocked_prefixes, ["life"])
        self.assertEqual(self.context({"mode": "config"}).config, default.config)
        self.assertEqual(self.local.read_bytes(), before)

    def test_offline_prevents_probes_index_and_query_inference(self):
        ctx = self.context({"mode": "offline"})
        self.assertEqual(run_status(ctx)["model_mode"], "offline")
        with patch("xpkm_core.ops.probe_models_endpoint", side_effect=AssertionError), \
             patch.object(EmbeddingClient, "embed_documents", side_effect=AssertionError), \
             patch.object(EmbeddingClient, "embed_query", side_effect=AssertionError):
            self.assertTrue(run_doctor(ctx)["ok"])
            result = WikiStore(ctx).sync_index(compute_embeddings=True)
            self.assertEqual(result["embedded_chunks"], 0)
            self.assertGreater(result["pending_vectors"], 0)
            query = execute_query(ctx, "知识库")
            self.assertTrue(query["hits"])
            self.assertEqual(query["navigation"]["strategy"], "fts5+tree")
            with self.assertRaises(LockOrDependencyError):
                execute_query(ctx, "知识库", SearchFilters(mode="vec"))
            with self.assertRaises(LockOrDependencyError):
                WikiStore(ctx).sync_index(force_embed=True)
        with self.assertRaises(InferenceServiceError):
            EmbeddingClient(ctx.config).embed_query("example")
        with self.assertRaises(InferenceServiceError):
            JudgeClient(ctx.config).judge_one("example", "sample", "test")
        self.assertFalse(EmbeddingClient(ctx.config).unload())
        self.http.assert_not_called()

    def test_changing_database_directory_does_not_replace_vault_profile(self):
        other = self.root / "@local/alternate"
        other.mkdir()
        (other / "models.json").write_text(json.dumps(self.remote), encoding="utf-8")
        ctx = self.context({"mode": "offline"}, cli_local_dir=other)
        self.assertFalse(ctx.config["embedding"]["enabled"])
        self.assertFalse(ctx.config["judge"]["enabled"])
        self.assertIn("life", ctx.blocked_prefixes)

    def test_rejects_invalid_urls_and_secret_or_policy_fields(self):
        for url in ("http://models.example.org", "https://localhost", "https://[::1]",
                    "https://user:pass@models.example.org", "https://models.example.org?key=value",
                    "https://models.example.org#fragment", "https://models.example.org:65536",
                    "https://models.example.org/v1/embeddings"):
            with self.subTest(url=url), self.assertRaises(ConfigOrArgError):
                apply_model_profile(dict(self.remote, base_url=url), {})
        for invalid in ({"mode": "local"}, {"mode": "unknown"}, {"api_key": "no"},
                        {"vault": {"blocked_paths": []}}, {"embedding_dim": True},
                        {"embedding_dim": 0}, {"embedding_model": ""}, {"judge_model": " "}):
            with self.subTest(invalid=invalid), self.assertRaises(ConfigOrArgError):
                apply_model_profile({**self.remote, **invalid}, {})
        self.profile.write_text("{", encoding="utf-8")
        with self.assertRaises(ConfigOrArgError):
            self.context()
        self.assertEqual(self.context(skip_model_profile=True).blocked_prefixes, ["life"])

    def test_local_and_remote_credentials_do_not_cross_over(self):
        local = dict(self.remote, mode="local", base_url="http://127.0.0.1:19292", judge_model="d3-nano")
        for profile in (self.remote, local):
            cfg = self.context(profile).config
            self.assertEqual(EmbeddingClient(cfg).api_key, "")
            self.assertEqual(JudgeClient(cfg).api_key, "")
            self.assertEqual(JudgeClient(cfg).endpoints(), [profile["base_url"].rstrip("/")])
        with patch.dict(os.environ, {"XPKM_LOCAL_EMBEDDING_API_KEY": "only-local",
                                     "XPKM_REMOTE_JUDGE_API_KEY": "only-remote"}):
            local_cfg = self.context(local).config
            remote_cfg = self.context(self.remote).config
            self.assertEqual(EmbeddingClient(local_cfg).api_key, "only-local")
            self.assertEqual(EmbeddingClient(remote_cfg).api_key, "")
            self.assertEqual(JudgeClient(local_cfg).api_key, "")
            self.assertFalse(JudgeClient(remote_cfg).enabled)
            self.assertTrue(JudgeClient(local_cfg).enabled)

    def test_remote_request_uses_dedicated_headers_and_checks_vector_size(self):
        ctx = self.context(dict(self.remote, judge_model="example-rerank"))
        self.http.side_effect = [
            io.BytesIO(b'{"data":[{"index":0,"embedding":[3,4]}]}'),
            io.BytesIO(b'{"results":[{"relevance_score":0.9}]}'),
            io.BytesIO(b'{"data":[{"index":0,"embedding":[1]}]}'),
        ]
        with patch.dict(os.environ, {"XPKM_REMOTE_EMBEDDING_API_KEY": "vector-only",
                                     "XPKM_REMOTE_JUDGE_API_KEY": "rank-only"}):
            client = EmbeddingClient(ctx.config)
            x, y = client.embed_query("lighting")
            self.assertAlmostEqual(x, 0.6)
            self.assertAlmostEqual(y, 0.8)
            self.assertFalse(client.unload())
            JudgeClient(ctx.config).judge_one("lighting", "example", "sample")
            with self.assertRaisesRegex(InferenceServiceError, "dimension mismatch"):
                client.embed_query("other")
            report = json.dumps(run_doctor(ctx, offline=True))
            self.assertNotIn("vector-only", report)
            self.assertNotIn("rank-only", report)
        embed, judge, _ = (call.args[0] for call in self.http.call_args_list)
        self.assertEqual(embed.full_url, self.remote["base_url"] + "embeddings")
        self.assertEqual(embed.get_header("Authorization"), "Bearer vector-only")
        self.assertEqual(json.loads(embed.data), {"model": "example-embedding", "input": ["lighting"]})
        self.assertEqual(judge.full_url, self.remote["base_url"] + "rerank")
        self.assertEqual(judge.get_header("Authorization"), "Bearer rank-only")
        self.assertEqual(json.loads(judge.data)["model"], "example-rerank")

    def test_remote_doctor_only_probes_enabled_model_and_hides_key(self):
        ctx = self.context(self.remote)
        self.http.side_effect = [io.BytesIO(b'{"data":[{"id":"example-embedding"}]}')]
        with patch.dict(os.environ, {"XPKM_REMOTE_EMBEDDING_API_KEY": "probe-secret"}):
            report = run_doctor(ctx)
        self.assertTrue(report["ok"])
        self.assertNotIn("probe-secret", json.dumps(report))
        self.http.assert_called_once()
        req = self.http.call_args.args[0]
        self.assertEqual(req.full_url, self.remote["base_url"] + "models")
        self.assertEqual(req.get_method(), "GET")
        self.assertIsNone(req.data)
        self.assertEqual(req.get_header("Authorization"), "Bearer probe-secret")
