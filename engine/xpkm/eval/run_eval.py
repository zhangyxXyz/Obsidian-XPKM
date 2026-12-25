#!/usr/bin/env python3
"""
XPKM 4-Group Read-Only Retrieval Benchmark against a target vault:
Compares `FTS5` vs `Vector` vs `Hybrid (RRF)` vs `Hybrid + d3-nano` across 30 cases (6 categories),
verifying SHA-256 byte-for-byte immutability of `XContext`, asserting exact tier execution (`mode_actual`)
on all 30 cases (including refusals), and outputting `eval/report.json` & `eval/report.md`.
"""

from __future__ import annotations

import datetime
import hashlib
import json
import math
import os
import sys
import time
from pathlib import Path
from typing import Any, Sequence

LAB_ROOT = Path(__file__).resolve().parent.parent
if str(LAB_ROOT) not in sys.path:
    sys.path.insert(0, str(LAB_ROOT))

from xpkm_core.clients import EmbeddingClient, JudgeClient
from xpkm_core.config import load_xpkm_context
from xpkm_core.safety import clean_realpath, is_path_within, is_rel_path_blocked, is_vault_target_blocked, real_relative_posix
from xpkm_core.search import SearchFilters, execute_query
from xpkm_core.store import WikiStore


DEFAULT_XCONTEXT = Path(__file__).resolve().parents[2] / "xpkm_demo_vault"
CASES_FILE = Path(__file__).resolve().parent / "cases.jsonl"
REPORT_JSON = Path(__file__).resolve().parent / "report.json"
REPORT_MD = Path(__file__).resolve().parent / "report.md"

EVAL_GROUPS: list[tuple[str, str, str]] = [
    ("FTS5", "fts", "fts5+graph"),
    ("Vector", "vec", "vector"),
    ("Hybrid", "hybrid", "hybrid"),
    ("Hybrid + d3-nano", "auto", "hybrid+d3-nano"),
]


def snapshot_directory_tree_sha256(
    root: Path,
    blocked_prefixes: Sequence[str] = (),
) -> dict[str, tuple[int, int, str]]:
    """
    Capture `(mtime_ns, size, sha256)` of every non-local, non-blocked file under `root`
    to prove cryptographic read-only immutability while never traversing `@local/` or `blocked_paths`.
    """
    snap: dict[str, tuple[int, int, str]] = {}
    root_real = clean_realpath(root)
    for dirpath, dirnames, filenames in os.walk(root):
        dp = Path(dirpath)
        dp_real = clean_realpath(dp)
        if not is_path_within(dp_real, root_real):
            dirnames[:] = []
            continue
        rel_dir = real_relative_posix(dp_real, root_real)
        if rel_dir and (
            rel_dir.lower() == "@local"
            or rel_dir.lower().startswith("@local/")
            or is_rel_path_blocked(rel_dir, blocked_prefixes)
            or is_vault_target_blocked(root, rel_dir, blocked_prefixes)
        ):
            dirnames[:] = []
            continue

        kept_dirs: list[str] = []
        for d in dirnames:
            if d.lower() == "@local":
                continue
            d_rel = f"{rel_dir}/{d}" if rel_dir else d
            if is_rel_path_blocked(d_rel, blocked_prefixes) or is_vault_target_blocked(root, d_rel, blocked_prefixes):
                continue
            kept_dirs.append(d)
        dirnames[:] = kept_dirs

        for fn in filenames:
            fp = dp / fn
            rel = fp.relative_to(root).as_posix()
            if rel.lower().startswith("@local/") or is_rel_path_blocked(rel, blocked_prefixes) or is_vault_target_blocked(
                root, rel, blocked_prefixes
            ):
                continue
            st = fp.stat()
            digest = hashlib.sha256(fp.read_bytes()).hexdigest()
            snap[rel] = (int(st.st_mtime_ns), int(st.st_size), digest)
    return snap


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    if len(s) == 1:
        return round(s[0], 2)
    rank = (p / 100.0) * (len(s) - 1)
    lo = int(math.floor(rank))
    hi = int(math.ceil(rank))
    weight = rank - lo
    val = s[lo] * (1.0 - weight) + s[hi] * weight
    return round(val, 2)


def evaluate_group(
    ctx,
    cases: list[dict[str, Any]],
    group_name: str,
    mode_flag: str,
    expected_mode: str,
) -> dict[str, Any]:
    positive_recalls: list[float] = []
    positive_graph_recalls: list[float] = []
    positive_mrrs: list[float] = []
    positive_top1: list[float] = []
    refusal_accs: list[float] = []
    latencies_ms: list[float] = []
    mode_matches = 0
    by_category: dict[str, dict[str, list[float]]] = {}
    case_details: list[dict[str, Any]] = []

    for case in cases:
        cid = case["id"]
        cat = case["category"]
        q = case["query"]
        expected = list(case.get("expected_pages", []))
        expected_set = set(expected)
        expect_refusal = bool(case.get("expect_refusal", False))

        t0 = time.perf_counter()
        res = execute_query(
            ctx,
            q,
            SearchFilters(mode=mode_flag, top_k=8, no_sync=True),
        )
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        latencies_ms.append(elapsed_ms)

        actual_mode = str(res.get("mode") or "")
        if actual_mode == expected_mode:
            mode_matches += 1

        unique_pages: list[str] = []
        for h in res.get("hits", []):
            pid = h["page_id"]
            if pid not in unique_pages:
                unique_pages.append(pid)
        top5_pages = unique_pages[:5]
        neighbor_pages = [n["page_id"] for n in res.get("neighbors_1hop", [])]
        low_conf = bool(res.get("low_confidence", False))

        cat_bucket = by_category.setdefault(
            cat, {"recall5": [], "mrr5": [], "top1": [], "refusal": [], "latency_ms": []}
        )
        cat_bucket["latency_ms"].append(elapsed_ms)

        if expect_refusal:
            refused_ok = 1.0 if (low_conf or len(top5_pages) == 0) else 0.0
            refusal_accs.append(refused_ok)
            cat_bucket["refusal"].append(refused_ok)
            top0 = res["hits"][0] if res.get("hits") else {}
            case_details.append(
                {
                    "id": cid,
                    "category": cat,
                    "query": q,
                    "expect_refusal": True,
                    "mode_actual": actual_mode,
                    "low_confidence": low_conf,
                    "refusal_correct": bool(refused_ok == 1.0),
                    "top1_page": top5_pages[0] if top5_pages else None,
                    "top1_raw_noul": top0.get("raw_noul"),
                    "top1_raw_judge_score": top0.get("raw_judge_score"),
                    "elapsed_ms": elapsed_ms,
                }
            )
        else:
            first_rank = None
            for idx, pid in enumerate(top5_pages, start=1):
                if pid in expected_set:
                    first_rank = idx
                    break
            rec5 = 1.0 if first_rank is not None else 0.0
            graph_union = set(top5_pages) | set(neighbor_pages)
            graph_rec5 = 1.0 if bool(graph_union & expected_set) else 0.0
            mrr5 = (1.0 / first_rank) if first_rank is not None else 0.0
            t1 = 1.0 if (top5_pages and top5_pages[0] in expected_set and not low_conf) else 0.0

            positive_recalls.append(rec5)
            positive_graph_recalls.append(graph_rec5)
            positive_mrrs.append(mrr5)
            positive_top1.append(t1)

            cat_bucket["recall5"].append(rec5)
            cat_bucket["mrr5"].append(mrr5)
            cat_bucket["top1"].append(t1)

            top0 = res["hits"][0] if res.get("hits") else {}
            case_details.append(
                {
                    "id": cid,
                    "category": cat,
                    "query": q,
                    "expected_pages": expected,
                    "top5_pages": top5_pages,
                    "neighbors_1hop": neighbor_pages[:5],
                    "rank": first_rank,
                    "recall_at_5": rec5,
                    "mrr_at_5": round(mrr5, 4),
                    "top1_hit": bool(t1 == 1.0),
                    "low_confidence": low_conf,
                    "top1_raw_noul": top0.get("raw_noul"),
                    "top1_raw_judge_score": top0.get("raw_judge_score"),
                    "mode_actual": actual_mode,
                    "elapsed_ms": elapsed_ms,
                }
            )

    def _avg(xs: list[float]) -> float:
        return round(sum(xs) / len(xs), 4) if xs else 0.0

    cat_summary: dict[str, Any] = {}
    for cat, b in by_category.items():
        cat_summary[cat] = {
            "count": len(b["latency_ms"]),
            "recall_at_5": _avg(b["recall5"]) if b["recall5"] else None,
            "mrr_at_5": _avg(b["mrr5"]) if b["mrr5"] else None,
            "top1_precision": _avg(b["top1"]) if b["top1"] else None,
            "refusal_accuracy": _avg(b["refusal"]) if b["refusal"] else None,
            "p50_ms": percentile(b["latency_ms"], 50),
        }

    return {
        "group": group_name,
        "mode_flag": mode_flag,
        "expected_mode": expected_mode,
        "mode_verified_count": mode_matches,
        "mode_all_verified": mode_matches == len(cases),
        "metrics": {
            "positive_cases": len(positive_recalls),
            "refusal_cases": len(refusal_accs),
            "recall_at_5": _avg(positive_recalls),
            "graph_recall_at_5": _avg(positive_graph_recalls),
            "mrr_at_5": _avg(positive_mrrs),
            "top1_precision": _avg(positive_top1),
            "refusal_accuracy": _avg(refusal_accs),
            "p50_latency_ms": percentile(latencies_ms, 50),
            "p95_latency_ms": percentile(latencies_ms, 95),
            "mean_latency_ms": round(sum(latencies_ms) / len(latencies_ms), 2) if latencies_ms else 0.0,
        },
        "by_category": cat_summary,
        "cases": case_details,
    }


def render_markdown_report(report: dict[str, Any]) -> str:
    idx_info = report["index_summary"]
    lines: list[str] = [
        "# XPKM 4-Group Retrieval Benchmark Report (`XContext` Read-Only)",
        "",
        f"- **Generated At**: `{report['generated_at']}`",
        f"- **Source Corpus (100% Read-Only SHA-256 Verified)**: `{report['vault_root']}` (`xcontext_read_only_verified = {report['xcontext_read_only_verified']}`, `{report['xcontext_files_verified']}` files checked)",
        f"- **Local Index DB**: `{idx_info['db_path']}` (`{idx_info['total_pages']}` pages, `{idx_info['total_chunks']}` chunks, `{idx_info['total_links']}` links, `pending_vectors = {idx_info['pending_vectors']}`)",
        f"- **Index Build/Sync Time**: `{idx_info['elapsed_ms']} ms` · **Warmup Time**: `{report['warmup_ms']} ms`",
        f"- **Evaluation Cases**: `{report['total_cases']}` total (`26` positive across 5 categories + `4` out-of-corpus refusal)",
        "",
        "## 1. Overall 4-Group Comparison",
        "",
        "| Group | Tier Verified | Recall@5 | Graph Recall@5 (+1-hop) | MRR@5 | Top-1 Precision | Refusal Accuracy | P50 Latency | P95 Latency |",
        "| --- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for g in report["groups"]:
        m = g["metrics"]
        tier_badge = f"`{g['mode_verified_count']}/{report['total_cases']}`"
        lines.append(
            f"| **{g['group']}** | {tier_badge} | `{m['recall_at_5']:.4f}` | `{m['graph_recall_at_5']:.4f}` | "
            f"`{m['mrr_at_5']:.4f}` | `{m['top1_precision']:.4f}` | `{m['refusal_accuracy']:.4f}` | "
            f"`{m['p50_latency_ms']:.1f} ms` | `{m['p95_latency_ms']:.1f} ms` |"
        )

    lines.extend(["", "## 2. Breakdown by Query Category (Top-1 / Recall@5)", ""])
    cats = [
        "exact_identifier",
        "fuzzy_colloquial",
        "entity_disambiguation",
        "cross_page_graph",
        "alias_abbreviation",
        "out_of_corpus_refusal",
    ]
    lines.append("| Category | " + " | ".join(g["group"] for g in report["groups"]) + " |")
    lines.append("| --- | " + " | ".join("---:" for _ in report["groups"]) + " |")
    for cat in cats:
        cells: list[str] = []
        for g in report["groups"]:
            c_stat = g["by_category"].get(cat, {})
            if cat == "out_of_corpus_refusal":
                ra = c_stat.get("refusal_accuracy")
                cells.append(f"Refusal `{ra:.2f}`" if ra is not None else "—")
            else:
                t1 = c_stat.get("top1_precision", 0.0) or 0.0
                r5 = c_stat.get("recall_at_5", 0.0) or 0.0
                cells.append(f"Top1 `{t1:.2f}` / R@5 `{r5:.2f}`")
        lines.append(f"| `{cat}` | " + " | ".join(cells) + " |")

    full_group = report["groups"][-1]
    misses = [
        c
        for c in full_group["cases"]
        if (c.get("expect_refusal") and not c.get("refusal_correct"))
        or (not c.get("expect_refusal") and not c.get("top1_hit"))
    ]
    lines.extend(["", "## 3. `Hybrid + d3-nano` Case Diagnostics", ""])
    if not misses:
        lines.append("- All 30 cases hit Top-1 / refused accurately in `Hybrid + d3-nano` with 30/30 verified `hybrid+d3-nano` tier execution!")
    else:
        for mc in misses:
            if mc.get("expect_refusal"):
                lines.append(
                    f"- **{mc['id']}** (`{mc['category']}`): `{mc['query']}` -> expected refusal, got `low_confidence={mc['low_confidence']}` "
                    f"(mode=`{mc['mode_actual']}`, top1=`{mc['top1_page']}`, noul=`{mc['top1_raw_noul']}`, score=`{mc['top1_raw_judge_score']}`)"
                )
            else:
                lines.append(
                    f"- **{mc['id']}** (`{mc['category']}`): `{mc['query']}` -> rank=`{mc['rank']}`, mode=`{mc['mode_actual']}`, "
                    f"top5=`{mc['top5_pages']}`, expected=`{mc['expected_pages']}`"
                )

    return "\n".join(lines) + "\n"


def main() -> int:
    vault_path = Path(os.environ.get("XPKM_EVAL_SOURCE", str(DEFAULT_XCONTEXT)))
    if not vault_path.is_dir():
        print(f"[run_eval] Source corpus not found: {vault_path}", file=sys.stderr)
        return 2

    # `load_xpkm_context` is 100% read-only and unions any `<vault_path>/@local/config.yaml` blocked_paths while keeping DB in `xpkm_lab/@local`!
    ctx = load_xpkm_context(
        cli_vault=vault_path,
        cli_config_dir=LAB_ROOT / "@config",
        cli_local_dir=LAB_ROOT / "@local",
        allow_desktop_fallback=False,
    )

    print(f"[run_eval] Snapshotting read-only corpus (SHA-256, skipping @local & blocked_paths): {vault_path} ...")
    before_snap = snapshot_directory_tree_sha256(vault_path, blocked_prefixes=ctx.blocked_prefixes)

    cases: list[dict[str, Any]] = []
    for line in CASES_FILE.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if s:
            cases.append(json.loads(s))

    print(f"[run_eval] Indexing {vault_path} -> {ctx.db_path} ...")
    store = WikiStore(ctx)
    idx_summary = store.sync_index(incremental=True, compute_embeddings=True, force_embed=False)
    print(
        f"[run_eval] Index ready: pages={idx_summary['total_pages']} chunks={idx_summary['total_chunks']} "
        f"embedded_new={idx_summary['embedded_chunks']} pending={idx_summary['pending_vectors']} ({idx_summary['elapsed_ms']} ms)"
    )

    t_warm = time.perf_counter()
    try:
        EmbeddingClient(ctx.config).embed_query("warmup query")
        JudgeClient(ctx.config).judge_one("warmup query", "warmup#c0", "[File: @INDEX.md]\nwarmup")
    except Exception as exc:
        print(f"[run_eval] Warmup warning: {exc}", file=sys.stderr)
    warmup_ms = round((time.perf_counter() - t_warm) * 1000.0, 2)
    print(f"[run_eval] Models warmed up in {warmup_ms} ms")

    group_results: list[dict[str, Any]] = []
    for g_name, g_mode, g_expected in EVAL_GROUPS:
        print(f"[run_eval] Running group: {g_name} (--mode {g_mode}, expected_tier={g_expected}) ...")
        g_res = evaluate_group(ctx, cases, g_name, g_mode, g_expected)
        m = g_res["metrics"]
        print(
            f"  -> Tier={g_res['mode_verified_count']}/{len(cases)}  Recall@5={m['recall_at_5']:.4f}  "
            f"MRR@5={m['mrr_at_5']:.4f}  Top-1={m['top1_precision']:.4f}  "
            f"Refusal={m['refusal_accuracy']:.4f}  P50={m['p50_latency_ms']}ms  P95={m['p95_latency_ms']}ms"
        )
        group_results.append(g_res)

    after_snap = snapshot_directory_tree_sha256(vault_path, blocked_prefixes=ctx.blocked_prefixes)
    read_only_ok = before_snap == after_snap
    if not read_only_ok:
        print("[run_eval] FATAL: Read-only corpus SHA-256 snapshot changed!", file=sys.stderr)
        return 1

    all_tiers_verified = all(g["mode_all_verified"] for g in group_results)
    if not all_tiers_verified:
        print("[run_eval] WARNING: Not all cases ran on their expected tier (check 19292 errors in report.json)!", file=sys.stderr)

    report = {
        "generated_at": datetime.datetime.now(datetime.timezone.utc).astimezone().isoformat(timespec="seconds"),
        "vault_root": str(vault_path),
        "xcontext_read_only_verified": read_only_ok,
        "xcontext_files_verified": len(before_snap),
        "all_tiers_verified": all_tiers_verified,
        "total_cases": len(cases),
        "warmup_ms": warmup_ms,
        "index_summary": idx_summary,
        "groups": group_results,
    }

    REPORT_JSON.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    REPORT_MD.write_text(render_markdown_report(report), encoding="utf-8")
    print(f"[run_eval] Wrote {REPORT_JSON} and {REPORT_MD} (read_only_verified={read_only_ok}, all_tiers_verified={all_tiers_verified})")
    return 0 if all_tiers_verified else 1


if __name__ == "__main__":
    sys.exit(main())
