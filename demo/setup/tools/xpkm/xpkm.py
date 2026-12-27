#!/usr/bin/env python3
"""XPKM Unified Deterministic CLI (unified exit codes 0/1/2/3/4)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Sequence

if __name__ == "__main__":
    sys.dont_write_bytecode = True

from xpkm_core import __version__
from xpkm_core.clipper import run_clip
from xpkm_core.config import XpkmContext, load_xpkm_context, resolve_vault_root
from xpkm_core.directory import maintain_directories
from xpkm_core.fix import WHITELIST_FIX_RULES, run_fix
from xpkm_core.lint import run_lint
from xpkm_core.migrator import run_migrate
from xpkm_core.ops import (
    VALID_LOG_KINDS,
    run_doctor,
    run_home,
    run_init,
    run_log,
    run_navigation,
    run_read,
    run_rename,
    run_status,
)
from xpkm_core.safety import (
    EXIT_BLOCKED_PATH,
    EXIT_CHECK_FAILED,
    EXIT_LOCK_OR_DEP,
    EXIT_OK,
    EXIT_USAGE_OR_CONFIG,
    ConfigOrArgError,
    XpkmError,
)
from xpkm_core.search import SearchFilters, execute_query
from xpkm_core.store import WikiStore


class _CliArgumentParser(argparse.ArgumentParser):
    """Ensure argparse errors raise ConfigOrArgError (exit code 2) so `--json` receives structured JSON errors."""

    def error(self, message: str) -> None:
        raise ConfigOrArgError(message)


def _positive_int(raw: str) -> int:
    try:
        val = int(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"Expected positive integer, got {raw!r}") from exc
    if val <= 0:
        raise argparse.ArgumentTypeError(f"Expected integer >= 1, got {val}")
    return val


def _configure_utf8_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        reconf = getattr(stream, "reconfigure", None)
        if callable(reconf):
            try:
                reconf(encoding="utf-8", errors="replace")
            except Exception:
                pass


def _build_common_parent(*, is_subparser: bool) -> argparse.ArgumentParser:
    default_val = argparse.SUPPRESS if is_subparser else None
    p = _CliArgumentParser(add_help=False)
    p.add_argument("--vault", default=default_val, help="Explicit vault root directory (highest priority)")
    p.add_argument("--config-dir", default=default_val, help="Optional override for @config/ directory")
    p.add_argument("--local-dir", default=default_val, help="Optional override for @local/ cache directory")
    if is_subparser:
        p.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="Emit machine-readable JSON")
    else:
        p.add_argument("--json", action="store_true", default=False, help="Emit machine-readable JSON")
    return p


def build_parser() -> _CliArgumentParser:
    top_common = _build_common_parent(is_subparser=False)
    sub_common = _build_common_parent(is_subparser=True)

    parser = _CliArgumentParser(
        prog="xpkm",
        description="XPKM — Personal Knowledge Manager",
        parents=[top_common],
    )
    parser.add_argument("--version", action="version", version=f"xpkm {__version__}")
    sub = parser.add_subparsers(dest="command")

    # 1. init
    p_init = sub.add_parser("init", parents=[sub_common], help="Idempotently initialize XPKM vault structure")
    p_init.add_argument("--force", action="store_true", help="Refresh template files (preserving local blocked_paths)")

    # 2. index
    p_index = sub.add_parser("index", parents=[sub_common], help="Build or incrementally update SQLite FTS5 + Vector index")
    p_index.add_argument("--incremental", action="store_true", help="Fast stat-based incremental update & fill pending_vectors")
    g_emb = p_index.add_mutually_exclusive_group()
    g_emb.add_argument("--force-embed", action="store_true", help="Recompute all chunk embeddings even if cached")
    g_emb.add_argument("--no-embed", action="store_true", help="Build FTS5 and links graph without calling embedding endpoint")
    p_index.add_argument("--unload", action="store_true", help="Unload embedding model on llama-swap after indexing")

    # 3. query
    p_query = sub.add_parser("query", parents=[sub_common], help="Hybrid retrieval, 1-hop links and related Topic/Domain pages")
    p_query.add_argument("q", help="Search query string")
    p_query.add_argument("--brain", help="Filter by Brain directory")
    p_query.add_argument("--domain", help="Domain name or path prefix such as study/graphics/rendering")
    p_query.add_argument("--type", dest="page_type", help="Filter by exact frontmatter type (use --type diary for daily logs)")
    p_query.add_argument("--status", help="Filter by frontmatter status (current/draft/stale/deprecated)")
    p_query.add_argument("--tag", help="Filter by tag")
    p_query.add_argument("--top-k", type=_positive_int, help="Maximum hits to return (>= 1; default judge.top_k_out = 6)")
    p_query.add_argument(
        "--mode",
        choices=("auto", "tree", "fts", "vec", "hybrid", "rerank", "hybrid+d3-nano"),
        default="auto",
        help="auto uses the available channels; tree reads @INDEX.md and notes without a database or models",
    )
    p_query.add_argument("--raw-only", action="store_true", help="Isolated search strictly inside @raw/")
    p_query.add_argument("--no-sync", action="store_true", help="Read-only mode: skip stat sync and never write to wiki.db")

    # 4. read
    p_read = sub.add_parser("read", parents=[sub_common], help="Read page lines safely under blocked_paths protection")
    p_read.add_argument("page_id", help="Vault-relative page path (e.g. home-lab/devices/nas.md)")
    p_read.add_argument("--lines", dest="lines_spec", help="1-based inclusive line range 'a-b' (e.g. 1-60)")
    p_read.add_argument("--neighbors", action="store_true", help="Include bidirectional 1-hop page graph neighbors")
    p_read.add_argument("--raw", action="store_true", help="Allow reading untrusted source files under @raw/")

    # 5. clip
    p_clip = sub.add_parser("clip", parents=[sub_common], help="Clip static HTTP(S) URL or local file into @raw/")
    p_clip.add_argument("source", help="HTTP(S) URL or local file path")
    p_clip.add_argument(
        "--source-url",
        help="Attribute local UTF-8 Markdown to an HTTP(S) page without fetching it",
    )
    p_clip.add_argument("--slug", help="Custom filename slug")
    p_clip.add_argument("--note", default="", help="Optional context note attached to raw clip")
    p_clip.add_argument("--tags", default="", help="Comma-separated tags")
    p_clip.add_argument("--raw-subdir", choices=("clips", "files", "legacy"), default="clips")
    p_clip.add_argument("--dry-run", action="store_true", help="Preview without writing to @raw/")

    # 6. lint
    p_lint = sub.add_parser("lint", parents=[sub_common], help="Run all 11 deterministic wiki health checks")
    p_lint.add_argument("--check", action="store_true", help="CI/gate check flag (exits 1 on any error-severity issue)")
    p_lint.add_argument("--strict", action="store_true", help="Check Brain/Domain/[Topic]/slug.md and direct @INDEX.md navigation at every level")

    # 7. fix
    p_fix = sub.add_parser("fix", parents=[sub_common], help="Safe mechanical Markdown fixer (default --dry-run)")
    g_fix = p_fix.add_mutually_exclusive_group()
    g_fix.add_argument("--dry-run", action="store_true", help="Preview changes without modifying disk (default)")
    g_fix.add_argument("--apply", action="store_true", help="Atomically write mechanical fixes preserving EOL & BOM")
    p_fix.add_argument("--rules", default="", help=f"Comma-separated subset of {','.join(WHITELIST_FIX_RULES)}")
    p_fix.add_argument("--fill-updated", action="store_true", help="Fill missing `updated:` in valid YAML frontmatter")

    # 8. rename
    p_ren = sub.add_parser("rename", parents=[sub_common], help="Rename a page, Topic, or Domain and rewrite relative links")
    p_ren.add_argument("old", nargs="?", help="Old vault-relative page path")
    p_ren.add_argument("new", nargs="?", help="New vault-relative page path")
    p_ren.add_argument("--with-children", action="store_true", help="Move a legacy Hub together with its sibling directory")
    p_ren.add_argument("--page-only", action="store_true", help="Move only the Markdown page, leaving any sibling directory intact")
    p_ren.add_argument("--from-topic", help="Source Topic directory (brain/domain/topic)")
    p_ren.add_argument("--to-topic", help="Destination Topic directory (brain/domain/new-topic)")
    p_ren.add_argument("--from-domain", help="Batch move source domain directory")
    p_ren.add_argument("--to-domain", help="Batch move destination domain directory")
    g_ren = p_ren.add_mutually_exclusive_group()
    g_ren.add_argument("--dry-run", action="store_true", help="Preview moves and link rewrites (default)")
    g_ren.add_argument("--apply", action="store_true", help="Apply move, link rewrites, backup manifest, and index refresh")

    # 9. migrate
    p_mig = sub.add_parser("migrate", parents=[sub_common], help="Non-destructive vault migration & [[wikilink]] converter")
    p_mig.add_argument("--source", required=True, help="Read-only source vault/directory")
    p_mig.add_argument("--to", required=True, help="Output target directory (must be distinct from --source)")
    p_mig.add_argument("--map", dest="map_yaml", help="Optional YAML mapping & exclusion config")
    p_mig.add_argument("--no-convert-ad", action="store_true", help="Keep legacy ```ad-* codeblocks unconverted")
    g_mig = p_mig.add_mutually_exclusive_group()
    g_mig.add_argument("--dry-run", action="store_true", help="Preview migration plan and report (default)")
    g_mig.add_argument("--apply", action="store_true", help="Write migrated pages, assets, and redirect manifest to --to")

    # 10. home
    p_home = sub.add_parser("home", parents=[sub_common], help="Generate or check derived root Home.md")
    g_home = p_home.add_mutually_exclusive_group()
    g_home.add_argument("--dry-run", action="store_true", help="Preview generated Home.md (default)")
    g_home.add_argument("--apply", action="store_true", help="Atomically write Home.md (refuses if blocked_paths conflicts)")
    g_home.add_argument("--check", action="store_true", help="Exit 0 if Home.md is up-to-date, 1 otherwise")

    # 11. log
    p_log = sub.add_parser("log", parents=[sub_common], help="Append structured milestone entry to @logs/log.md")
    p_log.add_argument("summary", help="Concise structural or decision change summary")
    p_log.add_argument("--kind", choices=VALID_LOG_KINDS, default="structure")
    p_log.add_argument("--links", default="", help="Comma-separated related vault page paths")

    # 12. status
    sub.add_parser("status", parents=[sub_common], help="Display vault page counts, chunk/vector status, and lock state")

    # 13. doctor
    p_doctor = sub.add_parser("doctor", parents=[sub_common], help="Check vault, DB, privacy, and configured models")
    p_doctor.add_argument("--offline", action="store_true", help="Check local state without contacting model endpoints")

    p_dirs = sub.add_parser("directories", parents=[sub_common], help="Preview locally generated @INDEX.md files")
    dirs_mode = p_dirs.add_mutually_exclusive_group()
    dirs_mode.add_argument("--dry-run", action="store_true", help="Preview only (default)")
    dirs_mode.add_argument("--apply", action="store_true", help="Rebuild @INDEX.md from direct links, backing up custom text first")

    nav = sub.add_parser("navigation", parents=[sub_common], help="Reconcile local @INDEX.md pages and the generated Home.md")
    nav_mode = nav.add_mutually_exclusive_group()
    nav_mode.add_argument("--dry-run", action="store_true", help="Preview only (default)")
    nav_mode.add_argument("--apply", action="store_true", help="Regenerate locally, backing up legacy navigation first")

    return parser


def _print_human(command: str, data: dict[str, Any]) -> None:
    if command in ("directories", "navigation"):
        print(f"[xpkm {command}] {'updated' if data['applied'] else 'preview'}: {len(data['changed'])}")
        for path in data["changed"]:
            print(f"  {'+' if path in data['created'] else '~'} {path}")
        for warning in data["warnings"]:
            print(f"  ! {warning}")
        return
    if command == "query":
        print(f"[xpkm query] mode={data['mode']} low_confidence={data['low_confidence']} ({data['elapsed_ms']} ms)")
        for w in data.get("warnings", []):
            print(f"  ! warning: {w}")
        hits = data.get("hits", [])
        if not hits:
            print("  (0 hits)")
        for idx, h in enumerate(hits, start=1):
            print(
                f"  {idx}. {h['page_id']}:{h['start_line']}-{h['end_line']} "
                f"[score={h['score']}] ({h.get('heading_path', '')})"
            )
            snip = str(h.get("snippet", "")).replace("\n", " ")[:140]
            if snip:
                print(f"     {snip}")
            if h.get("index_path"):
                print("     " + " > ".join(h["index_path"]))
        if data.get("low_confidence"):
            for hint in data.get("navigation", {}).get("candidates", [])[:3]:
                print(f"  Directory hint (verify with read): {hint['page_id']}")
        nb = data.get("neighbors_1hop", [])
        if nb:
            nb_str = ", ".join(f"{n['page_id']}({n['direction']})" for n in nb[:6])
            print(f"  1-hop neighbors: {nb_str}")
        for page in data.get("related_pages", []):
            print(
                f"  Related ({page['relation']}, cosine={page['similarity']}): "
                f"{page['page_id']} [{page['status']}] via {page['via']}"
            )
        return

    if command == "read":
        print(
            f"[xpkm read] {data['page_id']} (lines {data['start_line']}-{data['end_line']}/{data['total_lines']}, "
            f"status={data['status']}, updated={data['updated'] or '-'})"
        )
        for w in data.get("warnings", []):
            print(f"  ! warning: {w}")
        print("---")
        print(data.get("content", ""))
        if data.get("neighbors_1hop"):
            print("---")
            print("1-hop neighbors:", ", ".join(f"{n['page_id']}({n['direction']})" for n in data["neighbors_1hop"]))
        return

    if command == "lint":
        s = data["summary"]
        print(
            f"[xpkm lint] mode={data['mode']} scanned={data['scanned_pages']} "
            f"errors={s['error']} warnings={s['warn']} info={s['info']}"
        )
        for iss in data.get("issues", [])[:60]:
            print(f"  [{iss['severity'].upper()}] {iss['rule']} {iss['page_id']}:{iss['line']} — {iss['message']}")
        if len(data.get("issues", [])) > 60:
            print(f"  ... ({len(data['issues']) - 60} more; pass --json for full list)")
        return

    if command == "doctor":
        s = data["summary"]
        print(f"[xpkm doctor] ok={data['ok']} errors={s['error']} warnings={s['warn']}")
        for c in data.get("checks", []):
            print(f"  [{c['status'].upper():5s}] {c['check']}: {c['detail']}")
        return

    if command == "status":
        idx = data["index"]
        print(f"[xpkm status] vault={data['vault_root']} ({data['root_source']})")
        print(
            f"  disk_pages={data['disk_pages']} db_exists={data['db_exists']} trusted={idx['snapshot_trusted']} "
            f"indexed_pages={idx['indexed_pages']} chunks={idx['chunks']} pending_vectors={idx['pending_vectors']}"
        )
        print(f"  models={data['model_mode']} blocked_paths={data['blocked_paths']} lock={data['lock']['status']}")
        return

    if command == "index":
        print(
            f"[xpkm index] pages={data['total_pages']} (+{data['added_pages']}/~{data['updated_pages']}/-{data['deleted_pages']}) "
            f"chunks={data['total_chunks']} embedded={data['embedded_chunks']} pending={data['pending_vectors']} ({data['elapsed_ms']} ms)"
        )
        if data.get("embed_warning"):
            print(f"  ! embed_warning: {data['embed_warning']}")
        return

    print(json.dumps(data, ensure_ascii=False, indent=2))


def main(argv: Sequence[str] | None = None) -> int:
    _configure_utf8_stdio()
    raw_args = list(sys.argv[1:] if argv is None else argv)
    want_json = "--json" in raw_args

    try:
        parser = build_parser()
        args = parser.parse_args(raw_args)
        want_json = bool(getattr(args, "json", False)) or want_json
        cmd = args.command
        if not cmd:
            raise ConfigOrArgError("Missing subcommand. Run `xpkm --help` for available commands.")

        script_file = Path(__file__).resolve()
        if getattr(args, "vault", None) is not None and not args.vault.strip():
            raise ConfigOrArgError("--vault needs a non-empty directory")

        if cmd == "init":
            # Only an explicit --vault may create a new vault root directory.
            if getattr(args, "vault", None):
                target_vault = Path(str(args.vault).strip())
            else:
                target_vault, _ = resolve_vault_root(
                    cli_vault=None,
                    script_path=script_file,
                    must_exist=True,
                )
            res = run_init(target_vault, force=bool(args.force))
            res["exit_code"] = EXIT_OK
            if want_json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            else:
                _print_human(cmd, res)
            return EXIT_OK

        if cmd == "migrate":
            mig_ctx: XpkmContext | None = None
            if getattr(args, "vault", None) or getattr(args, "local_dir", None) or getattr(args, "config_dir", None):
                mig_ctx = load_xpkm_context(
                    cli_vault=getattr(args, "vault", None) or args.source,
                    cli_config_dir=getattr(args, "config_dir", None),
                    cli_local_dir=getattr(args, "local_dir", None),
                    script_path=script_file,
                    must_exist=True,
                )
            res = run_migrate(
                mig_ctx,
                source_dir=args.source,
                target_dir=args.to,
                map_yaml_path=args.map_yaml,
                apply=bool(args.apply),
                convert_ad=not bool(args.no_convert_ad),
            )
            res["exit_code"] = EXIT_OK
            if want_json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            else:
                _print_human(cmd, res)
            return EXIT_OK

        ctx: XpkmContext = load_xpkm_context(
            cli_vault=getattr(args, "vault", None),
            cli_config_dir=getattr(args, "config_dir", None),
            cli_local_dir=getattr(args, "local_dir", None),
            script_path=script_file,
            must_exist=True,
        )

        exit_code = EXIT_OK
        if cmd == "index":
            res = WikiStore(ctx).sync_index(
                incremental=bool(args.incremental),
                compute_embeddings=not bool(args.no_embed),
                force_embed=bool(args.force_embed),
                unload_after=bool(args.unload),
            )
        elif cmd == "directories":
            res = maintain_directories(ctx, apply=args.apply)
        elif cmd == "navigation":
            res = run_navigation(ctx, apply=args.apply)
        elif cmd == "query":
            flt = SearchFilters(
                brain=args.brain,
                domain=args.domain,
                page_type=args.page_type,
                status=args.status,
                tag=args.tag,
                top_k=args.top_k,
                mode=args.mode,
                raw_only=bool(args.raw_only),
                no_sync=bool(args.no_sync),
            )
            res = execute_query(ctx, args.q, flt)
        elif cmd == "read":
            res = run_read(
                ctx,
                args.page_id,
                lines_spec=args.lines_spec,
                with_neighbors=bool(args.neighbors),
                allow_raw=bool(args.raw),
            )
        elif cmd == "clip":
            tag_list = [t.strip() for t in str(args.tags or "").split(",") if t.strip()]
            res = run_clip(
                ctx,
                args.source,
                source_url=args.source_url,
                slug=args.slug,
                note=args.note,
                tags=tag_list,
                raw_subdir=args.raw_subdir,
                dry_run=bool(args.dry_run),
            )
        elif cmd == "lint":
            res = run_lint(ctx, strict=bool(args.strict))
            res["check"] = bool(args.check)
            if not res["ok"]:
                exit_code = EXIT_CHECK_FAILED
        elif cmd == "fix":
            rule_list = [r.strip() for r in str(args.rules or "").split(",") if r.strip()]
            res = run_fix(
                ctx,
                apply=bool(args.apply),
                rules=rule_list or None,
                fill_updated=bool(args.fill_updated),
            )
        elif cmd == "rename":
            res = run_rename(
                ctx,
                args.old,
                args.new,
                with_children=bool(args.with_children),
                page_only=bool(args.page_only),
                from_topic=args.from_topic,
                to_topic=args.to_topic,
                from_domain=args.from_domain,
                to_domain=args.to_domain,
                apply=bool(args.apply),
            )
        elif cmd == "home":
            res = run_home(ctx, apply=bool(args.apply), check=bool(args.check))
        elif cmd == "log":
            link_list = [lk.strip() for lk in str(args.links or "").split(",") if lk.strip()]
            res = run_log(ctx, args.summary, kind=args.kind, links=link_list)
        elif cmd == "status":
            res = run_status(ctx)
        elif cmd == "doctor":
            res = run_doctor(ctx, offline=args.offline)
            if not res["ok"]:
                exit_code = EXIT_CHECK_FAILED
        else:
            raise ConfigOrArgError(f"Unknown command: {cmd}")

        res["exit_code"] = exit_code
        if want_json:
            print(json.dumps(res, ensure_ascii=False, indent=2))
        else:
            _print_human(cmd, res)
        return exit_code

    except XpkmError as exc:
        safe_details = (
            {
                k: v
                for k, v in (exc.details or {}).items()
                if k not in ("resolved_path", "target", "blocked_sections_in_home")
            }
            if exc.exit_code == EXIT_BLOCKED_PATH
            else exc.details
        )
        err_payload = {
            "ok": False,
            "exit_code": exc.exit_code,
            "error_code": exc.error_code,
            "error": str(exc),
            "details": safe_details,
        }
        if want_json:
            print(json.dumps(err_payload, ensure_ascii=False, indent=2))
        else:
            print(f"[xpkm error] (exit {exc.exit_code} · {exc.error_code}) {exc}", file=sys.stderr)
        return exc.exit_code
    except Exception as exc:
        import sqlite3

        is_no_fts5 = isinstance(exc, sqlite3.OperationalError) and "no such module: fts5" in str(exc).lower()
        code = EXIT_LOCK_OR_DEP if is_no_fts5 else EXIT_USAGE_OR_CONFIG
        err_code = "lock_or_dependency_unavailable" if is_no_fts5 else "internal_error"
        if want_json:
            print(
                json.dumps(
                    {"ok": False, "exit_code": code, "error_code": err_code, "error": str(exc)},
                    ensure_ascii=False,
                    indent=2,
                )
            )
        else:
            print(f"[xpkm internal error] {exc}", file=sys.stderr)
        return code


if __name__ == "__main__":
    sys.exit(main())
