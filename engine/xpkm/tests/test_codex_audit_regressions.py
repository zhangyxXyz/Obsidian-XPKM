"""Adversarial regression tests verifying fixes for all 31 Cospan Codex audit findings."""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

import mcp_server
import xpkm
from xpkm_core.chunker import check_chunks_invariants, chunk_parsed_page
from xpkm_core.clipper import run_clip, scrub_source_url
from xpkm_core.config import load_xpkm_context
from xpkm_core.fix import apply_mechanical_fixes_to_text
from xpkm_core.lint import run_lint
from xpkm_core.migrator import run_migrate
from xpkm_core.ops import run_doctor, run_home, run_init, run_read, run_rename, run_status
from xpkm_core.parser import SlugTracker, parse_markdown_page
from xpkm_core.safety import (
    EXIT_BLOCKED_PATH,
    EXIT_CHECK_FAILED,
    EXIT_LOCK_OR_DEP,
    EXIT_USAGE_OR_CONFIG,
    BlockedPathError,
    ConfigOrArgError,
    LockOrDependencyError,
)
from xpkm_core.search import SearchFilters, execute_query
from xpkm_core.store import WikiStore, connect_sqlite
from xpkm_core.yaml_lite import YamlParseError, dump_yaml, load_yaml


def _try_create_dir_link(link_path: Path, target_dir: Path) -> bool:
    try:
        os.symlink(str(target_dir), str(link_path), target_is_directory=True)
        return True
    except OSError:
        if os.name == "nt":
            res = subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(link_path), str(target_dir)],
                capture_output=True,
                text=True,
            )
            return res.returncode == 0 and link_path.exists()
        return False


def _run_cli(args: list[str]) -> int:
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        return xpkm.main(args)


class TestCodexAuditRegressions(unittest.TestCase):
    def test_yaml_duplicate_keys_and_yaml12_boolean_parity(self) -> None:
        # Both PyYAML and yaml_lite must keep `yes`/`no` as strings and reject duplicate keys!
        y_bool = "flag_yes: yes\nflag_true: true\n"
        self.assertEqual(load_yaml(y_bool, force_builtin=False), {"flag_yes": "yes", "flag_true": True})
        self.assertEqual(load_yaml(y_bool, force_builtin=True), {"flag_yes": "yes", "flag_true": True})

        dup_yaml = 'vault:\n  blocked_paths: ["life"]\n  blocked_paths: []\n'
        with self.assertRaises(YamlParseError):
            load_yaml(dup_yaml, force_builtin=False)
        with self.assertRaises(YamlParseError):
            load_yaml(dup_yaml, force_builtin=True)

    def test_fail_closed_blocked_paths_null_blank_nonfile_and_local_dir_union(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            vault = base / "vault"
            alt_local = base / "alt_local"
            run_init(vault)
            alt_local.mkdir()

            # 1. `blocked_paths: null` or `[""]` must fail closed!
            (vault / "@local" / "config.yaml").write_text("vault:\n  blocked_paths: null\n", encoding="utf-8")
            with self.assertRaises(ConfigOrArgError):
                load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

            (vault / "@local" / "config.yaml").write_text('vault:\n  blocked_paths: [""]\n', encoding="utf-8")
            with self.assertRaises(ConfigOrArgError):
                load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

            # 2. Directory masquerading as `@local/config.yaml` must fail closed!
            (vault / "@local" / "config.yaml").unlink()
            (vault / "@local" / "config.yaml").mkdir()
            with self.assertRaises(ConfigOrArgError):
                load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            (vault / "@local" / "config.yaml").rmdir()

            # 3. `--local-dir` override MUST STILL honor `<vault>/@local/config.yaml` blocked_paths!
            (vault / "@local" / "config.yaml").write_text('vault:\n  blocked_paths: ["life"]\n', encoding="utf-8")
            (alt_local / "config.yaml").write_text("vault:\n  blocked_paths: []\n", encoding="utf-8")
            ctx = load_xpkm_context(cli_vault=vault, cli_local_dir=alt_local, allow_desktop_fallback=False)
            self.assertIn("life", [p.lower() for p in ctx.blocked_prefixes])

            # 4. Non-loopback inference URL in shared `@config/config.yaml` rejected without local override!
            (vault / "@config" / "config.yaml").write_text(
                'embedding:\n  base_url: "http://198.51.100.9:8080"\n', encoding="utf-8"
            )
            with self.assertRaises(ConfigOrArgError):
                load_xpkm_context(cli_vault=vault, cli_local_dir=alt_local, allow_desktop_fallback=False)

    def test_migrate_blocks_traversal_excludes_local_and_rewrites_existing_md_links(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            src = base / "src_vault"
            dst = base / "dst_vault"
            (src / "@local").mkdir(parents=True)
            (src / "@local" / "aliases.yaml").write_text("secret: [private]\n", encoding="utf-8")
            (src / "@local" / "config.yaml").write_text('vault:\n  blocked_paths: ["life"]\n', encoding="utf-8")
            (src / "life").mkdir()
            (src / "life" / "secret.md").write_text("# Private\n", encoding="utf-8")
            (src / "Notes").mkdir()
            (src / "Notes" / "A & B.md").write_text("# A and B\n", encoding="utf-8")
            (src / "Notes" / "Caller.md").write_text("# Caller\nStandard link: [AB](<A & B.md>)\n", encoding="utf-8")

            # Malicious `--map` trying to escape `--to` via `..` or write into `@local/` must be rejected!
            bad_map = base / "bad_map.yaml"
            bad_map.write_text('dir_map:\n  Notes: "../../escape"\n', encoding="utf-8")
            with self.assertRaises(ConfigOrArgError):
                run_migrate(None, source_dir=src, target_dir=dst, map_yaml_path=bad_map, apply=True)

            bad_map2 = base / "bad_map2.yaml"
            bad_map2.write_text('file_map:\n  "Notes/A & B.md": "@local/hijack.md"\n', encoding="utf-8")
            with self.assertRaises(ConfigOrArgError):
                run_migrate(None, source_dir=src, target_dir=dst, map_yaml_path=bad_map2, apply=True)

            # Valid migration excludes `@local/` and `life/` (source blocked_paths) AND updates `[AB](<A & B.md>)`!
            res = run_migrate(None, source_dir=src, target_dir=dst, apply=True)
            self.assertTrue(res["ok"])
            self.assertFalse((dst / "@local" / "aliases.yaml").exists())
            self.assertFalse((dst / "life").exists())
            caller_out = (dst / "notes" / "caller.md").read_text(encoding="utf-8")
            self.assertIn("(a-and-b.md)", caller_out)

    def test_parser_code_literals_slug_uniqueness_and_chunker_edge_cases(self) -> None:
        # 1. `SlugTracker` collision between duplicate `## Foo` (`foo-1`) and literal `## Foo 1` (`foo-1` -> `foo-1-1`)
        st = SlugTracker()
        s1 = st.slug("Foo")
        s2 = st.slug("Foo")
        s3 = st.slug("Foo 1")
        self.assertEqual([s1, s2, s3], ["foo", "foo-1", "foo-1-1"])

        # 2. Inline code `` `[timeline95::timeline]` `` and `` `%%keep%%` `` must NOT be stripped!
        doc = "---\nsummary: Test %%strip_meta%% [timeline1::timeline]\n---\n# Title\nInline `[timeline95::timeline]` and `` `%%keep%%` `` vs real [timeline95::timeline] %%gone%%.\n"
        parsed = parse_markdown_page("study/test.md", doc)
        self.assertEqual(parsed.summary, "Test")
        body_line = parsed.cleaned_lines[-1]
        self.assertIn("`[timeline95::timeline]`", body_line)
        self.assertIn("`` `%%keep%%` ``", body_line)
        self.assertNotIn("gone", body_line)

        # 3. Pathological 2000-char heading + unclosed fenced code block at EOF must keep code body intact!
        giant_h = "# " + ("HeadingWord " * 180)
        unclosed_code = "```python\nline_one = 1\nlast_important_line = 42"
        p2 = parse_markdown_page("study/edge.md", f"{giant_h}\n\n{unclosed_code}")
        chunks = chunk_parsed_page(p2, target_chars=400, max_chars=900)
        self.assertTrue(check_chunks_invariants(chunks, max_chars=900))
        joined_bodies = "\n".join(c.body_text for c in chunks)
        self.assertIn("last_important_line = 42", joined_bodies)

    def test_raw_alias_read_home_read_block_nosync_readonly_and_mcp_hardening(self) -> None:
        self.assertEqual(
            scrub_source_url("https://user:pass@example.com/doc?id=1&token=SECRET123#frag"),
            "https://example.com/doc?id=1&token=%5BREDACTED%5D",
        )

        # Fix preserves YAML frontmatter multiline block scalars
        md_fm = "---\nnote: |\n  para1\n\n\n  para2\n---\n# Body\n\n\n\nTail\n"
        fixed_md, _ = apply_mechanical_fixes_to_text(md_fm, active_rules={"duplicate-blank-lines"})
        self.assertIn("  para1\n\n\n  para2", fixed_md)
        self.assertIn("# Body\n\nTail\n", fixed_md)

        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            run_init(vault)
            (vault / "@raw" / "clips" / "snap.md").write_text("# Raw Snap\n", encoding="utf-8")
            (vault / "life" / "private.md").write_text("# Private\nSECRET_XYZ\n", encoding="utf-8")
            (vault / "work" / "note.md").write_text("# Work Note\nPUBLIC_ABC\n", encoding="utf-8")

            # Build DB & Home.md while unblocked
            ctx_open = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            WikiStore(ctx_open).sync_index(incremental=False, compute_embeddings=False)
            run_home(ctx_open, apply=True)

            # Junction `work/raw_alias -> @raw/clips` must still require `--raw` in `xpkm read`!
            has_junc = _try_create_dir_link(vault / "work" / "raw_alias", vault / "@raw" / "clips")

            # Now enable `blocked_paths: ["life"]`
            (vault / "@local" / "config.yaml").write_text('vault:\n  blocked_paths: ["life"]\n', encoding="utf-8")
            ctx_blk = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

            if has_junc:
                with self.assertRaises(ConfigOrArgError):
                    run_read(ctx_blk, "work/raw_alias/snap.md", allow_raw=False)
                r_ok = run_read(ctx_blk, "work/raw_alias/snap.md", allow_raw=True)
                self.assertTrue(any("untrusted_raw_source" in w for w in r_ok["warnings"]))

            # Reading unsanitized synced `Home.md` containing `## life（1）` MUST raise BlockedPathError (exit 3)!
            with self.assertRaises(BlockedPathError) as cm_home:
                run_read(ctx_blk, "Home.md")
            self.assertEqual(cm_home.exception.exit_code, EXIT_BLOCKED_PATH)

            # `status` and `query --no-sync` on an unhealed DB MUST NOT write to `wiki.db` and MUST NOT leak `life`!
            st_before = run_status(ctx_blk)
            self.assertFalse(st_before["index"]["snapshot_trusted"])
            self.assertNotIn("life", st_before["index"]["brains"])

            q_nosync = execute_query(ctx_blk, "SECRET_XYZ", SearchFilters(mode="fts", no_sync=True))
            self.assertEqual(q_nosync["mode"], "grep")  # Degraded to read-only Tier-0 grep without mutating DB!
            self.assertEqual(q_nosync["hits"], [])

            # `--mode vec --no-sync` on untrusted DB raises exit code 4 instead of silently returning grep!
            with self.assertRaises(LockOrDependencyError) as cm_vec:
                execute_query(ctx_blk, "PUBLIC_ABC", SearchFilters(mode="vec", no_sync=True))
            self.assertEqual(cm_vec.exception.exit_code, EXIT_LOCK_OR_DEP)

            # CLI validation: `--force-embed --no-embed` and `--top-k 0` must return exit code 2!
            self.assertEqual(_run_cli(["index", "--vault", str(vault), "--force-embed", "--no-embed", "--json"]), EXIT_USAGE_OR_CONFIG)
            self.assertEqual(_run_cli(["query", "test", "--vault", str(vault), "--top-k", "0", "--json"]), EXIT_USAGE_OR_CONFIG)

            # `init --force` must preserve `@local/config.yaml` active `blocked_paths`!
            run_init(vault, force=True)
            self.assertIn("life", (vault / "@local" / "config.yaml").read_text(encoding="utf-8"))

            # MCP server sets `isError: True` when `xpkm_lint` finds an error and survives malformed requests
            (vault / "work" / "broken.md").write_text("[bad](missing-target.md)\n", encoding="utf-8")
            mcp_lint = mcp_server.handle_rpc_request(
                {"jsonrpc": "2.0", "id": 9, "method": "tools/call", "params": {"name": "xpkm_lint", "arguments": {}}},
                cli_vault=str(vault),
            )
            self.assertTrue(mcp_lint["result"]["isError"])
            self.assertEqual(json.loads(mcp_lint["result"]["content"][0]["text"])["exit_code"], EXIT_CHECK_FAILED)

            bad_rpc = mcp_server.handle_rpc_request(["not-an-object"])
            self.assertEqual(bad_rpc["error"]["code"], -32600)

            if has_junc and ((vault / "work" / "raw_alias").exists() or (vault / "work" / "raw_alias").is_symlink()):
                try:
                    _p = vault / "work" / "raw_alias"
                    os.unlink(_p) if os.path.islink(_p) else os.rmdir(_p)
                except OSError:
                    pass

    def test_round2_strict_bool_multiline_backticks_raw_isolation_and_migrate_junctions(self) -> None:
        # 1. Multi-line inline backtick span protects `[timeline95::timeline]` inside a paragraph,
        #    but NEVER crosses an ATX heading block boundary!
        ml_doc = (
            "# Multi\n"
            "Start `[timeline95::timeline]\n"
            "%%keep_multiline%%` end %%strip_me%%.\n\n"
            "Unclosed `backtick in para\n"
            "## Heading [timeline7::timeline] %%strip_heading%%\n"
            "Next para `closed`\n"
        )
        parsed_ml = parse_markdown_page("study/ml.md", ml_doc)
        joined_clean = "\n".join(parsed_ml.cleaned_lines)
        self.assertIn("[timeline95::timeline]", joined_clean)
        self.assertIn("%%keep_multiline%%", joined_clean)
        self.assertNotIn("strip_me", joined_clean)
        self.assertNotIn("[timeline7::timeline]", joined_clean)
        self.assertNotIn("strip_heading", joined_clean)

        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            vault = base / "vault"
            run_init(vault)

            # 2. `allow_remote: "false"` (truthy non-bool string) MUST be rejected!
            (vault / "@config" / "config.yaml").write_text(
                'embedding:\n  base_url: "http://198.51.100.9:8080"\n', encoding="utf-8"
            )
            (vault / "@local" / "config.yaml").write_text(
                'vault:\n  blocked_paths: []\nembedding:\n  allow_remote: "false"\n', encoding="utf-8"
            )
            with self.assertRaises(ConfigOrArgError):
                load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

            # Restore valid config and verify `--config-dir` / `--local-dir` overrides NEVER weaken vault-native blocked_paths!
            (vault / "@config" / "config.yaml").write_text('vault:\n  blocked_paths: ["shared_secret"]\n', encoding="utf-8")
            (vault / "@local" / "config.yaml").unlink()
            alt_cfg = base / "alt_cfg"
            alt_cfg.mkdir()
            (alt_cfg / "config.yaml").write_text("vault:\n  blocked_paths: []\n", encoding="utf-8")
            alt_local = base / "alt_local"
            alt_local.mkdir()
            (alt_local / "config.yaml").write_text('vault:\n  blocked_paths: ["inbox"]\n', encoding="utf-8")
            ctx_u1 = load_xpkm_context(cli_vault=vault, cli_config_dir=alt_cfg, cli_local_dir=alt_local, allow_desktop_fallback=False)
            self.assertEqual({p.lower() for p in ctx_u1.blocked_prefixes}, {"shared_secret", "inbox"})

            (vault / "@local" / "config.yaml").write_text('vault:\n  blocked_paths: ["life"]\n', encoding="utf-8")
            ctx_u2 = load_xpkm_context(cli_vault=vault, cli_config_dir=alt_cfg, cli_local_dir=alt_local, allow_desktop_fallback=False)
            self.assertEqual({p.lower() for p in ctx_u2.blocked_prefixes}, {"life", "inbox"})

            # 3. `@raw` junction pointing to formal `work/` must NOT leak formal pages in `--raw-only` and must refuse `clip`!
            (vault / "@config" / "config.yaml").write_text("vault:\n  blocked_paths: []\n", encoding="utf-8")
            (vault / "work" / "formal.md").write_text("# Formal\nFORMAL_ONLY_MARKER_77\n", encoding="utf-8")
            raw_to_work = _try_create_dir_link(vault / "@raw" / "formal_junc", vault / "work")
            ctx_clean = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            if raw_to_work:
                raw_q = execute_query(ctx_clean, "FORMAL_ONLY_MARKER_77", SearchFilters(raw_only=True))
                self.assertEqual(raw_q["hits"], [])
                _junc = vault / "@raw" / "formal_junc"
                os.unlink(_junc) if os.path.islink(_junc) else os.rmdir(_junc)

            # Replace `@raw/clips` with junction to `work` -> `run_clip` must refuse with BlockedPathError (exit 3)!
            (vault / "@raw" / "clips").rmdir()
            clips_junc = _try_create_dir_link(vault / "@raw" / "clips", vault / "work")
            ext_src = base / "sample.txt"
            ext_src.write_text("sample clip body\n", encoding="utf-8")
            if clips_junc:
                with self.assertRaises(BlockedPathError):
                    run_clip(ctx_clean, str(ext_src))
                _clips = vault / "@raw" / "clips"
                os.unlink(_clips) if os.path.islink(_clips) else os.rmdir(_clips)
            (vault / "@raw" / "clips").mkdir(parents=True, exist_ok=True)

            # 4. Policy-aware `init --force` skips blocked `life/` and preserves existing `Home.md`!
            (vault / "Home.md").write_text("# Custom Synced Home\n## life（1）\n", encoding="utf-8")
            for p_rm in list((vault / "life").glob("*")):
                p_rm.unlink()
            (vault / "life").rmdir()
            run_init(vault, force=True)
            self.assertFalse((vault / "life").exists())
            self.assertIn("Custom Synced Home", (vault / "Home.md").read_text(encoding="utf-8"))

            # 5. `migrate` excludes junction pointing to `@local`, refuses intra-target junction in `--to`,
            #    preserves pre-existing files in `--to`, and fails closed on corrupt `--local-dir`!
            mig_src = base / "mig_src"
            mig_dst = base / "mig_dst"
            (mig_src / "@local").mkdir(parents=True)
            (mig_src / "@local" / "secret_cache.md").write_text("# Local Cache\n", encoding="utf-8")
            (mig_src / "Notes").mkdir(parents=True)
            (mig_src / "Notes" / "Guide.md").write_text("# Migrated Guide\n", encoding="utf-8")
            src_local_junc = _try_create_dir_link(mig_src / "Notes" / "sneaky_local", mig_src / "@local")

            # Pre-existing file in `mig_dst/notes/guide.md` must NEVER be overwritten!
            mig_dst.mkdir(mode=0o700, parents=True, exist_ok=True)
            (mig_dst / "notes").mkdir(mode=0o700, parents=True, exist_ok=True)
            (mig_dst / "notes" / "guide.md").write_text("# Pre-existing Protected File\n", encoding="utf-8")

            # Intra-target junction inside `mig_dst` must be refused!
            (mig_dst / "other").mkdir(mode=0o700)
            dst_intra_junc = _try_create_dir_link(mig_dst / "junc_inside", mig_dst / "other")
            if dst_intra_junc:
                with self.assertRaises(ConfigOrArgError):
                    run_migrate(None, source_dir=mig_src, target_dir=mig_dst, apply=True)
                _junc_in = mig_dst / "junc_inside"
                os.unlink(_junc_in) if os.path.islink(_junc_in) else os.rmdir(_junc_in)

            m_res = run_migrate(None, source_dir=mig_src, target_dir=mig_dst, apply=True)
            self.assertTrue(m_res["ok"])
            self.assertEqual((mig_dst / "notes" / "guide.md").read_text(encoding="utf-8"), "# Pre-existing Protected File\n")
            self.assertEqual((mig_dst / "notes" / "guide-2.md").read_text(encoding="utf-8"), "# Migrated Guide\n")
            self.assertFalse((mig_dst / "notes" / "sneaky-local").exists())

            # Corrupt `--local-dir` passed to CLI `xpkm migrate` must fail closed with exit 2!
            bad_local = base / "bad_local"
            bad_local.mkdir()
            (bad_local / "config.yaml").write_text("vault:\n  blocked_paths: null\n", encoding="utf-8")
            self.assertEqual(
                _run_cli(["migrate", "--source", str(mig_src), "--to", str(base / "mig_dst2"), "--local-dir", str(bad_local), "--json"]),
                EXIT_USAGE_OR_CONFIG,
            )

            if src_local_junc and ((mig_src / "Notes" / "sneaky_local").exists() or (mig_src / "Notes" / "sneaky_local").is_symlink()):
                try:
                    _sl = mig_src / "Notes" / "sneaky_local"
                    os.unlink(_sl) if os.path.islink(_sl) else os.rmdir(_sl)
                except OSError:
                    pass

            # 6. `run_init` on a vault with shared `@config/config.yaml` `blocked_paths: ["life"]` and no `@local/config.yaml`
            #    must NOT erase shared `blocked_paths` when scaffolding `@local/config.yaml`!
            shared_only_v = base / "shared_only_v"
            (shared_only_v / "@config").mkdir(parents=True)
            (shared_only_v / "@config" / "config.yaml").write_text('vault:\n  blocked_paths: ["life"]\n', encoding="utf-8")
            run_init(shared_only_v)
            ctx_so = load_xpkm_context(cli_vault=shared_only_v, allow_desktop_fallback=False)
            self.assertEqual(ctx_so.blocked_prefixes, ["life"])
            self.assertFalse((shared_only_v / "life").exists())

            # 7. Interrupted purge (`__PURGE_PENDING__` in `build_meta`) keeps DB untrusted and forces full VACUUM retry on next sync!
            WikiStore(ctx_clean).sync_index(incremental=False, compute_embeddings=False)
            wconn = connect_sqlite(ctx_clean.db_path, read_only=False)
            try:
                with wconn:
                    wconn.execute(
                        "UPDATE build_meta SET chunker_version = '__PURGE_PENDING__', blocked_paths_hash = '__PURGE_PENDING__' WHERE id = 1"
                    )
            finally:
                wconn.close()
            q_pending = execute_query(ctx_clean, "FORMAL_ONLY_MARKER_77", SearchFilters(mode="fts", no_sync=True))
            self.assertEqual(q_pending["mode"], "grep")  # Rejected untrusted `__PURGE_PENDING__` snapshot!
            heal_res = WikiStore(ctx_clean).sync_index(incremental=True, compute_embeddings=False)
            self.assertTrue(heal_res["self_heal"]["purged_all"])

            # 8. Zero-table pre-existing SQLite file (e.g. legacy DB after `DROP TABLE`) MUST trigger full wipe + VACUUM!
            zero_tbl_v = base / "zero_tbl_v"
            run_init(zero_tbl_v)
            ctx_zt = load_xpkm_context(cli_vault=zero_tbl_v, allow_desktop_fallback=False)
            import sqlite3

            zconn = sqlite3.connect(str(ctx_zt.db_path))
            zconn.execute("PRAGMA secure_delete = OFF;")
            zconn.execute("CREATE TABLE old_secrets (secret TEXT);")
            zconn.execute("INSERT INTO old_secrets VALUES ('LEFTOVER_FREE_PAGE_SECRET_8899');")
            zconn.commit()
            zconn.execute("DROP TABLE old_secrets;")
            zconn.commit()
            zconn.close()
            self.assertIn(b"LEFTOVER_FREE_PAGE_SECRET_8899", ctx_zt.db_path.read_bytes())
            zt_res = WikiStore(ctx_zt).sync_index(incremental=True, compute_embeddings=False)
            self.assertTrue(zt_res["self_heal"]["purged_all"])
            self.assertNotIn(b"LEFTOVER_FREE_PAGE_SECRET_8899", ctx_zt.db_path.read_bytes())

    def test_verifier_audit_items_1_2_3_privacy_and_boundaries(self) -> None:
        """Regression suite for #27 Items 1, 2, 3 (Home.md clip/rename, db_path/aliases boundary, exit 3 scrub, wikilink lint)."""
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            vault = base / "vault"
            run_init(vault)
            (vault / "life" / "secret-note.md").write_text(
                "---\nsummary: Confidential diary\n---\n# Secret Note\nTOP_SECRET_9900\n",
                encoding="utf-8",
            )
            (vault / "work" / "public.md").write_text(
                "---\nsummary: Public overview <!-- hidden_html_comment --> clean\n---\n"
                "# Public Work\nSee [[life/secret-note]], [[../life/secret-note|Alias]], and [[work/unconverted-target]].\n",
                encoding="utf-8",
            )
            ctx_open = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            run_home(ctx_open, apply=True)
            home_rendered = (vault / "Home.md").read_text(encoding="utf-8")
            self.assertIn("Confidential diary", home_rendered)
            self.assertNotIn("<!-- xpkm-brain:", home_rendered)
            self.assertNotIn("<!--", home_rendered)
            self.assertIn("Public overview clean", home_rendered)

            # Enable blocked_paths: ["life"]
            (vault / "@local" / "config.yaml").write_text('vault:\n  blocked_paths: ["life"]\n', encoding="utf-8")
            ctx_blk = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            with self.assertRaises(BlockedPathError):
                run_home(ctx_blk, apply=True)

            # Round-3 #107 regressions: `Home.md` with 1-3 space indented ATX headings (`  ## life (1)`) OR
            # Obsidian wikilinks/embeds (`[[life/secret-note]]`, `![[life/secret-note]]`) MUST ALSO exit 3!
            orig_home_text = home_rendered
            for sneaky_home in (
                "# Home\n  ## life (1)\n- item\n",
                "# Home\n   ### **Life**（2）\n",
                "# Home\n## Overview\nSee [[life/secret-note|Diary]].\n",
                "# Home\n## Overview\nEmbed ![[Life/secret-note]].\n",
            ):
                (vault / "Home.md").write_text(sneaky_home, encoding="utf-8")
                with self.assertRaises(BlockedPathError):
                    run_home(ctx_blk, apply=True)
                with self.assertRaises(BlockedPathError):
                    run_read(ctx_blk, "Home.md")
                with self.assertRaises(BlockedPathError):
                    run_clip(ctx_blk, str(vault / "Home.md"))
            (vault / "Home.md").write_text(orig_home_text, encoding="utf-8")

            # Item 1a: `xpkm clip <vault>/Home.md` MUST fail with BlockedPathError (exit 3) and write 0 files to `@raw/clips/`!
            with self.assertRaises(BlockedPathError) as cm_clip:
                run_clip(ctx_blk, str(vault / "Home.md"))
            self.assertEqual(cm_clip.exception.exit_code, EXIT_BLOCKED_PATH)
            self.assertEqual(list((vault / "@raw" / "clips").glob("*.md")), [])

            # Item 1b: `xpkm rename` refuses renaming `Home.md` directly AND skips `Home.md` in vault scan + backup manifest!
            with self.assertRaises(BlockedPathError):
                run_rename(ctx_blk, "Home.md", "work/copied-home.md", apply=False)
            ren_res = run_rename(ctx_blk, "work/public.md", "work/public-v2.md", apply=True)
            self.assertTrue(ren_res["ok"])
            backup_json = Path(ren_res["backup_manifest"]).read_text(encoding="utf-8")
            self.assertNotIn("Confidential diary", backup_json)
            self.assertNotIn('"Home.md"', backup_json)

            # Item 3a: Junction/alias to blocked path does NOT echo `resolved_path` or secret path in CLI/MCP exit 3 output!
            has_junc = _try_create_dir_link(vault / "work" / "alias_dir", vault / "life")
            if has_junc:
                out_buf = io.StringIO()
                with contextlib.redirect_stdout(out_buf), contextlib.redirect_stderr(out_buf):
                    rc = xpkm.main(["read", "work/alias_dir/secret-note.md", "--vault", str(vault), "--json"])
                self.assertEqual(rc, EXIT_BLOCKED_PATH)
                err_json = json.loads(out_buf.getvalue())
                self.assertNotIn("resolved_path", err_json.get("details", {}))
                self.assertNotIn("life/secret-note.md", json.dumps(err_json))

                mcp_resp = mcp_server.handle_rpc_request(
                    {
                        "jsonrpc": "2.0",
                        "id": 77,
                        "method": "tools/call",
                        "params": {"name": "xpkm_read", "arguments": {"page_id": "work/alias_dir/secret-note.md"}},
                    },
                    cli_vault=str(vault),
                )
                mcp_err = json.loads(mcp_resp["result"]["content"][0]["text"])
                self.assertEqual(mcp_err["exit_code"], EXIT_BLOCKED_PATH)
                self.assertNotIn("resolved_path", mcp_err.get("details", {}))
                self.assertNotIn("life/secret-note.md", json.dumps(mcp_err))
                _alias_dir = vault / "work" / "alias_dir"
                os.unlink(_alias_dir) if os.path.islink(_alias_dir) else os.rmdir(_alias_dir)

            # Item 3b: `lint` `wikilink-unconverted` skips `[[life/secret-note]]` & `[[../life/secret-note|Alias]]`,
            #          while still flagging `[[work/unconverted-target]]`!
            lint_res = run_lint(ctx_blk)
            wl_targets = [i["target"] for i in lint_res["issues"] if i["rule"] == "wikilink-unconverted"]
            self.assertEqual(wl_targets, ["[[work/unconverted-target]]"])

            # Item 2: `index.db_path` escaping `@local/` & `aliases_file` escaping vault or hitting `blocked_paths`!
            for bad_db in ("wiki.db", "work/wiki.db", "@local/../work/wiki.db"):
                (vault / "@local" / "config.yaml").write_text(
                    f'vault:\n  blocked_paths: ["life"]\nindex:\n  db_path: "{bad_db}"\n',
                    encoding="utf-8",
                )
                with self.assertRaises(ConfigOrArgError):
                    load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

            (vault / "@local" / "config.yaml").write_text('vault:\n  blocked_paths: ["life"]\n', encoding="utf-8")
            with self.assertRaises(ConfigOrArgError):
                load_xpkm_context(cli_vault=vault, cli_local_dir=vault / "work", allow_desktop_fallback=False)

            (vault / "@local" / "config.yaml").write_text(
                'vault:\n  blocked_paths: ["life"]\nindex:\n  aliases_file: "../outside.yaml"\n',
                encoding="utf-8",
            )
            with self.assertRaises(ConfigOrArgError):
                load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

            (vault / "@local" / "config.yaml").write_text(
                'vault:\n  blocked_paths: ["life"]\nindex:\n  aliases_file: "life/secret-aliases.yaml"\n',
                encoding="utf-8",
            )
            with self.assertRaises(BlockedPathError):
                load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

    def test_verifier_audit_items_4_5_6_parser_chunker_cli_and_yaml12(self) -> None:
        """Regression suite for #27 Items 4, 5, 6 (indented code/bq fences/overlap start_line, neighbors/exit 4/corrupt machine-id, YAML 1.2)."""
        # Item 6: YAML 1.2 Core Schema scalar parity (`012` -> `12`, `0o12` -> `10`, `0x1a` -> `26`, `1e3` -> `1000.0`)
        scalar_yaml = (
            "lead_zero: 012\n"
            "neg_lead_zero: -012\n"
            "octal_12: 0o12\n"
            "hex_1a: 0x1a\n"
            "sci_nodot: 1e3\n"
            "sci_dot: -2.5e-2\n"
        )
        p_pyyaml = load_yaml(scalar_yaml, force_builtin=False)
        p_builtin = load_yaml(scalar_yaml, force_builtin=True)
        expected_scalars = {
            "lead_zero": 12,
            "neg_lead_zero": -12,
            "octal_12": 10,
            "hex_1a": 26,
            "sci_nodot": 1000.0,
            "sci_dot": -0.025,
        }
        self.assertEqual(p_pyyaml, expected_scalars)
        self.assertEqual(p_builtin, expected_scalars)
        # Roundtrip string quoting parity for `"012"`, `"08"`, `"1e3"`
        str_obj = {"s_oct": "012", "s_dec": "08", "s_sci": "1e3"}
        self.assertEqual(load_yaml(dump_yaml(str_obj, force_builtin=False), force_builtin=True), str_obj)
        self.assertEqual(load_yaml(dump_yaml(str_obj, force_builtin=True), force_builtin=False), str_obj)

        # Item 4a: 4-space & Tab indented codeblocks + unclosed blockquote fence vs indented Thino subtasks
        md_code_and_bq = (
            "# Section One\n\n"
            "Intro paragraph:\n\n"
            "    # 4-space indented codeblock\n"
            '    keep_a = "%% [id::keep_4space] %% [timeline95::timeline]"\n'
            '\tkeep_tab = "%% [id::keep_tab] %%"\n\n'
            "- [ ] Parent task %% [id::strip_parent] %%\n"
            "    - [x] Nested subtask %% [id::strip_nested] [thinoType::TODO] %%\n\n"
            "> [!note] Quote with unclosed fence\n"
            "> ```python\n"
            '> q = "%% [id::keep_in_bq_fence] %%"\n\n'
            "Prose after blockquote %% [id::strip_after_bq] %% [timeline77::timeline]\n"
            "## Heading After Unclosed Quote Fence\n"
        )
        parsed = parse_markdown_page("study/indented.md", md_code_and_bq)
        cleaned_txt = "\n".join(parsed.cleaned_lines)
        self.assertIn("keep_4space", cleaned_txt)
        self.assertIn("[timeline95::timeline]", cleaned_txt)
        self.assertIn("keep_tab", cleaned_txt)
        self.assertIn("keep_in_bq_fence", cleaned_txt)
        self.assertNotIn("strip_parent", cleaned_txt)
        self.assertNotIn("strip_nested", cleaned_txt)
        self.assertNotIn("strip_after_bq", cleaned_txt)
        self.assertNotIn("[timeline77::timeline]", cleaned_txt)
        self.assertIn("heading-after-unclosed-quote-fence", parsed.anchor_set)

        # Item 4b: Chunker overlap `start_line` reflects exact first line of carried `overlap_chars` tail (< prev.end_line)
        para1_lines = [f"Paragraph1 line {i:02d} with steady technical filler words." for i in range(1, 7)]
        para2_lines = [f"Paragraph2 line {i:02d} with steady technical filler words." for i in range(1, 7)]
        overlap_doc = "# Overlap Test\n\n" + "\n".join(para1_lines) + "\n\n" + "\n".join(para2_lines) + "\n"
        p_ov = parse_markdown_page("study/overlap.md", overlap_doc)
        ov_chunks = chunk_parsed_page(p_ov, target_chars=260, max_chars=700, overlap_chars=120)
        self.assertGreaterEqual(len(ov_chunks), 2)
        # Chunk 0 covers `# Overlap Test` + `para1_lines` (ending at line 8); 120-char overlap spans >= 2 lines of para1,
        # so Chunk 1's `start_line` MUST be strictly earlier than Chunk 0's `end_line`!
        self.assertLess(ov_chunks[1].start_line, ov_chunks[0].end_line)
        self.assertGreaterEqual(ov_chunks[1].start_line, 3)

        # Item 5: Disk `read --neighbors` backlinks, `--force-embed` exit 4, missing `fts5` exit 4, corrupt `.machine-id`, `pending_vectors`
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            run_init(vault)
            (vault / "@local" / "config.yaml").write_text(
                'vault:\n  blocked_paths: ["life"]\nembedding:\n  base_url: "http://127.0.0.1:1"\n  timeout_s: 1\n',
                encoding="utf-8",
            )
            (vault / "work" / "hub-target.md").write_text("# Target\nLinks out to [out](peer-out.md).\n", encoding="utf-8")
            (vault / "work" / "peer-out.md").write_text("# Peer Out\nLinks back to [t](hub-target.md).\n", encoding="utf-8")
            (vault / "study" / "caller-in.md").write_text("# Caller In\nBacklink to [t](../work/hub-target.md).\n", encoding="utf-8")
            (vault / "life" / "blocked-in.md").write_text("# Blocked\nSecret link [t](../work/hub-target.md).\n", encoding="utf-8")
            (vault / "@raw" / "clips" / "raw1.md").write_text("# Raw\nRAW_MARKER_TOKEN\n", encoding="utf-8")

            ctx = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

            # 5a. Disk `read --neighbors` (before `wiki.db` exists!) finds BOTH `both` (`work/peer-out.md`) and `in` (`study/caller-in.md`)
            #     while excluding `life/blocked-in.md`!
            read_nb = run_read(ctx, "work/hub-target.md", with_neighbors=True)
            nb_map = {n["page_id"]: n["direction"] for n in read_nb["neighbors_1hop"]}
            self.assertEqual(nb_map.get("work/peer-out.md"), "both")
            self.assertEqual(nb_map.get("study/caller-in.md"), "in")
            self.assertNotIn("life/blocked-in.md", nb_map)

            # 5b. `pending_vectors` present in Tier-0 `grep` AND `--raw-only` outputs
            q_grep = execute_query(ctx, "Target", SearchFilters(mode="auto"))
            self.assertEqual(q_grep["mode"], "grep")
            self.assertIn("pending_vectors", q_grep)
            q_raw = execute_query(ctx, "RAW_MARKER_TOKEN", SearchFilters(raw_only=True))
            self.assertIn("pending_vectors", q_raw)

            # 5c. `xpkm index --force-embed` exits 4 (not 0) when embedding endpoint (`127.0.0.1:1`) fails!
            self.assertEqual(_run_cli(["index", "--vault", str(vault), "--force-embed", "--json"]), EXIT_LOCK_OR_DEP)

            # 5d. Corrupt binary bytes in `@local/.machine-id` trigger untrusted-snapshot self-healing without crashing!
            WikiStore(ctx).sync_index(incremental=False, compute_embeddings=False)
            (vault / "@local" / ".machine-id").write_bytes(b"\xff\xfe\x80\x00corrupt")
            q_corrupt_nosync = execute_query(ctx, "Target", SearchFilters(mode="fts", no_sync=True))
            self.assertEqual(q_corrupt_nosync["mode"], "grep")
            doc_corrupt = run_doctor(ctx)
            self.assertFalse(doc_corrupt["ok"])
            lint_corrupt = run_lint(ctx)
            self.assertFalse(lint_corrupt["ok"])
            heal_after_corrupt = WikiStore(ctx).sync_index(incremental=True, compute_embeddings=False)
            self.assertTrue(heal_after_corrupt["self_heal"]["purged_all"])
            self.assertEqual((vault / "@local" / ".machine-id").read_text(encoding="utf-8").strip(), ctx.machine_id)

            # 5e. Missing SQLite `fts5` compile support exits 4 (`EXIT_LOCK_OR_DEP`), NEVER 2!
            import unittest.mock as mock

            with mock.patch(
                "xpkm_core.store.ensure_sqlite_fts5_support",
                side_effect=LockOrDependencyError("SQLite FTS5 unavailable", error_code="sqlite_fts5_unavailable"),
            ), mock.patch(
                "xpkm_core.search.ensure_sqlite_fts5_support",
                side_effect=LockOrDependencyError("SQLite FTS5 unavailable", error_code="sqlite_fts5_unavailable"),
            ):
                self.assertEqual(_run_cli(["index", "--vault", str(vault), "--no-embed", "--json"]), EXIT_LOCK_OR_DEP)
                self.assertEqual(_run_cli(["query", "Target", "--vault", str(vault), "--mode", "fts", "--json"]), EXIT_LOCK_OR_DEP)


if __name__ == "__main__":
    unittest.main()
