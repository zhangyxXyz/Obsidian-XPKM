"""Tests for YAML parsing, vault selection, config merging, and aliases."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from xpkm_core.clients import build_v1_endpoint_url, resolve_inference_api_key
from xpkm_core.config import deep_merge, load_xpkm_context, resolve_vault_root
from xpkm_core.safety import EXIT_USAGE_OR_CONFIG, ConfigOrArgError
from xpkm_core.yaml_lite import YamlParseError, dump_yaml_lite, load_yaml, parse_yaml_lite


class TestYamlLiteAndConfig(unittest.TestCase):
    def test_yaml_lite_matches_shared_config_and_flow_constructs(self) -> None:
        cfg_path = Path(__file__).resolve().parent.parent / "@config" / "config.yaml"
        raw = cfg_path.read_text(encoding="utf-8")
        parsed_builtin = parse_yaml_lite(raw)
        parsed_auto = load_yaml(raw)
        self.assertEqual(parsed_builtin, parsed_auto)
        self.assertEqual(parsed_builtin["embedding"]["dimensions"], 2560)
        self.assertEqual(parsed_builtin["embedding"]["max_batch_items"], 8)
        self.assertEqual(parsed_builtin["judge"]["min_success_ratio"], 0.5)

        # Flow mapping + inline comments + quoted hash tags + multiline block lists + block scalars
        sample = """---
vault: { blocked_paths: ["life", "infra/home-lab"], layout_mode: "strict" }
tags:
  - "#todo"
  - '#工作日志' # trailing comment
updated: 2026-12-22
description: >-
  First line
  second line
literal_note: |-
  line A
  line B
items:
  - name: alpha
    port: 8080
  - name: beta
    port: 9090
...
"""
        res = parse_yaml_lite(sample)
        self.assertEqual(res["vault"]["blocked_paths"], ["life", "infra/home-lab"])
        self.assertEqual(res["vault"]["layout_mode"], "strict")
        self.assertEqual(res["tags"], ["#todo", "#工作日志"])
        self.assertEqual(res["updated"], "2026-12-22")
        self.assertEqual(res["description"], "First line second line")
        self.assertEqual(res["literal_note"], "line A\nline B")
        self.assertEqual(res["items"][1]["port"], 9090)

        roundtrip = parse_yaml_lite(dump_yaml_lite(res))
        self.assertEqual(roundtrip["vault"]["blocked_paths"], ["life", "infra/home-lab"])
        self.assertEqual(roundtrip["tags"], ["#todo", "#工作日志"])

    def test_yaml_lite_rejects_corrupt_syntax(self) -> None:
        with self.assertRaises(YamlParseError):
            parse_yaml_lite('vault:\n  blocked_paths: ["unclosed\n')
        with self.assertRaises(YamlParseError):
            parse_yaml_lite("vault:\n\tblocked_paths: []\n")

    def test_vault_flag_then_default_file_then_enclosing_vault(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp).resolve()
            explicit, default, enclosing = base / "explicit", base / "default", base / "enclosing"
            explicit.mkdir()
            (default / "@config").mkdir(parents=True)
            (default / "@config/config.yaml").touch()
            (enclosing / "@config").mkdir(parents=True)
            (enclosing / "@config/config.yaml").touch()
            script = enclosing / "setup/tools/xpkm/xpkm.py"
            script.parent.mkdir(parents=True)
            script.touch()
            root = base / ".config/xpkm/root"
            root.parent.mkdir(parents=True)
            root.write_text(str(default), encoding="utf-8-sig")
            wrong = {"XPKM_ROOT": str(explicit), "XCONTEXT_ROOT": str(explicit)}
            with patch.dict(os.environ, wrong), patch.object(Path, "home", return_value=base):
                self.assertEqual(resolve_vault_root(cli_vault=explicit), (explicit, "cli:--vault"))
                self.assertEqual(resolve_vault_root(env=wrong, script_path=script), (default, f"file:{root}"))
                self.assertEqual(resolve_vault_root(script_path=script, allow_desktop_fallback=False)[0], enclosing)
                root.unlink()
                self.assertEqual(resolve_vault_root(script_path=script), (enclosing, f"upward:{script}"))
                (enclosing / "INDEX.md").touch()
                self.assertEqual(resolve_vault_root(script_path=enclosing / "other.py")[0], enclosing)
                with self.assertRaises(ConfigOrArgError) as cm:
                    resolve_vault_root(script_path=base / "missing.py")
                self.assertEqual(cm.exception.exit_code, EXIT_USAGE_OR_CONFIG)

    def test_invalid_default_never_switches_to_another_vault(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            root = base / ".config/xpkm/root"
            root.parent.mkdir(parents=True)
            root.write_text(str(base), encoding="utf-8")
            for bad_arg in ["", "  ", base / "missing"]:
                with self.assertRaises(ConfigOrArgError):
                    resolve_vault_root(cli_vault=bad_arg, home_dir=base)
            bad_files = [b"", b"\xff", b"bad\x00path", b".", b"$XPKM_ROOT", b"%XPKM_ROOT%",
                         str(base).encode(), str(base / "missing").encode(), f"{base}\n{base}".encode()]
            for bad in bad_files:
                root.write_bytes(bad)
                with (patch.dict(os.environ, XPKM_ROOT=str(base)),
                      patch("xpkm_core.config._discover_vault_upward") as discover,
                      self.assertRaises(ConfigOrArgError)):
                    resolve_vault_root(home_dir=base)
                discover.assert_not_called()

    def test_cli_and_mcp_ignore_stale_vault_environment(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp).resolve()
            tools = Path(__file__).resolve().parents[1]
            default, explicit, stale = base / "default", base / "other", base / "stale"
            for vault in (default, explicit, stale):
                (vault / "@config").mkdir(parents=True)
                (vault / "@config/config.yaml").touch()
            root = base / ".config/xpkm/root"
            root.parent.mkdir(parents=True)
            root.write_text(str(default), encoding="utf-8")
            (stale / "@config/config.yaml").write_text("vault:\n  blocked_paths: [unrelated]\n", encoding="utf-8")
            env = dict(os.environ, HOME=str(base), USERPROFILE=str(base), XPKM_ROOT=str(stale),
                       XPKM_LOCAL_DIR=str(stale / "@local"), XPKM_CONFIG_DIR=str(stale / "@config"), PYTHONUTF8="1")
            rpc = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "xpkm_status"}})
            for args, expected in [([], default), ([f"--vault={explicit}"], explicit)]:
                cli = subprocess.run([sys.executable, "-B", tools / "xpkm.py", *args, "status", "--json"],
                                     env=env, capture_output=True, check=True, timeout=30)
                mcp = subprocess.run([sys.executable, "-B", tools / "mcp_server.py", *args], env=env,
                                     input=(rpc + "\n").encode(), capture_output=True, check=True, timeout=30)
                result = json.loads(mcp.stdout)["result"]
                for status in (json.loads(cli.stdout), json.loads(result["content"][0]["text"])):
                    self.assertEqual(status["vault_root"], str(expected))
                    self.assertEqual(status["blocked_paths"], [])
                    self.assertEqual(Path(status["db_path"]).parent, expected / "@local")

    def test_deep_merge_fail_closed_local_config_and_aliases_merge(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            (vault / "@config").mkdir()
            (vault / "@local").mkdir()
            (vault / "@config" / "config.yaml").write_text(
                "vault:\n  layout_mode: compat\n  blocked_paths:\n    - work\njudge:\n  top_k_out: 6\n",
                encoding="utf-8",
            )
            (vault / "@local" / "config.yaml").write_text(
                'vault:\n  blocked_paths: ["life", "Infra/Home-Lab/"]\njudge:\n  top_k_out: 4\n',
                encoding="utf-8",
            )
            (vault / "@config" / "aliases.yaml").write_text("nsc:\n  - hypervisor\n", encoding="utf-8")
            (vault / "@local" / "aliases.yaml").write_text("nsc:\n  - 宿主机\nsecret_proj:\n  - codename-x\n", encoding="utf-8")

            ctx = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            # List field `blocked_paths` overrides cleanly rather than concatenating `work`
            self.assertEqual(ctx.blocked_prefixes, ["life", "Infra/Home-Lab"])
            self.assertEqual(ctx.config["vault"]["layout_mode"], "compat")
            self.assertEqual(ctx.config["judge"]["top_k_out"], 4)
            self.assertIn("宿主机", ctx.alias_lookup["hypervisor"])
            self.assertIn("codename-x", ctx.alias_lookup["secret_proj"])

            # Fail-Closed: corrupt `@local/config.yaml` MUST raise ConfigOrArgError (exit 2)
            (vault / "@local" / "config.yaml").write_text('vault: { blocked_paths: ["unclosed }\n', encoding="utf-8")
            with self.assertRaises(ConfigOrArgError):
                load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

    def test_inference_api_key_local_isolation_and_v1_url_normalization(self) -> None:
        self.assertEqual(
            build_v1_endpoint_url("http://127.0.0.1:19292/", "/v1/embeddings"),
            "http://127.0.0.1:19292/v1/embeddings",
        )
        self.assertEqual(
            build_v1_endpoint_url("https://api.openai.com/v1", "v1/rerank"),
            "https://api.openai.com/v1/rerank",
        )
        self.assertEqual(
            resolve_inference_api_key({"api_key": "sk-local-123"}, "XPKM_EMBEDDING_API_KEY", {}),
            "sk-local-123",
        )
        self.assertEqual(
            resolve_inference_api_key(
                {"api_key_env": "CUSTOM_SK"},
                "XPKM_EMBEDDING_API_KEY",
                {"CUSTOM_SK": "sk-from-env"},
            ),
            "sk-from-env",
        )

        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            (vault / "@config").mkdir()
            (vault / "@local").mkdir()
            # Literal api_key in shared `@config/config.yaml` MUST be refused!
            (vault / "@config" / "config.yaml").write_text(
                "embedding:\n  base_url: http://127.0.0.1:19292\n  api_key: sk-leaked-shared\n",
                encoding="utf-8",
            )
            with self.assertRaises(ConfigOrArgError):
                load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

            # Moving api_key + remote base_url into `@local/config.yaml` succeeds cleanly
            (vault / "@config" / "config.yaml").write_text(
                "embedding:\n  model: qwen3-embedding-4b\njudge:\n  model: d3-nano\n",
                encoding="utf-8",
            )
            (vault / "@local" / "config.yaml").write_text(
                "embedding:\n  base_url: https://api.siliconflow.cn/v1\n  api_key: sk-machine-local\n"
                "judge:\n  base_url: https://api.siliconflow.cn/v1\n  api_key: sk-judge-local\n  protocol: rerank\n",
                encoding="utf-8",
            )
            ctx = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            self.assertEqual(ctx.config["embedding"]["api_key"], "sk-machine-local")
            self.assertEqual(ctx.config["judge"]["protocol"], "rerank")


if __name__ == "__main__":
    unittest.main()
