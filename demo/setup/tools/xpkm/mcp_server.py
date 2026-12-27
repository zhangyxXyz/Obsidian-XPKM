#!/usr/bin/env python3
"""Optional zero-dependency stdio MCP Server (`XPKM`) wrapping `query`, `read`, `lint`, and `status` with strict RPC & error isolation."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

if __name__ == "__main__":
    sys.dont_write_bytecode = True

from xpkm_core import __version__
from xpkm_core.config import load_xpkm_context
from xpkm_core.lint import run_lint
from xpkm_core.ops import run_read, run_status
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


SERVER_NAME = "XPKM"
PROTOCOL_VERSION = "2024-11-05"

TOOLS_SPEC: list[dict[str, Any]] = [
    {
        "name": "xpkm_query",
        "description": "Search XPKM. Auto combines available channels. Use tree for read-only @INDEX.md navigation and Markdown search without models or a database. Verify navigation.candidates with xpkm_read. Respects blocked_paths and excludes timelines by default.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Natural-language question or technical identifier"},
                "brain": {"type": "string"},
                "domain": {"type": "string", "description": "Domain name or path prefix such as study/graphics/rendering"},
                "type": {"type": "string", "description": "Exact frontmatter type. Use 'diary' for daily tasks, memos and summaries."},
                "status": {"type": "string"},
                "tag": {"type": "string"},
                "top_k": {"type": "integer", "minimum": 1, "default": 6},
                "mode": {"type": "string", "enum": ["auto", "tree", "fts", "vec", "hybrid"], "default": "auto"},
                "raw_only": {"type": "boolean", "default": False},
                "no_sync": {"type": "boolean", "default": False},
            },
            "required": ["query"],
        },
    },
    {
        "name": "xpkm_read",
        "description": "Read a formal wiki page (or line slice) safely under blocked_paths protection with status/stale warnings and optional 1-hop neighbors.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "page_id": {"type": "string", "description": "Vault-relative path such as 'home-lab/devices/nas.md'"},
                "lines": {"type": "string", "description": "Optional 1-based line range 'start-end'"},
                "neighbors": {"type": "boolean", "default": False},
                "raw": {"type": "boolean", "default": False},
            },
            "required": ["page_id"],
        },
    },
    {
        "name": "xpkm_lint",
        "description": "Run XPKM's 11 deterministic wiki health checks (broken-link, broken-anchor, sync-conflict, orphan-page, etc.).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "strict": {"type": "boolean", "default": False},
            },
        },
    },
    {
        "name": "xpkm_status",
        "description": "Inspect active XPKM vault root, Brain counts, SQLite index status, and pending vectors.",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


def handle_rpc_request(req: Any, *, cli_vault: str | None = None) -> dict[str, Any] | None:
    if not isinstance(req, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request: expected JSON object"}}

    method = req.get("method")
    req_id = req.get("id")
    params = req.get("params") if req.get("params") is not None else {}

    if not isinstance(method, str) or not method:
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32600, "message": "Invalid Request: missing method"}}
    if not isinstance(params, dict):
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": "Invalid params: expected object"}}

    if method.startswith("notifications/"):
        return None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": str(params.get("protocolVersion") or PROTOCOL_VERSION),
                "capabilities": {"tools": {}},
                "serverInfo": {"name": SERVER_NAME, "version": __version__},
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS_SPEC}}

    if method == "tools/call":
        t_name = params.get("name", "")
        t_args = params.get("arguments") if params.get("arguments") is not None else {}
        if not isinstance(t_name, str) or not isinstance(t_args, dict):
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": "Invalid tool call params"}}
        try:
            ctx = load_xpkm_context(
                cli_vault=cli_vault,
                script_path=Path(__file__).resolve().parent / "xpkm.py",
            )
            if t_name == "xpkm_query":
                if "query" not in t_args or not isinstance(t_args["query"], str):
                    raise ConfigOrArgError("Missing required string argument 'query'")
                top_k_val = t_args.get("top_k")
                if top_k_val is not None and (isinstance(top_k_val, bool) or not isinstance(top_k_val, int) or top_k_val <= 0):
                    raise ConfigOrArgError("'top_k' must be a positive integer >= 1")
                flt = SearchFilters(
                    brain=t_args.get("brain"),
                    domain=t_args.get("domain"),
                    page_type=t_args.get("type"),
                    status=t_args.get("status"),
                    tag=t_args.get("tag"),
                    top_k=top_k_val,
                    mode=str(t_args.get("mode", "auto")),
                    raw_only=bool(t_args.get("raw_only", False)),
                    no_sync=bool(t_args.get("no_sync", False)),
                )
                out = execute_query(ctx, t_args["query"], flt)
            elif t_name == "xpkm_read":
                if "page_id" not in t_args or not isinstance(t_args["page_id"], str):
                    raise ConfigOrArgError("Missing required string argument 'page_id'")
                out = run_read(
                    ctx,
                    t_args["page_id"],
                    lines_spec=t_args.get("lines"),
                    with_neighbors=bool(t_args.get("neighbors", False)),
                    allow_raw=bool(t_args.get("raw", False)),
                )
            elif t_name == "xpkm_lint":
                out = run_lint(ctx, strict=bool(t_args.get("strict", False)))
            elif t_name == "xpkm_status":
                out = run_status(ctx)
            else:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32601, "message": f"Unknown tool: {t_name}"},
                }

            ok_flag = bool(out.get("ok", True))
            out["exit_code"] = EXIT_OK if ok_flag else EXIT_CHECK_FAILED
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(out, ensure_ascii=False, indent=2)}],
                    "isError": not ok_flag,
                },
            }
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
            err_obj = {
                "ok": False,
                "exit_code": exc.exit_code,
                "error_code": exc.error_code,
                "error": str(exc),
                "details": safe_details,
            }
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(err_obj, ensure_ascii=False, indent=2)}],
                    "isError": True,
                },
            }
        except Exception as exc:
            import sqlite3

            is_no_fts5 = isinstance(exc, sqlite3.OperationalError) and "no such module: fts5" in str(exc).lower()
            err_obj = {
                "ok": False,
                "exit_code": EXIT_LOCK_OR_DEP if is_no_fts5 else EXIT_USAGE_OR_CONFIG,
                "error_code": "lock_or_dependency_unavailable" if is_no_fts5 else "internal_error",
                "error": str(exc),
            }
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(err_obj, ensure_ascii=False, indent=2)}],
                    "isError": True,
                },
            }

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def serve_stdio(cli_vault: str | None = None) -> None:
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        reconf = getattr(stream, "reconfigure", None)
        if callable(reconf):
            try:
                reconf(encoding="utf-8", errors="replace")
            except Exception:
                pass
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            err = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
            sys.stdout.write(json.dumps(err) + "\n")
            sys.stdout.flush()
            continue
        try:
            resp = handle_rpc_request(msg, cli_vault=cli_vault)
        except Exception as exc:  # Ultimate safety guard so stdio daemon loop never crashes
            resp = {
                "jsonrpc": "2.0",
                "id": msg.get("id") if isinstance(msg, dict) else None,
                "error": {"code": -32603, "message": f"Internal error: {exc}"},
            }
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("--vault", help="Explicit vault. Otherwise use ~/.config/xpkm/root or the enclosing vault.")
    args = parser.parse_args()
    if args.vault is not None and not args.vault.strip():
        parser.error("--vault needs a non-empty directory")
    serve_stdio(cli_vault=args.vault)
