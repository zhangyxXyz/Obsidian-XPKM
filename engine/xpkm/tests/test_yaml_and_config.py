"""Tests for yaml_lite.py (PyYAML + zero-dep fallback), 4-step XPKM_ROOT resolution, deep config merge, and aliases."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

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

    def test_4step_root_resolution_and_no_xcontext_root_compat(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            v_cli = base / "v_cli"
            v_env = base / "v_env"
            v_home = base / "v_home"
            v_up = base / "v_up"
            for p in (v_cli, v_env, v_home, v_up):
                p.mkdir()

            # Step 4 setup: `<v_up>/setup/tools/xpkm/xpkm.py` + `@INDEX.md` + `@config/config.yaml`
            (v_up / "@INDEX.md").write_text("# Index\n", encoding="utf-8")
            (v_up / "@config").mkdir()
            (v_up / "@config" / "config.yaml").write_text("schema_version: 1\n", encoding="utf-8")
            fake_script = v_up / "setup" / "tools" / "xpkm" / "xpkm.py"
            fake_script.parent.mkdir(parents=True)
            fake_script.write_text("# stub\n", encoding="utf-8")

            # Fake home desktop fallback `~/.config/xpkm/root`
            fake_home = base / "home"
            (fake_home / ".config" / "xpkm").mkdir(parents=True)
            (fake_home / ".config" / "xpkm" / "root").write_text(str(v_home) + "\n", encoding="utf-8")

            # 1. CLI `--vault` beats everything
            r1, s1 = resolve_vault_root(
                cli_vault=v_cli,
                env={"XPKM_ROOT": str(v_env)},
                script_path=fake_script,
                allow_desktop_fallback=False,
            )
            self.assertEqual(r1, v_cli.resolve())
            self.assertEqual(s1, "cli:--vault")

            # 2. Process env `XPKM_ROOT` beats desktop & upward
            r2, s2 = resolve_vault_root(
                cli_vault=None,
                env={"XPKM_ROOT": str(v_env)},
                script_path=fake_script,
                allow_desktop_fallback=False,
            )
            self.assertEqual(r2, v_env.resolve())
            self.assertEqual(s2, "env:XPKM_ROOT")

            # Legacy `XCONTEXT_ROOT` is intentionally ignored!
            r4, s4 = resolve_vault_root(
                cli_vault=None,
                env={"XCONTEXT_ROOT": str(v_env)},
                script_path=fake_script,
                allow_desktop_fallback=False,
            )
            self.assertEqual(r4, v_up.resolve())
            self.assertTrue(s4.startswith("upward:"))

            (v_up / "@INDEX.md").rename(v_up / "INDEX.md")
            legacy, _ = resolve_vault_root(
                cli_vault=None, env={}, script_path=fake_script, allow_desktop_fallback=False
            )
            self.assertEqual(legacy, v_up.resolve())

            # 3. Desktop file fallback (`~/.config/xpkm/root`) when no env set (if winreg XPKM_ROOT unset)
            if os.name != "nt":  # pragma: no cover
                r3, s3 = resolve_vault_root(
                    cli_vault=None,
                    env={},
                    script_path=base / "isolated" / "xpkm.py",
                    allow_desktop_fallback=True,
                    home_dir=fake_home,
                )
                self.assertEqual(r3, v_home.resolve())
                self.assertTrue(s3.startswith("file:"))

            # 5. All miss -> raises ConfigOrArgError (exit code 2) without creating directory
            missing_script = base / "nowhere" / "xpkm.py"
            with self.assertRaises(ConfigOrArgError) as cm:
                resolve_vault_root(
                    cli_vault=None,
                    env={},
                    script_path=missing_script,
                    allow_desktop_fallback=False,
                )
            self.assertEqual(cm.exception.exit_code, EXIT_USAGE_OR_CONFIG)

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
