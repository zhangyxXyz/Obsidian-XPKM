"""6-layer blocked_paths penetration tests, NTFS junction/symlink escape guard, CRLF preservation, and PID lock recovery."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from xpkm_core.config import load_xpkm_context
from xpkm_core.lint import run_lint
from xpkm_core.ops import run_home, run_init, run_log, run_read, run_rename
from xpkm_core.safety import (
    EXIT_BLOCKED_PATH,
    EXIT_LOCK_OR_DEP,
    BlockedPathError,
    ConfigOrArgError,
    FileLock,
    LockOrDependencyError,
    atomic_write_text,
    detect_eol,
    read_text_with_eol,
)
from xpkm_core.search import SearchFilters, execute_query
from xpkm_core.store import WikiStore, connect_sqlite


def _try_create_dir_link(link_path: Path, target_dir: Path) -> bool:
    """Create a directory symlink or Windows NTFS junction (`mklink /J`, no admin required) for escape testing."""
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


class TestSafetyAndPrivacy(unittest.TestCase):
    def test_6layer_blocked_paths_self_healing_and_penetration(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            vault = base / "vault"
            outside = base / "outside_secret"
            outside.mkdir()
            (outside / "leaked.md").write_text("# Outside Secret\nTOP_SECRET_OUTSIDE_TOKEN\n", encoding="utf-8")

            run_init(vault)
            # Populate public & private pages (using mixed case `Life/` on disk!)
            (vault / "work" / "public.md").write_text(
                "---\nsummary: Work public note\n---\n# Work Public\nSee [secret](../life/diary.md) and [target](../study/linked-ref.md).\n",
                encoding="utf-8",
            )
            (vault / "study" / "linked-ref.md").write_text("# Linked Reference\nCross-brain public reference.\n", encoding="utf-8")
            (vault / "life" / "diary.md").write_text(
                "---\nsummary: Personal private diary\n---\n# Private Diary\nSUPER_PRIVATE_DIARY_TOKEN_9911\n",
                encoding="utf-8",
            )
            (vault / "infra" / "home-lab").mkdir(parents=True)
            (vault / "infra" / "home-lab" / "router.md").write_text(
                "# Home Router\nPRIVATE_ROUTER_TOKEN_7788\n", encoding="utf-8"
            )
            (vault / "infra" / "cloud").mkdir(parents=True)
            (vault / "infra" / "cloud" / "vps.md").write_text("# Cloud VPS\nPUBLIC_CLOUD_VPS\n", encoding="utf-8")

            # Raw clip inside `@raw/clips/life/`
            (vault / "@raw" / "clips" / "life").mkdir(parents=True)
            (vault / "@raw" / "clips" / "life" / "raw-secret.md").write_text(
                "# Raw Life Clip\nRAW_PRIVATE_TOKEN_5544\n", encoding="utf-8"
            )
            (vault / "@raw" / "clips" / "public-clip.md").write_text(
                "# Public Raw Clip\nRAW_PUBLIC_TOKEN_1122\n", encoding="utf-8"
            )

            # Create junction/symlink traps inside `work/` pointing to `life/` and `outside_secret/`
            junc_to_blocked = _try_create_dir_link(vault / "work" / "sneaky_life", vault / "life")
            junc_to_outside = _try_create_dir_link(vault / "work" / "sneaky_outside", outside)

            # Step A: Index initially WITHOUT blocked_paths and generate global `Home.md`
            ctx_open = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            WikiStore(ctx_open).sync_index(incremental=False, compute_embeddings=False)
            run_home(ctx_open, apply=True)
            self.assertIn("## life", (vault / "Home.md").read_text(encoding="utf-8"))

            # Step B: Enable `blocked_paths: ["life", "infra/home-lab"]` in `@local/config.yaml`
            (vault / "@local" / "config.yaml").write_text(
                'vault:\n  blocked_paths:\n    - "life"\n    - "infra/home-lab"\n',
                encoding="utf-8",
            )
            ctx_blocked = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

            # Layer 3a: Tier-0 grep (tested before DB or if DB bypassed) & Auto-Sync DB Self-Healing Purge!
            q_res = execute_query(ctx_blocked, "SUPER_PRIVATE_DIARY_TOKEN_9911", SearchFilters(mode="fts"))
            self.assertEqual(len(q_res["hits"]), 0)

            q_router = execute_query(ctx_blocked, "PRIVATE_ROUTER_TOKEN_7788", SearchFilters(mode="fts"))
            self.assertEqual(len(q_router["hits"]), 0)

            # Allowed sibling domain `infra/cloud/vps.md` remains searchable!
            q_vps = execute_query(ctx_blocked, "PUBLIC_CLOUD_VPS", SearchFilters(mode="fts"))
            self.assertEqual(len(q_vps["hits"]), 1)
            self.assertEqual(q_vps["hits"][0]["page_id"], "infra/cloud/vps.md")

            # Layer 2 Verification: `life/diary.md` and `infra/home-lab/router.md` purged from ALL tables AND raw DB bytes!
            conn = connect_sqlite(ctx_blocked.db_path, read_only=True)
            try:
                pids = {r["page_id"] for r in conn.execute("SELECT page_id FROM pages").fetchall()}
                self.assertNotIn("life/diary.md", pids)
                self.assertNotIn("infra/home-lab/router.md", pids)
                self.assertNotIn("work/sneaky_life/diary.md", pids)
                self.assertNotIn("work/sneaky_outside/leaked.md", pids)
            finally:
                conn.close()
            raw_db_bytes = ctx_blocked.db_path.read_bytes()
            self.assertNotIn(b"SUPER_PRIVATE_DIARY_TOKEN_9911", raw_db_bytes)

            # Layer 3b: 1-hop neighbors from `work/public.md` MUST NOT leak `life/diary.md` (only `study/linked-ref.md`)
            q_pub = execute_query(ctx_blocked, "Work Public", SearchFilters(mode="fts"))
            neighbor_ids = {n["page_id"] for n in q_pub["neighbors_1hop"]}
            self.assertIn("study/linked-ref.md", neighbor_ids)
            self.assertNotIn("life/diary.md", neighbor_ids)

            # Layer 4c Check prep page
            (vault / "work" / "peer.md").write_text("# Peer\n", encoding="utf-8")

            # Layer 3c: `--raw-only` blocks `@raw/clips/life/raw-secret.md` while allowing `@raw/clips/public-clip.md`
            q_raw_priv = execute_query(ctx_blocked, "RAW_PRIVATE_TOKEN_5544", SearchFilters(raw_only=True))
            self.assertEqual(len(q_raw_priv["hits"]), 0)
            q_raw_pub = execute_query(ctx_blocked, "RAW_PUBLIC_TOKEN_1122", SearchFilters(raw_only=True))
            self.assertEqual(len(q_raw_pub["hits"]), 1)

            # Layer 3d: Explicit `--brain` / `--domain` / `read` (incl. case variation `Life/` & traversal & junctions) -> Exit Code 3!
            for bad_filter in (
                SearchFilters(brain="Life"),
                SearchFilters(domain="INFRA/HOME-LAB"),
                SearchFilters(brain="infra", domain="home-lab"),
            ):
                with self.assertRaises(BlockedPathError) as cm:
                    execute_query(ctx_blocked, "anything", bad_filter)
                self.assertEqual(cm.exception.exit_code, EXIT_BLOCKED_PATH)

            for bad_read in ("life/diary.md", "Life/diary.md", "work/../life/diary.md", "Infra/Home-Lab/router.md"):
                with self.assertRaises(BlockedPathError) as cm:
                    run_read(ctx_blocked, bad_read)
                self.assertEqual(cm.exception.exit_code, EXIT_BLOCKED_PATH)

            with self.assertRaises(BlockedPathError):
                run_read(ctx_blocked, "@raw/clips/life/raw-secret.md", allow_raw=True)

            if junc_to_blocked:
                with self.assertRaises(BlockedPathError) as cm:
                    run_read(ctx_blocked, "work/sneaky_life/diary.md")
                self.assertEqual(cm.exception.exit_code, EXIT_BLOCKED_PATH)

            if junc_to_outside:
                with self.assertRaises(BlockedPathError) as cm:
                    run_read(ctx_blocked, "work/sneaky_outside/leaked.md")
                self.assertEqual(cm.exception.exit_code, EXIT_BLOCKED_PATH)

            with self.assertRaises(ConfigOrArgError):
                run_read(ctx_blocked, "../../outside_secret/leaked.md")

            # Layer 3e: Tier-0 grep fallback (when `wiki.db` is absent) ALSO enforces `blocked_paths`!
            for db_file in [ctx_blocked.db_path, Path(str(ctx_blocked.db_path) + "-wal"), Path(str(ctx_blocked.db_path) + "-shm")]:
                try:
                    db_file.unlink(missing_ok=True)
                except OSError:
                    pass
            grep_res = execute_query(ctx_blocked, "SUPER_PRIVATE_DIARY_TOKEN_9911", SearchFilters(mode="auto"))
            self.assertEqual(grep_res["mode"], "grep")
            self.assertTrue(grep_res["stale_warning"])
            self.assertEqual(len(grep_res["hits"]), 0)

            # Layer 4a: `lint` does NOT false-report `work/public.md -> ../life/diary.md` as broken-link or leak life/!
            lint_res = run_lint(ctx_blocked)
            broken = [i for i in lint_res["issues"] if i["rule"] == "broken-link"]
            self.assertEqual(broken, [])
            for iss in lint_res["issues"]:
                self.assertFalse(iss["page_id"].lower().startswith("life/"))

            # Layer 4b: `xpkm home --apply` REFUSES to overwrite synced `Home.md` containing `## life` (Exit Code 3)!
            with self.assertRaises(BlockedPathError) as cm_home:
                run_home(ctx_blocked, apply=True)
            self.assertEqual(cm_home.exception.exit_code, EXIT_BLOCKED_PATH)

            # Layer 4c: `xpkm rename` and `xpkm log` refuse touching `blocked_paths` (Exit Code 3)!
            with self.assertRaises(BlockedPathError):
                run_rename(ctx_blocked, "work/peer.md", "life/peer.md", apply=False)
            with self.assertRaises(BlockedPathError):
                run_log(ctx_blocked, "Moved note", links=["life/diary.md"])

            # Clean up junctions on Windows before TemporaryDirectory cleanup so Python <3.12 / shutil doesn't follow them
            for jp in (vault / "work" / "sneaky_life", vault / "work" / "sneaky_outside"):
                if jp.exists() or jp.is_symlink():
                    try:
                        os.unlink(jp) if os.path.islink(jp) else os.rmdir(jp)
                    except OSError:
                        pass

    def test_atomic_write_crlf_and_lf_preservation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p_crlf = Path(tmp) / "doc_crlf.md"
            p_lf = Path(tmp) / "doc_lf.md"
            p_crlf.write_bytes(b"# Title\r\n\r\nParagraph one.\r\n")
            p_lf.write_bytes(b"# Title\n\nParagraph one.\n")

            txt_c, eol_c = read_text_with_eol(p_crlf)
            self.assertEqual(eol_c, "\r\n")
            atomic_write_text(p_crlf, txt_c + "Line two.\n")  # auto-detects existing CRLF!
            self.assertEqual(detect_eol(p_crlf.read_bytes()), "\r\n")
            self.assertIn(b"Line two.\r\n", p_crlf.read_bytes())

            txt_l, eol_l = read_text_with_eol(p_lf)
            self.assertEqual(eol_l, "\n")
            atomic_write_text(p_lf, txt_l + "Line two.\n")
            self.assertEqual(detect_eol(p_lf.read_bytes()), "\n")
            self.assertNotIn(b"\r\n", p_lf.read_bytes())

    def test_file_lock_stale_pid_recovery_and_active_lock_timeout(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            lock_p = Path(tmp) / ".index.lock"
            # Write dead PID lock
            lock_p.write_text(json.dumps({"pid": 99999991, "created_at": 1000.0}), encoding="utf-8")
            with FileLock(lock_p, timeout_s=0.2) as lk:
                self.assertEqual(lk.recovered_stale_pid, 99999991)
                self.assertTrue(lock_p.exists())
                # Second lock while held by live current PID must time out with exit code 4
                with self.assertRaises(LockOrDependencyError) as cm:
                    FileLock(lock_p, timeout_s=0.12).acquire()
                self.assertEqual(cm.exception.exit_code, EXIT_LOCK_OR_DEP)
            # Fixed inode is retained on disk (`exists() == True`) while kernel lock state is cleanly unlocked
            self.assertTrue(lock_p.exists())
            self.assertFalse(FileLock(lock_p).inspect_state()["locked"])
            with FileLock(lock_p, timeout_s=0.1):
                self.assertTrue(FileLock(lock_p).inspect_state()["locked"])


if __name__ == "__main__":
    unittest.main()
