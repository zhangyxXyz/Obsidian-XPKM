"""5-table SQLite store (`pages`, `pages_fts`, `chunks`, `links`, `build_meta`) with WAL-truncated self-healing purge and snapshot trust verification."""

from __future__ import annotations

import datetime
import hashlib
import json
import os
import re
import sqlite3
import time
from pathlib import Path
from typing import Any

from . import CHUNKER_VERSION, SCHEMA_VERSION
from .chunker import chunk_parsed_page
from .clients import EmbeddingClient, InferenceServiceError, unpack_f32
from .config import XpkmContext
from .parser import LinkInfo
from .references import parse_visible_page
from .safety import (
    ConfigOrArgError,
    FileLock,
    LockOrDependencyError,
    atomic_write_text,
    build_excluded_root_realpaths,
    decode_bytes_with_eol,
    is_excluded_root_target,
    is_reparse_or_symlink,
    is_vault_target_blocked,
    walk_vault_files,
)


_CJK_CHAR_RE = re.compile(r"([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff])")


def cjk_tokenize(text: str) -> str:
    """
    Zero-dependency CJK + technical token preprocessor for FTS5 `unicode61`:
    Pads every CJK character with spaces so `"家庭宿主机"` becomes `"家 庭 宿 主 机"`,
    while keeping Latin/IP/CLI tokens intact.
    """
    if not text:
        return ""
    spaced = _CJK_CHAR_RE.sub(r" \1 ", text)
    return re.sub(r"\s+", " ", spaced).strip()


def compute_effective_chunker_version(ctx: XpkmContext) -> str:
    """Fingerprint chunking + vault indexing exclusion rules so config changes invalidate stale cached chunks."""
    v_cfg = ctx.config.get("vault", {})
    c_cfg = ctx.config.get("chunking", {})
    fingerprint_obj = {
        "chunker": CHUNKER_VERSION,
        "target_chars": int(c_cfg.get("target_chars", 600)),
        "max_chars": int(c_cfg.get("max_chars", 1400)),
        "overlap_chars": int(c_cfg.get("overlap_chars", 80)),
        "repeat_table_header": bool(c_cfg.get("repeat_table_header", True)),
        "exclude_dirs": sorted(str(x).lower() for x in (v_cfg.get("exclude_dirs") or [])),
        "exclude_root_files": sorted(str(x) for x in (v_cfg.get("exclude_root_files") or [])),
        "index_filenames": sorted(str(x) for x in (v_cfg.get("index_filenames") or [])),
        "ignore_globs": sorted(str(x).lower() for x in (v_cfg.get("ignore_globs") or [])),
    }
    digest = hashlib.sha256(json.dumps(fingerprint_obj, sort_keys=True).encode("utf-8")).hexdigest()[:12]
    return f"{CHUNKER_VERSION}:{digest}"


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS pages (
    page_id TEXT PRIMARY KEY,
    brain TEXT NOT NULL,
    domain TEXT NOT NULL,
    topic TEXT NOT NULL,
    is_hub INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'current',
    tags TEXT NOT NULL DEFAULT '[]',
    aliases TEXT NOT NULL DEFAULT '[]',
    source TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL DEFAULT '',
    updated TEXT NOT NULL DEFAULT '',
    review_after TEXT NOT NULL DEFAULT '',
    line_count INTEGER NOT NULL DEFAULT 0,
    mtime_ns INTEGER NOT NULL DEFAULT 0,
    file_size INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL DEFAULT ''
);

CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
    page_key UNINDEXED,
    page_id,
    title,
    summary,
    aliases,
    headings,
    body,
    tokenize='unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS chunks (
    chunk_id TEXT PRIMARY KEY,
    page_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    start_line INTEGER NOT NULL,
    end_line INTEGER NOT NULL,
    heading_path TEXT NOT NULL DEFAULT '',
    contextual_text TEXT NOT NULL,
    body_text TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    embedding BLOB,
    embed_model TEXT,
    embed_dim INTEGER
);

CREATE INDEX IF NOT EXISTS idx_chunks_page_id ON chunks(page_id);

CREATE TABLE IF NOT EXISTS links (
    src TEXT NOT NULL,
    dst TEXT NOT NULL,
    kind TEXT NOT NULL,
    anchor TEXT NOT NULL DEFAULT '',
    link_text TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_links_src ON links(src);
CREATE INDEX IF NOT EXISTS idx_links_dst ON links(dst);

CREATE TABLE IF NOT EXISTS build_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    schema_version INTEGER NOT NULL,
    embed_model TEXT NOT NULL,
    embed_dim INTEGER NOT NULL,
    chunker_version TEXT NOT NULL,
    vault_root TEXT NOT NULL,
    machine_id TEXT NOT NULL,
    blocked_paths_hash TEXT NOT NULL,
    last_indexed_at TEXT NOT NULL
);
"""


def is_missing_fts5_error(exc: BaseException) -> bool:
    """Return True when SQLite raises OperationalError because FTS5 is not compiled into the runtime."""
    return isinstance(exc, sqlite3.OperationalError) and "no such module: fts5" in str(exc).lower()


def ensure_sqlite_fts5_support() -> None:
    """Verify SQLite FTS5 compile support; raise LockOrDependencyError (exit code 4) if unavailable."""
    mem: sqlite3.Connection | None = None
    try:
        mem = sqlite3.connect(":memory:")
        mem.execute("CREATE VIRTUAL TABLE _xpkm_fts5_probe USING fts5(x);")
    except sqlite3.DatabaseError as exc:
        raise LockOrDependencyError(
            f"Mandatory dependency unavailable: SQLite FTS5 extension is not compiled in this Python runtime ({exc})",
            error_code="sqlite_fts5_unavailable",
        ) from exc
    finally:
        if mem is not None:
            try:
                mem.close()
            except Exception:
                pass


def connect_sqlite(db_path: Path, *, read_only: bool = False) -> sqlite3.Connection:
    for p_chk in (db_path.parent, db_path, Path(str(db_path) + "-wal"), Path(str(db_path) + "-shm")):
        if os.path.lexists(p_chk) and is_reparse_or_symlink(p_chk):
            raise ConfigOrArgError(f"Security refusal: SQLite database path {p_chk} cannot be a symlink or junction")
    if read_only:
        uri = f"file:{db_path.as_posix()}?mode=ro"
        conn = sqlite3.connect(uri, uri=True, timeout=5.0, isolation_level=None)
    else:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(db_path), timeout=5.0)
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=5000;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def validate_readonly_db_snapshot(ctx: XpkmContext, conn: sqlite3.Connection) -> tuple[bool, str | None]:
    """
    Shared read-only trust verifier used by `query`, `read --neighbors`, `status`, and `mcp_server`:
    Verifies `.machine-id` (if present), `build_meta` existence, `schema_version`, `chunker_version`,
    `machine_id`, `vault_root`, and `blocked_paths_hash`. Never writes to disk!
    """
    if ctx.machine_id_path.is_file():
        try:
            saved_mid = ctx.machine_id_path.read_text(encoding="utf-8").strip()
            if not saved_mid or saved_mid != ctx.machine_id:
                return (False, "file_machine_id_mismatch")
        except (OSError, UnicodeDecodeError):
            return (False, "file_machine_id_unreadable")

    try:
        bm = conn.execute("SELECT * FROM build_meta WHERE id = 1").fetchone()
    except sqlite3.DatabaseError as exc:
        return (False, f"build_meta_query_failed:{exc}")

    if bm is None:
        return (False, "missing_build_meta")
    if int(bm["schema_version"]) != SCHEMA_VERSION:
        return (False, "schema_version_mismatch")
    expected_cv = compute_effective_chunker_version(ctx)
    if str(bm["chunker_version"]) != expected_cv:
        return (False, "chunker_or_config_version_mismatch")
    if str(bm["machine_id"]) != ctx.machine_id:
        return (False, "db_machine_id_mismatch")
    if os.path.normcase(str(bm["vault_root"])) != os.path.normcase(str(ctx.vault_root)):
        return (False, "vault_root_mismatch")
    if str(bm["blocked_paths_hash"]) != ctx.blocked_paths_hash:
        return (False, "blocked_paths_hash_mismatch")
    return (True, None)


def _now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).astimezone().isoformat(timespec="seconds")


def _vacuum_and_truncate_wal(conn: sqlite3.Connection) -> None:
    """
    Ensure purged blocked rows leave zero residual bytes in either `wiki.db` or `wiki.db-wal`.
    Verifies `PRAGMA wal_checkpoint(TRUNCATE)` returned `busy == 0` and zero remaining uncheckpointed WAL frames!
    """
    row1 = conn.execute("PRAGMA wal_checkpoint(TRUNCATE);").fetchone()
    if row1 is not None and int(row1[0]) != 0:
        raise LockOrDependencyError(
            "Cannot complete privacy WAL purge while concurrent reader holds old WAL snapshot; retry when readers finish."
        )
    conn.execute("VACUUM;")
    row2 = conn.execute("PRAGMA wal_checkpoint(TRUNCATE);").fetchone()
    if row2 is not None and (int(row2[0]) != 0 or int(row2[1]) > 0):
        raise LockOrDependencyError(
            f"WAL truncation incomplete after privacy purge (busy={row2[0]}, log_frames={row2[1]})"
        )


class WikiStore:
    """Transactional manager for `@local/wiki.db` with single-read stat sync and WAL-truncated blocked_paths self-healing."""

    def __init__(self, ctx: XpkmContext):
        self.ctx = ctx

    def _delete_page_rows(self, conn: sqlite3.Connection, page_id: str, *, delete_incoming: bool = False) -> None:
        conn.execute("DELETE FROM pages WHERE page_id = ?", (page_id,))
        conn.execute("DELETE FROM pages_fts WHERE page_key = ?", (page_id,))
        conn.execute("DELETE FROM chunks WHERE page_id = ?", (page_id,))
        if delete_incoming:
            conn.execute("DELETE FROM links WHERE src = ? OR dst = ?", (page_id, page_id))
        else:
            conn.execute("DELETE FROM links WHERE src = ?", (page_id,))

    def _store_outgoing_links(self, conn: sqlite3.Connection, links: list[LinkInfo]) -> None:
        for lk in links:
            if lk.escapes_root or not lk.dst or lk.is_same_file:
                continue
            if is_vault_target_blocked(self.ctx.vault_root, lk.dst, self.ctx.blocked_prefixes):
                continue
            conn.execute(
                "INSERT INTO links (src, dst, kind, anchor, link_text) VALUES (?, ?, ?, ?, ?)",
                (lk.src, lk.dst, lk.kind, lk.anchor, lk.link_text),
            )

    def _ensure_schema_and_self_heal(
        self,
        conn: sqlite3.Connection,
        *,
        db_existed_before_open: bool = True,
    ) -> dict[str, Any]:
        """
        Layer 2 Security Self-Healing:
        - Missing `build_meta` on ANY pre-existing DB file (even 0-table DBs with leftover free pages / WAL!),
          foreign `machine_id`, or changed `schema`/`chunker` fingerprint triggers a complete wipe + FTS rebuild + WAL-truncated `VACUUM`.
        - Changed `blocked_paths_hash` on the same machine purges blocked rows and root-excluded aliases across ALL 4 data tables,
          checking BOTH logical IDs AND realpath symlink targets, plus orphan chunks, then truncates WAL & VACUUMs!
        """
        pre_tables = {
            str(r[0])
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        }
        had_prior_tables = len(pre_tables) > 0

        ensure_sqlite_fts5_support()
        try:
            conn.executescript(SCHEMA_SQL)
        except sqlite3.DatabaseError as exc:
            if is_missing_fts5_error(exc):
                raise LockOrDependencyError(
                    f"Mandatory dependency unavailable: SQLite FTS5 extension is missing ({exc})",
                    error_code="sqlite_fts5_unavailable",
                ) from exc
            raise
        heal_info = {"purged_all": False, "purged_blocked_pages": 0, "reason": None}

        file_mid: str | None = None
        file_mid_corrupt = False
        if self.ctx.machine_id_path.is_file():
            try:
                file_mid = self.ctx.machine_id_path.read_text(encoding="utf-8").strip()
                if not file_mid:
                    file_mid_corrupt = True
            except (OSError, UnicodeDecodeError):
                file_mid = None
                file_mid_corrupt = True

        row = conn.execute("SELECT * FROM build_meta WHERE id = 1").fetchone()
        existing_count = (
            int(conn.execute("SELECT COUNT(*) AS c FROM pages").fetchone()["c"])
            + int(conn.execute("SELECT COUNT(*) AS c FROM chunks").fetchone()["c"])
            + int(conn.execute("SELECT COUNT(*) AS c FROM pages_fts").fetchone()["c"])
            + int(conn.execute("SELECT COUNT(*) AS c FROM links").fetchone()["c"])
        )

        emb_cfg = self.ctx.config.get("embedding", {})
        emb_model = str(emb_cfg.get("model", "qwen3-embedding-4b"))
        emb_dim = int(emb_cfg.get("dimensions", 2560))
        effective_cv = compute_effective_chunker_version(self.ctx)

        def _mark_purge_pending(*, full_wipe: bool) -> None:
            conn.execute(
                """
                INSERT INTO build_meta (
                    id, schema_version, embed_model, embed_dim, chunker_version,
                    vault_root, machine_id, blocked_paths_hash, last_indexed_at
                ) VALUES (1, ?, ?, ?, ?, ?, ?, '__PURGE_PENDING__', '')
                ON CONFLICT(id) DO UPDATE SET
                    chunker_version = CASE WHEN ? THEN '__PURGE_PENDING__' ELSE build_meta.chunker_version END,
                    blocked_paths_hash = '__PURGE_PENDING__'
                """,
                (
                    SCHEMA_VERSION,
                    emb_model,
                    emb_dim,
                    "__PURGE_PENDING__" if full_wipe else effective_cv,
                    str(self.ctx.vault_root),
                    self.ctx.machine_id,
                    1 if full_wipe else 0,
                ),
            )

        need_full_wipe = False
        reason: str | None = None

        if row is None:
            if db_existed_before_open or had_prior_tables or existing_count > 0:
                need_full_wipe = True
                reason = "untrusted_db_missing_build_meta"
            elif file_mid_corrupt or (file_mid is not None and file_mid != self.ctx.machine_id):
                need_full_wipe = True
                reason = "file_machine_id_mismatch"
        else:
            if int(row["schema_version"]) != SCHEMA_VERSION or str(row["chunker_version"]) != effective_cv:
                need_full_wipe = True
                reason = "schema_or_chunker_config_changed"
            elif str(row["machine_id"]) != self.ctx.machine_id:
                need_full_wipe = True
                reason = "db_machine_id_mismatch"
            elif file_mid_corrupt or (file_mid is not None and file_mid != self.ctx.machine_id):
                need_full_wipe = True
                reason = "file_machine_id_mismatch"
            elif os.path.normcase(str(row["vault_root"])) != os.path.normcase(str(self.ctx.vault_root)):
                need_full_wipe = True
                reason = "vault_root_changed"

        if need_full_wipe:
            with conn:
                conn.execute("DELETE FROM pages;")
                conn.execute("DELETE FROM pages_fts;")
                conn.execute("DELETE FROM chunks;")
                conn.execute("DELETE FROM links;")
                conn.execute("INSERT INTO pages_fts(pages_fts) VALUES ('rebuild');")
                _mark_purge_pending(full_wipe=True)
            _vacuum_and_truncate_wal(conn)
            heal_info["purged_all"] = True
            heal_info["reason"] = reason

        elif row is not None and str(row["blocked_paths_hash"]) != self.ctx.blocked_paths_hash:
            # Check ALL table IDs (`pages`, `chunks`, `pages_fts`, `links`) against logical + realpath blocked_paths!
            cand_pids: set[str] = set()
            for r in conn.execute("SELECT page_id FROM pages").fetchall():
                cand_pids.add(str(r["page_id"]))
            for r in conn.execute("SELECT DISTINCT page_id FROM chunks").fetchall():
                cand_pids.add(str(r["page_id"]))
            for r in conn.execute("SELECT DISTINCT page_key FROM pages_fts").fetchall():
                cand_pids.add(str(r["page_key"]))

            exclude_root = set(self.ctx.config.get("vault", {}).get("exclude_root_files", ["Home.md"]))
            excluded_root_reals = build_excluded_root_realpaths(self.ctx.vault_root, exclude_root)

            def _is_pid_disallowed(cand_pid: str) -> bool:
                if is_vault_target_blocked(self.ctx.vault_root, cand_pid, self.ctx.blocked_prefixes):
                    return True
                cand_fp = self.ctx.vault_root / Path(*cand_pid.split("/"))
                return is_excluded_root_target(cand_fp, cand_pid, exclude_root, excluded_root_reals)

            to_purge = [pid for pid in cand_pids if _is_pid_disallowed(pid)]
            all_link_rows = conn.execute("SELECT rowid, src, dst FROM links").fetchall()
            blocked_link_rowids = [
                int(lr["rowid"])
                for lr in all_link_rows
                if _is_pid_disallowed(str(lr["src"])) or (str(lr["dst"]) and _is_pid_disallowed(str(lr["dst"])))
            ]
            with conn:
                for pid in to_purge:
                    self._delete_page_rows(conn, pid, delete_incoming=True)
                for rid in blocked_link_rowids:
                    conn.execute("DELETE FROM links WHERE rowid = ?", (rid,))
                conn.execute("DELETE FROM chunks WHERE page_id NOT IN (SELECT page_id FROM pages);")
                conn.execute("INSERT INTO pages_fts(pages_fts) VALUES ('rebuild');")
                _mark_purge_pending(full_wipe=False)
            heal_info["purged_blocked_pages"] = len(to_purge)
            heal_info["reason"] = "blocked_paths_hash_changed"

        if file_mid_corrupt or file_mid != self.ctx.machine_id:
            atomic_write_text(self.ctx.machine_id_path, self.ctx.machine_id + "\n", eol="\n")

        with conn:
            conn.execute(
                """
                INSERT INTO build_meta (
                    id, schema_version, embed_model, embed_dim, chunker_version,
                    vault_root, machine_id, blocked_paths_hash, last_indexed_at
                ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    schema_version = excluded.schema_version,
                    embed_model = excluded.embed_model,
                    embed_dim = excluded.embed_dim,
                    chunker_version = excluded.chunker_version,
                    vault_root = excluded.vault_root,
                    machine_id = excluded.machine_id,
                    blocked_paths_hash = excluded.blocked_paths_hash
                """,
                (
                    SCHEMA_VERSION,
                    emb_model,
                    emb_dim,
                    effective_cv,
                    str(self.ctx.vault_root),
                    self.ctx.machine_id,
                    # Keep readers on the file fallback until visible pages
                    # have also been projected under the new reference policy.
                    "__PURGE_PENDING__" if heal_info["reason"] == "blocked_paths_hash_changed"
                    else self.ctx.blocked_paths_hash,
                    row["last_indexed_at"] if (row is not None and not need_full_wipe) else "",
                ),
            )
        return heal_info

    def scan_indexable_files(self) -> list[tuple[Path, str, int, int]]:
        """
        Fast ~2ms `stat` scan of formal indexable `.md` files:
        - Enforces `blocked_paths` (case-insensitive + realpath symlink/junction escape check).
        - Excludes `exclude_dirs`, `ignore_globs`, `exclude_root_files` (`Home.md`),
          and exact-case `index_filenames` (`@INDEX.md`, without hurting lowercase `index.md` on NTFS!).
        """
        v_cfg = self.ctx.config.get("vault", {})
        exclude_dirs = v_cfg.get("exclude_dirs", [])
        ignore_globs = v_cfg.get("ignore_globs", [])
        exclude_root = set(v_cfg.get("exclude_root_files", ["Home.md"]))
        excluded_root_reals = build_excluded_root_realpaths(self.ctx.vault_root, exclude_root)
        index_names_exact = set(v_cfg.get("index_filenames", ["@INDEX.md"]))

        results: list[tuple[Path, str, int, int]] = []
        for fpath, rel_posix in walk_vault_files(
            self.ctx.vault_root,
            blocked_prefixes=self.ctx.blocked_prefixes,
            exclude_dirs=exclude_dirs,
            ignore_globs=ignore_globs,
            suffixes=(".md",),
        ):
            if is_excluded_root_target(fpath, rel_posix, exclude_root, excluded_root_reals):
                continue
            if fpath.name in index_names_exact:
                continue
            try:
                st = fpath.stat()
            except OSError:
                continue
            results.append((fpath, rel_posix, int(st.st_mtime_ns), int(st.st_size)))
        return results

    def sync_index(
        self,
        *,
        incremental: bool = True,
        compute_embeddings: bool = True,
        force_embed: bool = False,
        unload_after: bool = False,
        is_auto_query_sync: bool = False,
    ) -> dict[str, Any]:
        """
        Synchronize `pages`, `pages_fts`, `chunks`, `links`, and optionally vector `embedding` BLOBs
        in a single atomic SQLite write transaction (no empty intermediate state, single-read file buffer).
        """
        t0 = time.perf_counter()
        idx_cfg = self.ctx.config.get("index", {})
        chk_cfg = self.ctx.config.get("chunking", {})
        emb_cfg = self.ctx.config.get("embedding", {})

        lock_timeout = float(idx_cfg.get("lock_timeout_s", 5.0))
        settle_s = float(idx_cfg.get("settle_seconds", 2.0))
        inline_max_pages = int(idx_cfg.get("inline_embed_max_pages", 10))

        target_chars = int(chk_cfg.get("target_chars", 600))
        max_chars = int(chk_cfg.get("max_chars", 1400))
        overlap_chars = int(chk_cfg.get("overlap_chars", 80))
        repeat_table_header = bool(chk_cfg.get("repeat_table_header", True))

        emb_model = str(emb_cfg.get("model", "qwen3-embedding-4b"))
        emb_dim = int(emb_cfg.get("dimensions", 2560))

        with FileLock(self.ctx.lock_path, timeout_s=lock_timeout) as lock:
            wal_p = Path(str(self.ctx.db_path) + "-wal")
            shm_p = Path(str(self.ctx.db_path) + "-shm")
            db_existed_before_open = (
                os.path.lexists(self.ctx.db_path) or os.path.lexists(wal_p) or os.path.lexists(shm_p)
            )
            conn = connect_sqlite(self.ctx.db_path, read_only=False)
            try:
                heal_info = self._ensure_schema_and_self_heal(conn, db_existed_before_open=db_existed_before_open)
                # Even unchanged files may gain/lose visible metadata or references.
                # Reuse vectors by projected chunk hash, never by the original file hash.
                refresh_policy = heal_info["reason"] == "blocked_paths_hash_changed"
                if refresh_policy:
                    incremental = False

                exclude_root = set(self.ctx.config.get("vault", {}).get("exclude_root_files", ["Home.md"]))
                excluded_root_reals = build_excluded_root_realpaths(self.ctx.vault_root, exclude_root)

                prev_pages: dict[str, tuple[int, int, str]] = {}
                for r in conn.execute("SELECT page_id, mtime_ns, file_size, content_hash FROM pages").fetchall():
                    prev_pages[str(r["page_id"])] = (int(r["mtime_ns"]), int(r["file_size"]), str(r["content_hash"]))

                # Only reuse valid finite embeddings from non-blocked, non-root-excluded pages!
                cached_blobs: dict[str, bytes] = {}
                if not force_embed:
                    for cr in conn.execute(
                        """
                        SELECT c.page_id, c.content_hash, c.embedding
                        FROM chunks c
                        JOIN pages p ON p.page_id = c.page_id
                        WHERE c.embedding IS NOT NULL AND c.embed_model = ? AND c.embed_dim = ?
                        """,
                        (emb_model, emb_dim),
                    ).fetchall():
                        cpid = str(cr["page_id"])
                        if is_vault_target_blocked(self.ctx.vault_root, cpid, self.ctx.blocked_prefixes):
                            continue
                        if is_excluded_root_target(
                            self.ctx.vault_root / Path(*cpid.split("/")), cpid, exclude_root, excluded_root_reals
                        ):
                            continue
                        blob = bytes(cr["embedding"])
                        try:
                            unpack_f32(blob, emb_dim)
                            cached_blobs[str(cr["content_hash"])] = blob
                        except ValueError:
                            continue

                disk_files = self.scan_indexable_files()
                disk_ids = {rel for _, rel, _, _ in disk_files}
                deleted_ids = sorted(set(prev_pages.keys()) - disk_ids)

                added_pages = 0
                updated_pages = 0
                unchanged_pages = 0
                unsettled_page_ids: set[str] = set()
                now_ns = time.time_ns()
                settle_ns = int(max(0.0, settle_s) * 1_000_000_000)

                # Single transaction for full or incremental FTS/pages/chunks/links update (zero visible empty intermediate window!)
                with conn:
                    if not incremental:
                        conn.execute("DELETE FROM pages;")
                        conn.execute("DELETE FROM pages_fts;")
                        conn.execute("DELETE FROM chunks;")
                        conn.execute("DELETE FROM links;")
                        existing_for_diff: dict[str, tuple[int, int, str]] = {}
                    else:
                        existing_for_diff = prev_pages
                        for pid in deleted_ids:
                            self._delete_page_rows(conn, pid, delete_incoming=True)

                    for fpath, page_id, mtime_ns, file_size in disk_files:
                        if is_vault_target_blocked(self.ctx.vault_root, page_id, self.ctx.blocked_prefixes):
                            continue
                        if is_auto_query_sync and (now_ns - mtime_ns) < settle_ns:
                            unsettled_page_ids.add(page_id)

                        prev = existing_for_diff.get(page_id)
                        if (incremental and prev is not None and prev[0] == mtime_ns and prev[1] == file_size
                                and not force_embed):
                            unchanged_pages += 1
                            continue

                        # Single read of `raw_bytes` + post-stat re-check so hash and parsed text come from the exact same byte buffer!
                        try:
                            raw_bytes = fpath.read_bytes()
                            st_after = fpath.stat()
                            mtime_ns = int(st_after.st_mtime_ns)
                            file_size = len(raw_bytes)
                        except OSError:
                            continue

                        content_hash = hashlib.sha256(raw_bytes).hexdigest()
                        if incremental and prev is not None and prev[2] == content_hash and not force_embed:
                            conn.execute(
                                "UPDATE pages SET mtime_ns = ?, file_size = ? WHERE page_id = ?",
                                (mtime_ns, file_size, page_id),
                            )
                            unchanged_pages += 1
                            continue

                        text, _, _ = decode_bytes_with_eol(raw_bytes, strict_utf8=False)
                        parsed, _ = parse_visible_page(self.ctx, page_id, text)
                        page_chunks = chunk_parsed_page(
                            parsed,
                            target_chars=target_chars,
                            max_chars=max_chars,
                            overlap_chars=overlap_chars,
                            repeat_table_header=repeat_table_header,
                        )

                        if incremental:
                            self._delete_page_rows(conn, page_id, delete_incoming=False)
                        conn.execute(
                            """
                            INSERT INTO pages (
                                page_id, brain, domain, topic, is_hub, title, summary, type, status,
                                tags, aliases, source, created, updated, review_after,
                                line_count, mtime_ns, file_size, content_hash
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                page_id,
                                parsed.brain,
                                parsed.domain,
                                parsed.topic,
                                1 if parsed.is_hub else 0,
                                parsed.title,
                                parsed.summary,
                                parsed.page_type,
                                parsed.status,
                                json.dumps(parsed.tags, ensure_ascii=False),
                                json.dumps(parsed.aliases, ensure_ascii=False),
                                parsed.source,
                                parsed.created,
                                parsed.updated,
                                parsed.review_after,
                                parsed.line_count,
                                mtime_ns,
                                file_size,
                                content_hash,
                            ),
                        )

                        headings_joined = "\n".join(h.clean_text for h in parsed.headings)
                        body_joined = "\n".join(
                            line for line in parsed.cleaned_lines[parsed.frontmatter_end_line :] if line.strip()
                        )
                        conn.execute(
                            """
                            INSERT INTO pages_fts (page_key, page_id, title, summary, aliases, headings, body)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                page_id,
                                cjk_tokenize(page_id.replace("/", " ").replace("-", " ")),
                                cjk_tokenize(parsed.title),
                                cjk_tokenize(parsed.summary),
                                cjk_tokenize(" ".join(parsed.aliases)),
                                cjk_tokenize(headings_joined),
                                cjk_tokenize(body_joined),
                            ),
                        )

                        for ch in page_chunks:
                            reused_blob = cached_blobs.get(ch.content_hash) if not force_embed else None
                            conn.execute(
                                """
                                INSERT INTO chunks (
                                    chunk_id, page_id, chunk_index, start_line, end_line,
                                    heading_path, contextual_text, body_text, content_hash,
                                    embedding, embed_model, embed_dim
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                                """,
                                (
                                    ch.chunk_id,
                                    ch.page_id,
                                    ch.chunk_index,
                                    ch.start_line,
                                    ch.end_line,
                                    ch.heading_path,
                                    ch.contextual_text,
                                    ch.body_text,
                                    ch.content_hash,
                                    reused_blob,
                                    emb_model if reused_blob is not None else None,
                                    emb_dim if reused_blob is not None else None,
                                ),
                            )

                        self._store_outgoing_links(conn, parsed.links)

                        if page_id not in prev_pages:
                            added_pages += 1
                        else:
                            updated_pages += 1

                    # Guarantee zero orphan chunks remain from any historic edge case
                    conn.execute("DELETE FROM chunks WHERE page_id NOT IN (SELECT page_id FROM pages);")
                    if refresh_policy:
                        conn.execute("INSERT INTO pages_fts(pages_fts) VALUES ('rebuild');")

                if refresh_policy:
                    _vacuum_and_truncate_wal(conn)
                    with conn:
                        conn.execute("UPDATE build_meta SET blocked_paths_hash=? WHERE id=1", (self.ctx.blocked_paths_hash,))

                # Determine pending vector chunks strictly via `JOIN pages` on authorized pages
                if force_embed and compute_embeddings:
                    pending_rows = conn.execute(
                        """
                        SELECT c.chunk_id, c.page_id, c.contextual_text
                        FROM chunks c
                        JOIN pages p ON p.page_id = c.page_id
                        ORDER BY c.page_id, c.chunk_index
                        """
                    ).fetchall()
                else:
                    pending_rows = conn.execute(
                        """
                        SELECT c.chunk_id, c.page_id, c.contextual_text
                        FROM chunks c
                        JOIN pages p ON p.page_id = c.page_id
                        WHERE c.embedding IS NULL OR c.embed_model IS NOT ? OR c.embed_dim IS NOT ?
                        ORDER BY c.page_id, c.chunk_index
                        """,
                        (emb_model, emb_dim),
                    ).fetchall()

                eligible_rows = [
                    r
                    for r in pending_rows
                    if not (is_auto_query_sync and str(r["page_id"]) in unsettled_page_ids)
                    and not is_vault_target_blocked(self.ctx.vault_root, str(r["page_id"]), self.ctx.blocked_prefixes)
                ]
                eligible_pages = {str(r["page_id"]) for r in eligible_rows}

                embedded_chunks = 0
                embed_error: str | None = None
                if force_embed and compute_embeddings and not bool(emb_cfg.get("enabled", True)):
                    raise LockOrDependencyError(
                        "Mandatory dependency unavailable: --force-embed requested while embedding.enabled is false."
                    )

                should_embed = (
                    compute_embeddings
                    and bool(emb_cfg.get("enabled", True))
                    and (
                        force_embed
                        or (
                            len(eligible_rows) > 0
                            and (not is_auto_query_sync or len(eligible_pages) <= inline_max_pages)
                        )
                    )
                )

                if should_embed:
                    emb_client = EmbeddingClient(self.ctx.config)
                    try:
                        if eligible_rows:
                            texts = [str(r["contextual_text"]) for r in eligible_rows]
                            blobs = emb_client.embed_documents(texts)
                            with conn:
                                for r, blob in zip(eligible_rows, blobs):
                                    conn.execute(
                                        "UPDATE chunks SET embedding = ?, embed_model = ?, embed_dim = ? WHERE chunk_id = ?",
                                        (blob, emb_model, emb_dim, str(r["chunk_id"])),
                                    )
                            embedded_chunks = len(blobs)
                        elif force_embed:
                            # Even on a 0-chunk vault, `--force-embed` verifies mandatory embedding service availability
                            emb_client.embed_documents(["healthcheck"])
                        if unload_after or bool(emb_cfg.get("unload_after_index", False)):
                            emb_client.unload()
                    except InferenceServiceError as exc:
                        if force_embed:
                            raise LockOrDependencyError(
                                f"Mandatory embedding service failed under --force-embed: {exc}"
                            ) from exc
                        embed_error = str(exc)

                pending_after = int(
                    conn.execute(
                        """
                        SELECT COUNT(*) AS c
                        FROM chunks c
                        JOIN pages p ON p.page_id = c.page_id
                        WHERE c.embedding IS NULL OR c.embed_model IS NOT ? OR c.embed_dim IS NOT ?
                        """,
                        (emb_model, emb_dim),
                    ).fetchone()["c"]
                )
                total_pages = int(conn.execute("SELECT COUNT(*) AS c FROM pages").fetchone()["c"])
                total_chunks = int(conn.execute("SELECT COUNT(*) AS c FROM chunks").fetchone()["c"])
                total_links = int(conn.execute("SELECT COUNT(*) AS c FROM links").fetchone()["c"])

                indexed_at = _now_iso()
                if added_pages or updated_pages or deleted_ids or embedded_chunks or not incremental or heal_info["reason"]:
                    with conn:
                        conn.execute("UPDATE build_meta SET last_indexed_at = ? WHERE id = 1", (indexed_at,))
                else:
                    bm = conn.execute("SELECT last_indexed_at FROM build_meta WHERE id = 1").fetchone()
                    indexed_at = str(bm["last_indexed_at"]) if bm and bm["last_indexed_at"] else indexed_at

                if deleted_ids:
                    try:
                        conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
                    except sqlite3.DatabaseError:
                        pass

                elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                return {
                    "ok": True,
                    "db_path": str(self.ctx.db_path),
                    "incremental": incremental,
                    "added_pages": added_pages,
                    "updated_pages": updated_pages,
                    "deleted_pages": len(deleted_ids),
                    "unchanged_pages": unchanged_pages,
                    "embedded_chunks": embedded_chunks,
                    "pending_vectors": pending_after,
                    "total_pages": total_pages,
                    "total_chunks": total_chunks,
                    "total_links": total_links,
                    "last_indexed_at": indexed_at,
                    "recovered_stale_pid": lock.recovered_stale_pid,
                    "self_heal": heal_info,
                    "embed_warning": embed_error,
                    "elapsed_ms": elapsed_ms,
                }
            finally:
                conn.close()
