"""End-to-end tests for all 13 `xpkm.py` subcommands, all 11 lint rules, Cross-Plan Contracts (a) & (c), and `mcp_server.py`."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

import mcp_server
import xpkm


def _run_cli(args: list[str]) -> int:
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        return xpkm.main(args)
from xpkm_core.config import load_xpkm_context
from xpkm_core.lint import run_lint
from xpkm_core.ops import run_read
from xpkm_core.parser import parse_markdown_page
from xpkm_core.safety import EXIT_BLOCKED_PATH, EXIT_CHECK_FAILED, EXIT_OK, EXIT_USAGE_OR_CONFIG, detect_eol
from xpkm_core.search import SearchFilters, execute_query
from xpkm_core.store import WikiStore


class TestCliOpsLintMigrateAndMcp(unittest.TestCase):
    def test_init_moc_links_preview_and_preservation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            init_args = ["init", "--vault", tmp, "--json"]
            self.assertEqual(_run_cli(init_args), EXIT_OK)
            self.assertEqual(load_xpkm_context(cli_vault=vault).config["vault"]["layout_mode"], "strict")
            for folder in ("", "infra", "study", "work", "life", "shared", "inbox", "meta"):
                path = vault / folder / "@INDEX.md"
                note = path.read_text(encoding="utf-8")
                page = parse_markdown_page(path.relative_to(vault).as_posix(), note)
                self.assertEqual(page.frontmatter["cssclasses"], ["moc-index", "noyaml"])
                self.assertEqual(page.frontmatter["view-mode"], "preview")
                self.assertEqual(page.frontmatter["tags"], ["moc"])
                self.assertNotIn("|---", note)
                if not folder:
                    self.assertIn("- [study](study/@INDEX.md)", note)
                    self.assertIn("Home.md", [link.dst for link in page.links])
                elif folder == "meta":
                    self.assertEqual([link.dst for link in page.links],
                                     ["meta/knowledge-conventions.md", "meta/writing-style.md"])
                else:
                    self.assertFalse(page.links)

            rename_args = ["rename", "--vault", tmp, "meta/knowledge-conventions.md", "meta/rules.md", "--apply", "--json"]
            self.assertEqual(_run_cli(rename_args), EXIT_OK)
            meta = vault / "meta" / "@INDEX.md"
            self.assertIn("](rules.md)", meta.read_text(encoding="utf-8"))
            self.assertEqual(_run_cli(["lint", "--vault", tmp, "--strict", "--check", "--json"]), EXIT_OK)
            meta.write_text("# Custom directory\n", encoding="utf-8")
            self.assertEqual(_run_cli(init_args), EXIT_OK)
            self.assertIn("# meta\n", meta.read_text(encoding="utf-8"))
            archives = (vault / "@local/backups/navigation").glob("*.bak")
            self.assertIn("# Custom directory\n", [p.read_text(encoding="utf-8") for p in archives])

    def test_init_moc_omits_blocked_link_targets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            (vault / "@local").mkdir()
            (vault / "@local" / "config.yaml").write_text(
                'vault:\n  blocked_paths: ["life", "work/@INDEX.md", "meta/knowledge-conventions.md"]\n',
                encoding="utf-8",
            )
            self.assertEqual(_run_cli(["init", "--vault", tmp, "--json"]), EXIT_OK)
            root = (vault / "@INDEX.md").read_text(encoding="utf-8")
            self.assertIn("(study/@INDEX.md)", root)
            self.assertNotIn("(life/@INDEX.md)", root)
            self.assertNotIn("(work/@INDEX.md)", root)
            self.assertNotIn("knowledge-conventions.md", (vault / "meta" / "@INDEX.md").read_text(encoding="utf-8"))

    def test_cross_plan_contract_a_timeline_query_exclusion_and_lint_whitelist(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            self.assertEqual(_run_cli(["init", "--vault", str(vault), "--json"]), EXIT_OK)

            # Create a formal work page + an unlinked 4-segment `type: timeline` leaf & 3-segment timeline
            (vault / "work" / "eng").mkdir(parents=True)
            (vault / "work" / "eng" / "@INDEX.md").write_text(
                "# Eng\n| File | Desc |\n|---|---|\n| [deploy.md](deploy.md) | Deploy SOP |\n", encoding="utf-8"
            )
            (vault / "work" / "@INDEX.md").write_text("# Work\n- [eng/](eng/@INDEX.md)\n", encoding="utf-8")
            (vault / "work" / "eng" / "deploy.md").write_text(
                "---\ntype: sop\nupdated: 2026-12-20\n---\n# Deploy SOP\nDeploy pipeline steps for Kubernetes.\n",
                encoding="utf-8",
            )
            (vault / "work" / "project-milestones.md").write_text(
                "---\ntype: timeline\nupdated: 2026-12-22\n---\n# 2026-12-22\n- [ ] Deploy Kubernetes cluster UNIQUE_TIMELINE_TOKEN\n",
                encoding="utf-8",
            )
            (vault / "work" / "eng" / "archive").mkdir(parents=True)
            (vault / "work" / "eng" / "archive" / "milestones-2025.md").write_text(
                "---\ntype: timeline\nupdated: 2026-12-22\n---\n# 2025-12-31\n- [x] Archived todo\n",
                encoding="utf-8",
            )
            (vault / "work" / "diary" / "2026-12").mkdir(parents=True)
            (vault / "work" / "diary" / "2026-12" / "2026-12-23.md").write_text(
                "---\ntype: diary\nupdated: 2026-12-23\n---\n"
                "```ad-icon\n<svg><path d=\"m512,455 SVG_DECOR_NOISE_999\"/></svg>\n```\n"
                "#todo\n- [x] Shipped UNIQUE_DIARY_SHARD_TOKEN\n",
                encoding="utf-8",
            )

            ctx = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)

            # 1. Tier-0 grep (before `xpkm index`) MUST exclude BOTH `type: timeline` and `type: diary` by default,
            #    explicit types are exact and decorative SVG noise is stripped.
            r_grep = execute_query(ctx, "UNIQUE_TIMELINE_TOKEN", SearchFilters())
            self.assertEqual(r_grep["hits"], [])
            r_grep_diary_hidden = execute_query(ctx, "UNIQUE_DIARY_SHARD_TOKEN", SearchFilters())
            self.assertEqual(r_grep_diary_hidden["hits"], [])
            r_grep_tl = execute_query(ctx, "UNIQUE_TIMELINE_TOKEN", SearchFilters(page_type="timeline"))
            self.assertEqual(len(r_grep_tl["hits"]), 1)
            self.assertFalse(execute_query(ctx, "UNIQUE_DIARY_SHARD_TOKEN", SearchFilters(page_type="timeline"))["hits"])
            diary_hits = execute_query(ctx, "UNIQUE_DIARY_SHARD_TOKEN", SearchFilters(page_type="diary"))["hits"]
            self.assertEqual(len(diary_hits), 1)
            self.assertEqual(diary_hits[0]["start_line"], 8)
            r_grep_svg_stripped = execute_query(ctx, "SVG_DECOR_NOISE_999", SearchFilters(page_type="diary"))
            self.assertEqual(r_grep_svg_stripped["hits"], [])

            # 2. FTS applies the same type filters before ranking.
            WikiStore(ctx).sync_index(incremental=False, compute_embeddings=False)
            r_default = execute_query(ctx, "UNIQUE_TIMELINE_TOKEN", SearchFilters(mode="fts", no_sync=True))
            self.assertEqual(r_default["hits"], [])
            r_default_diary = execute_query(ctx, "UNIQUE_DIARY_SHARD_TOKEN", SearchFilters(mode="fts", no_sync=True))
            self.assertEqual(r_default_diary["hits"], [])

            r_explicit = execute_query(
                ctx, "UNIQUE_TIMELINE_TOKEN", SearchFilters(mode="fts", page_type="timeline", no_sync=True)
            )
            self.assertEqual(len(r_explicit["hits"]), 1)
            self.assertEqual(r_explicit["hits"][0]["page_id"], "work/project-milestones.md")
            r_explicit_diary = execute_query(
                ctx, "UNIQUE_DIARY_SHARD_TOKEN", SearchFilters(mode="fts", page_type="diary", no_sync=True)
            )
            self.assertEqual(len(r_explicit_diary["hits"]), 1)
            self.assertEqual(r_explicit_diary["hits"][0]["page_id"], "work/diary/2026-12/2026-12-23.md")

            # 3. `xpkm lint --strict` exempts `type: timeline` from `orphan-page`,
            #    while `unindexed-page` still runs unless the timeline page is listed in its directory/domain index!
            lint_res = run_lint(ctx, strict=True)
            tl_exempt_issues = [
                i
                for i in lint_res["issues"]
                if i["page_id"] in ("work/project-milestones.md", "work/eng/archive/milestones-2025.md")
                and i["rule"] == "orphan-page"
            ]
            self.assertEqual(tl_exempt_issues, [])
            tl_unindexed = [
                i["page_id"]
                for i in lint_res["issues"]
                if i["rule"] == "unindexed-page"
                and i["page_id"] in ("work/project-milestones.md", "work/eng/archive/milestones-2025.md")
            ]
            self.assertIn("work/project-milestones.md", tl_unindexed)
            self.assertIn("work/eng/archive/milestones-2025.md", tl_unindexed)
            self.assertTrue(any(
                i["rule"] == "unindexed-page" and i["target"] == "work/diary/2026-12/@INDEX.md"
                for i in lint_res["issues"]
            ))
            (vault / "work" / "@INDEX.md").write_text("# Work\n- [Eng](eng/@INDEX.md)\n- [Diary](diary/@INDEX.md)\n", encoding="utf-8")
            (vault / "work" / "diary" / "@INDEX.md").write_text("# Diary\n- [Dec](2026-12/@INDEX.md)\n", encoding="utf-8")
            (vault / "work" / "diary" / "2026-12" / "@INDEX.md").write_text(
                "# Dec\n- [23](2026-12-23.md)\n", encoding="utf-8",
            )
            self.assertEqual(_run_cli(["directories", "--vault", tmp, "--apply", "--json"]), EXIT_OK)
            self.assertFalse(any("/diary/" in i["page_id"] for i in run_lint(ctx)["issues"]))

    def test_historical_records_keep_dates_and_explicit_review_deadlines(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            self.assertEqual(_run_cli(["init", "--vault", tmp, "--json"]), EXIT_OK)
            ctx = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            for kind in ("diary", "timeline", "note", "sop"):
                status = "archived" if kind == "note" else "current"
                (vault / "work" / f"{kind}.md").write_text(
                    f"---\ntype: {kind}\nstatus: {status}\nupdated: 2000-01-01\nreview_after: 2001-01-01\n"
                    f"---\n# {kind}\nREVIEW_POLICY_TOKEN\n",
                    encoding="utf-8",
                )
            alerts = [i for i in run_lint(ctx, strict=True)["issues"] if i["rule"] == "stale-updated"]
            self.assertCountEqual(
                [(i["page_id"], i["target"]) for i in alerts if i["page_id"].startswith("work/")],
                [(f"work/{kind}.md", "2001-01-01") for kind in ("diary", "timeline", "note", "sop")]
                + [("work/sop.md", "2000-01-01")],
            )
            WikiStore(ctx).sync_index(incremental=False, compute_embeddings=False)
            for kind in ("diary", "timeline", "note", "sop"):
                page_id = f"work/{kind}.md"
                read = run_read(ctx, page_id)
                self.assertEqual(read["updated"], "2000-01-01")
                self.assertEqual(any("stale_updated:" in w for w in read["warnings"]), kind == "sop")
                self.assertEqual(any("page_status_archived" in w for w in read["warnings"]), kind == "note")
            for mode in ("tree", "fts"):
                for page_type in (None, "diary", "timeline"):
                    result = execute_query(
                        ctx, "REVIEW_POLICY_TOKEN", SearchFilters(mode=mode, page_type=page_type, no_sync=True)
                    )
                    kinds = (page_type,) if page_type else ("note", "sop")
                    self.assertCountEqual([h["type"] for h in result["hits"]], kinds)
                    ages = [w.split(": ")[0] for w in result["warnings"] if ": updated " in w]
                    self.assertEqual(ages, [] if page_type else ["work/sop.md"])
                    self.assertEqual(any("status is 'archived'" in w for w in result["warnings"]), not page_type)

    def test_fixed_gitlab_backup_directory_is_not_a_workstation_home(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            self.assertEqual(_run_cli(["init", "--vault", tmp, "--json"]), EXIT_OK)
            ctx = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            (vault / "infra" / "backup.md").write_text(
                "# Backup\n`/home/git/data/backups`\n/home/git/data/backups/archive.tar\n"
                "/home/git/data/backups-old\n/home/git/.ssh\n/home/git/data/backups /home/alice/logs\n"
                "/home/git/data/backups.bak\n/home/git/data/backups\n",
                encoding="utf-8",
            )
            paths = [i for i in run_lint(ctx, strict=True)["issues"] if i["rule"] == "hardcoded-path"]
            self.assertCountEqual(
                [(i["line"], i["target"]) for i in paths if i["page_id"] == "infra/backup.md"],
                [(4, "/home/git/"), (5, "/home/git/"), (6, "/home/alice/"), (7, "/home/git/")],
            )

    def test_all_11_lint_rules_and_lowercase_index_md_protection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            _run_cli(["init", "--vault", str(vault), "--json"])

            # Lowercase `index.md` MUST be indexed as a normal page on NTFS (unlike uppercase `@INDEX.md`!)
            (vault / "study" / "cs").mkdir(parents=True)
            (vault / "study" / "cs" / "index.md").write_text(
                "---\nupdated: 2026-12-20\n---\n# Database B-Tree Index\nB-Tree index internals.\n",
                encoding="utf-8",
            )
            ctx = load_xpkm_context(cli_vault=vault, allow_desktop_fallback=False)
            sync_info = WikiStore(ctx).sync_index(incremental=False, compute_embeddings=False)
            q_btree = execute_query(ctx, "B-Tree index internals", SearchFilters(mode="fts", no_sync=True))
            self.assertTrue(any(h["page_id"] == "study/cs/index.md" for h in q_btree["hits"]))
            self.assertGreaterEqual(sync_info["total_pages"], 1)

            # Trigger every one of the 11 lint rules intentionally:
            # 1. broken-link (missing md & missing asset)
            # 2. broken-anchor (missing anchor & valid -1 duplicate anchor)
            # 3. unindexed-page
            # 4. sync-conflict
            # 5. hardcoded-path
            # 6. stale-updated
            # 7. orphan-page
            # 8. bad-slug
            # 9. wikilink-unconverted
            # 10. depth-limit (> 4 segments in strict)
            # 11. unlinked-index (a Domain index missing from its Brain index)
            (vault / "infra" / "net").mkdir(parents=True)
            (vault / "infra" / "net" / "@INDEX.md").write_text("# Net\n- [hub.md](hub.md)\n", encoding="utf-8")
            (vault / "infra" / "@INDEX.md").write_text("# Infra\n", encoding="utf-8")
            (vault / "infra" / "net" / "hub.md").write_text(
                "---\ntype: index\nupdated: 2020-01-01\n---\n"
                "# Hub\n## Sec\n## Sec\n"
                "Valid dup anchor: [ok](#sec-1)\n"
                "Broken anchor: [bad](#sec-99)\n"
                "Broken md: [missing](ghost.md)\n"
                "Broken asset: ![img](assets/missing.png)\n"
                "Wikilink: [[Unconverted Note]]\n"
                "Hardcoded: C:\\Users\\johndoe\\AppData\\Local\\tool.exe\n",
                encoding="utf-8",
            )
            # Unlisted 4-segment leaf under `infra/net/hub/leaf.md`
            (vault / "infra" / "net" / "hub").mkdir()
            (vault / "infra" / "net" / "hub" / "leaf.md").write_text("# Unlisted Leaf\n", encoding="utf-8")
            # 5-segment deep page violating `depth-limit` + `bad-slug` (spaces & parens) + `orphan-page`
            (vault / "infra" / "net" / "hub" / "too-deep").mkdir()
            (vault / "infra" / "net" / "hub" / "too-deep" / "Bad Slug (Draft).md").write_text(
                "# Too Deep\n", encoding="utf-8"
            )
            # Sync conflict artifact
            (vault / "infra" / "net" / "hub.sync-conflict-20261222.md").write_text("conflict\n", encoding="utf-8")
            (vault / "README.md").write_text("# Getting started\n", encoding="utf-8")
            (vault / "infra" / "README.md").write_text("# Note\n", encoding="utf-8")

            lint_res = run_lint(ctx, strict=True)
            bad_names = {i["page_id"] for i in lint_res["issues"] if i["rule"] == "bad-slug"}
            self.assertNotIn("README.md", bad_names)
            self.assertIn("infra/README.md", bad_names)
            self.assertFalse(lint_res["ok"])
            triggered_rules = set(lint_res["by_rule"].keys())
            expected_11 = {
                "broken-link",
                "broken-anchor",
                "unindexed-page",
                "sync-conflict",
                "hardcoded-path",
                "stale-updated",
                "orphan-page",
                "bad-slug",
                "wikilink-unconverted",
                "depth-limit",
                "unlinked-index",
            }
            self.assertEqual(expected_11 - triggered_rules, set())
            # CLI `xpkm lint --strict --check` must return exit code 1!
            self.assertEqual(_run_cli(["lint", "--vault", str(vault), "--strict", "--check", "--json"]), EXIT_CHECK_FAILED)

    def test_legacy_hub_rename_requires_choice_and_supports_page_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            self.assertEqual(_run_cli(["init", "--vault", tmp]), EXIT_OK)
            domain = vault / "study" / "graphics"
            topic = domain / "rendering"
            topic.mkdir(parents=True)
            original = "# Overview\nA useful detail. [Leaf](rendering/pbr.md)\n"
            (domain / "rendering.md").write_text(original, encoding="utf-8")
            (topic / "pbr.md").write_text("# Leaf\n[See](../rendering.md#overview)\n", encoding="utf-8")
            args = ["rename", "--vault", tmp, "study/graphics/rendering.md", "study/graphics/overview.md", "--apply"]
            self.assertEqual(_run_cli(args), EXIT_USAGE_OR_CONFIG)
            self.assertEqual(_run_cli(args + ["--page-only", "--with-children"]), EXIT_USAGE_OR_CONFIG)
            self.assertEqual(_run_cli(args + ["--page-only"]), EXIT_OK)
            self.assertEqual((domain / "overview.md").read_text(encoding="utf-8"), original)
            self.assertFalse((domain / "rendering.md").exists())
            self.assertIn("(../overview.md#overview)", (topic / "pbr.md").read_text(encoding="utf-8"))
            self.assertFalse((domain / "overview").exists())

    def test_fix_rename_clip_home_log_status_doctor_migrate_and_mcp(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            vault = base / "vault"
            self.assertEqual(_run_cli(["init", "--vault", str(vault), "--json"]), EXIT_OK)

            # Write CRLF page with trailing spaces, backslash link, duplicate blank lines, and no final newline
            (vault / "sop").mkdir(exist_ok=True)
            (vault / "sop" / "assets").mkdir(exist_ok=True)
            (vault / "sop" / "assets" / "diag.png").write_bytes(b"\x89PNG\r\n\x1a\nfake")
            (vault / "sop" / "@INDEX.md").write_bytes(b"# SOP\r\n\r\n| File | Desc |\r\n|---|---|\r\n| [old-guide.md](old-guide.md) | Guide |\r\n")
            (vault / "sop" / "old-guide.md").write_bytes(
                b"---\r\nsummary: Guide\r\n---\r\n# Old Guide   \r\n\r\n\r\n\r\nSee ![d](assets\\diag.png) and [idx](@INDEX.md#sop)   \r\n```sh\r\necho 'keep   '   \r\n\r\n\r\n```\r\nEnd"
            )
            (vault / "work" / "caller.md").write_bytes(
                b"# Caller\r\nJump to [guide](../sop/old-guide.md#old-guide).\r\n"
            )

            # 1. `xpkm fix --apply --fill-updated` preserves CRLF and codeblock whitespace!
            self.assertEqual(_run_cli(["fix", "--vault", str(vault), "--apply", "--fill-updated", "--json"]), EXIT_OK)
            fixed_bytes = (vault / "sop" / "old-guide.md").read_bytes()
            self.assertEqual(detect_eol(fixed_bytes), "\r\n")
            fixed_txt = fixed_bytes.decode("utf-8")
            self.assertIn("updated:", fixed_txt)
            self.assertIn("(assets/diag.png)", fixed_txt)
            self.assertIn("echo 'keep   '   ", fixed_txt)

            # 2. `xpkm rename` moves `sop/old-guide.md` -> `infra/ops/new-guide.md`, updating incoming link + `#anchor` + own `assets/diag.png`!
            self.assertEqual(
                _run_cli(["rename", "--vault", str(vault), "sop/old-guide.md", "infra/ops/new-guide.md", "--apply", "--json"]),
                EXIT_OK,
            )
            self.assertFalse((vault / "sop" / "old-guide.md").exists())
            moved_bytes = (vault / "infra" / "ops" / "new-guide.md").read_bytes()
            self.assertEqual(detect_eol(moved_bytes), "\r\n")
            self.assertIn("(../../sop/assets/diag.png)", moved_bytes.decode("utf-8"))
            caller_txt = (vault / "work" / "caller.md").read_text(encoding="utf-8")
            self.assertIn("(../infra/ops/new-guide.md#old-guide)", caller_txt)
            self.assertTrue(any((vault / "@local" / "backups").glob("rename-*.json")))

            # 3. `xpkm clip` local file into `@raw/clips/` with deduplication and `untrusted: true`
            ext_src = base / "external-memo.md"
            ext_src.write_text("# External Memo\nClipped research notes.\n", encoding="utf-8")
            self.assertEqual(
                _run_cli(["clip", str(ext_src), "--vault", str(vault), "--slug", "ext-memo", "--tags", "research", "--json"]),
                EXIT_OK,
            )
            raw_clips = list((vault / "@raw" / "clips").glob("*ext-memo.md"))
            self.assertEqual(len(raw_clips), 1)
            self.assertIn("untrusted: true", raw_clips[0].read_text(encoding="utf-8"))
            # Reading `@raw/...` without `--raw` fails with exit 2; with `--raw` succeeds with `0`!
            rel_raw = f"@raw/clips/{raw_clips[0].name}"
            self.assertEqual(_run_cli(["read", rel_raw, "--vault", str(vault), "--json"]), EXIT_USAGE_OR_CONFIG)
            self.assertEqual(_run_cli(["read", rel_raw, "--raw", "--vault", str(vault), "--json"]), EXIT_OK)

            # 4. `xpkm home --apply` & `xpkm home --check`, `xpkm log`, `xpkm index --no-embed`, `xpkm status`, `xpkm doctor`
            self.assertEqual(_run_cli(["home", "--vault", str(vault), "--apply", "--json"]), EXIT_OK)
            self.assertEqual(_run_cli(["home", "--vault", str(vault), "--check", "--json"]), EXIT_OK)
            self.assertEqual(
                _run_cli(["log", "Renamed SOP guide into infra/ops", "--kind", "structure", "--links", "infra/ops/new-guide.md", "--vault", str(vault), "--json"]),
                EXIT_OK,
            )
            self.assertIn("infra/ops/new-guide.md", (vault / "@logs" / "log.md").read_text(encoding="utf-8"))
            self.assertEqual(_run_cli(["index", "--vault", str(vault), "--no-embed", "--json"]), EXIT_OK)
            self.assertEqual(_run_cli(["status", "--vault", str(vault), "--json"]), EXIT_OK)
            self.assertEqual(_run_cli(["doctor", "--vault", str(vault), "--json"]), EXIT_OK)

            # 5. Cross-Plan Contract (c): `xpkm migrate` (`[[wikilink]]`, `![[embed]]`, slug collisions, `@example`/`@template` noise, `ad-icon`/`ad-flex` -> Callout!)
            legacy = base / "legacy_mindnotes"
            mig_out = base / "migrated_vault"
            (legacy / "@example").mkdir(parents=True)
            (legacy / "@example" / "noise.md").write_text("# Noise\n", encoding="utf-8")
            (legacy / "@template").mkdir(parents=True)
            (legacy / "@template" / "tpl.md").write_text("# Template\n", encoding="utf-8")
            (legacy / "Notes").mkdir(parents=True)
            (legacy / "Notes" / "INDEX.md").write_text("# Overview\n", encoding="utf-8")
            (legacy / "@INDEX.md").write_text("# Root\n[Notes](Notes/INDEX.md#overview)\n", encoding="utf-8")
            (legacy / "Images").mkdir(parents=True)
            (legacy / "Images" / "Arch Diagram.png").write_bytes(b"\x89PNG\r\n\x1a\nimg")
            (legacy / "Notes" / "My Topic & Guide (2026).md").write_text(
                "# My Topic\n\n## Core Setup\nDetails here.\n", encoding="utf-8"
            )
            # Intentional slug collision: `My Topic & Guide [2026].md` cleans to same stem -> `-2.md`!
            (legacy / "Notes" / "My Topic & Guide [2026].md").write_text("# Duplicate Topic\n", encoding="utf-8")
            (legacy / "Diary").mkdir(parents=True)
            (legacy / "Diary" / "2026-12-22.md").write_text(
                "# Daily\n"
                "Link: [[My Topic & Guide (2026)#Core Setup|Setup Ref]]\n"
                "Embed: ![[Arch Diagram.png|600]]\n\n"
                "```ad-flex\n"
                "title: Summary Box\n"
                "collapse: open\n"
                "Inner **markdown** line.\n"
                "```\n",
                encoding="utf-8",
            )
            # Safety check: refusing `--to == --source`!
            self.assertEqual(
                _run_cli(["migrate", "--source", str(legacy), "--to", str(legacy), "--json"]),
                EXIT_USAGE_OR_CONFIG,
            )
            self.assertEqual(
                _run_cli(["migrate", "--source", str(legacy), "--to", str(mig_out), "--apply", "--json"]),
                EXIT_OK,
            )
            self.assertFalse((mig_out / "@example").exists())
            self.assertFalse((mig_out / "@template").exists())
            self.assertTrue((mig_out / "notes" / "@INDEX.md").is_file())
            self.assertIn("[Notes](notes/@INDEX.md#overview)", (mig_out / "@INDEX.md").read_text(encoding="utf-8"))
            self.assertTrue((mig_out / "notes" / "my-topic-and-guide-2026.md").is_file())
            self.assertTrue((mig_out / "notes" / "my-topic-and-guide-2026-2.md").is_file())
            diary_mig = (mig_out / "diary" / "2026-12-22.md").read_text(encoding="utf-8")
            self.assertIn("[Setup Ref](../notes/my-topic-and-guide-2026.md#core-setup)", diary_mig)
            self.assertIn("![Arch Diagram.png](../@attachments/arch-diagram.png)", diary_mig)
            self.assertIn("> [!flex]+ Summary Box\n> Inner **markdown** line.", diary_mig)

            # 6. `mcp_server.py` (`XPKM`) JSON-RPC 2.0 check
            init_resp = mcp_server.handle_rpc_request({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
            self.assertEqual(init_resp["result"]["serverInfo"]["name"], "XPKM")
            tools_resp = mcp_server.handle_rpc_request({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
            tool_names = {t["name"] for t in tools_resp["result"]["tools"]}
            self.assertIn("xpkm_query", tool_names)
            self.assertIn("xpkm_read", tool_names)
            call_resp = mcp_server.handle_rpc_request(
                {
                    "jsonrpc": "2.0",
                    "id": 3,
                    "method": "tools/call",
                    "params": {"name": "xpkm_read", "arguments": {"page_id": "infra/ops/new-guide.md", "neighbors": True}},
                },
                cli_vault=str(vault),
            )
            self.assertFalse(call_resp["result"]["isError"])
            parsed_tool_out = json.loads(call_resp["result"]["content"][0]["text"])
            self.assertEqual(parsed_tool_out["page_id"], "infra/ops/new-guide.md")

            # Verify MCP blocked_paths enforcement returns isError=True with exit_code=3
            (vault / "@local" / "config.yaml").write_text('vault:\n  blocked_paths: ["life"]\n', encoding="utf-8")
            (vault / "life" / "sec.md").write_text("secret\n", encoding="utf-8")
            blocked_mcp = mcp_server.handle_rpc_request(
                {
                    "jsonrpc": "2.0",
                    "id": 4,
                    "method": "tools/call",
                    "params": {"name": "xpkm_read", "arguments": {"page_id": "Life/sec.md"}},
                },
                cli_vault=str(vault),
            )
            self.assertTrue(blocked_mcp["result"]["isError"])
            self.assertEqual(json.loads(blocked_mcp["result"]["content"][0]["text"])["exit_code"], EXIT_BLOCKED_PATH)


if __name__ == "__main__":
    unittest.main()
