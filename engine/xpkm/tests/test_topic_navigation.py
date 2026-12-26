"""Strict Domain navigation, explicit page-only moves and Topic directory moves."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from xpkm_core.config import load_xpkm_context
from xpkm_core.fix import run_fix
from xpkm_core.search import SearchFilters, execute_query
from xpkm_core.store import WikiStore
from xpkm_core.lint import run_lint
from xpkm_core.ops import generate_home_markdown, run_init, run_rename
from xpkm_core.safety import BlockedPathError, ConfigOrArgError, EXIT_OK, EXIT_USAGE_OR_CONFIG
from tests.test_cli_ops_lint_migrate import _run_cli


class TestTopicNavigation(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        run_init(self.root)
        self.ctx = load_xpkm_context(cli_vault=self.root, allow_desktop_fallback=False)
        self.domain = self.root / "study" / "graphics"
        self.topic = self.domain / "rendering"
        self.topic.mkdir(parents=True)
        self.idx = self.domain / "@INDEX.md"
        self.brain = self.root / "study" / "@INDEX.md"
        self.brain.write_text("# Study\n[Graphics](graphics/@INDEX.md)\n", encoding="utf-8")
        self.idx.write_bytes(
            b"\xef\xbb\xbf# Graphics\r\n- [Guide](guide.md)\r\n"
            b"- [My own title](rendering/@INDEX.md#overview) - notes\r\n  handwritten continuation\r\n"
            b"\r\n## More\r\n```md\r\n- [Sample](rendering/@INDEX.md)\r\n```\r\n"
        )
        (self.topic / "@INDEX.md").write_text(
            "---\nview-mode: preview\n---\n# 渲染知识\n\n## Overview\n\n- [PBR](pbr.md#pbr) — 理论基础\n",
            encoding="utf-8",
        )
        (self.domain / "guide.md").write_text(
            "# Guide\n[Topic](rendering/@INDEX.md#overview) [Leaf](rendering/pbr.md#pbr) [Dir](rendering/)\n"
            "`[code](rendering/@INDEX.md#overview)`\n",
            encoding="utf-8",
        )
        (self.topic / "pbr.md").write_text(
            "# PBR\n[Up](@INDEX.md#overview) [Intro](../guide.md) ![](img/test.png)\n", encoding="utf-8"
        )
        (self.topic / "img").mkdir()
        (self.topic / "img" / "test.png").write_bytes(b"asset")

    def test_directory_navigation_includes_topics_but_excludes_indexes_from_search(self) -> None:
        rules = (self.root / "meta" / "knowledge-conventions.md").read_text(encoding="utf-8")
        self.assertIn("rendering/@INDEX.md", rules)
        self.assertIn("日记月份", rules)
        self.assertEqual(run_lint(self.ctx)["by_rule"], {"index-drift": 3})
        for indexed in (False, True):
            if indexed:
                WikiStore(self.ctx).sync_index(incremental=False, compute_embeddings=False)
            result = execute_query(self.ctx, "渲染知识", SearchFilters(mode="fts" if indexed else "auto", no_sync=True))
            self.assertFalse(any(hit["page_id"].endswith("/@INDEX.md") for hit in result["hits"]))
        self.assertFalse(any(f.name == "@INDEX.md" for f, *_ in WikiStore(self.ctx).scan_indexable_files()))
        run_fix(self.ctx, fill_updated=True, apply=True)
        self.assertNotIn("updated:", (self.topic / "@INDEX.md").read_text(encoding="utf-8"))

    def test_strict_rejects_skipped_levels_and_missing_direct_links(self) -> None:
        self.idx.write_text("# Graphics\n- [Guide](guide.md)\n- [PBR](rendering/pbr.md)\n", encoding="utf-8")
        (self.topic / "@INDEX.md").write_text("# Overview\n", encoding="utf-8")
        issues = run_lint(self.ctx)["issues"]
        self.assertEqual({(i["rule"], i["page_id"], i["target"]) for i in issues}, {
            ("index-drift", "study/@INDEX.md", ""),
            ("index-drift", "study/graphics/@INDEX.md", ""),
            ("index-drift", "study/graphics/rendering/@INDEX.md", ""),
            ("unlinked-index", "study/graphics/@INDEX.md", "rendering/pbr.md"),
            ("unlinked-index", "study/graphics/rendering/@INDEX.md", "study/graphics/@INDEX.md"),
            ("unindexed-page", "study/graphics/rendering/pbr.md", "study/graphics/rendering/@INDEX.md"),
        })
        (self.topic / "@INDEX.md").unlink()
        issues = run_lint(self.ctx)["issues"]
        self.assertTrue(any(i["rule"] == "unlinked-index" and "Missing directory" in i["message"] for i in issues))
        self.ctx.config["vault"]["layout_mode"] = "compat"
        self.assertFalse(any(i["rule"] in ("unlinked-index", "unindexed-page") for i in run_lint(self.ctx)["issues"]))

    def test_legacy_index_is_never_a_search_hit_or_a_strict_navigation_replacement(self) -> None:
        legacy = self.topic / "INDEX.md"
        legacy.write_text("# LegacyIndexToken\n", encoding="utf-8")
        overrides = self.root / "@local" / "config.yaml"
        overrides.write_text('vault:\n  index_filenames: ["Directory.md"]\n', encoding="utf-8")
        ctx = load_xpkm_context(cli_vault=self.root, allow_desktop_fallback=False)
        self.assertEqual(set(ctx.config["vault"]["index_filenames"]), {"Directory.md", "@INDEX.md", "INDEX.md"})
        for indexed in (False, True):
            if indexed:
                WikiStore(ctx).sync_index(incremental=False, compute_embeddings=False)
            hits = execute_query(ctx, "LegacyIndexToken", SearchFilters(mode="fts" if indexed else "auto", no_sync=True))
            self.assertFalse(any(h["page_id"].endswith("INDEX.md") for h in hits["hits"]))
        home, _ = generate_home_markdown(ctx)
        self.assertIn("](@INDEX.md)", home)
        self.assertNotIn("LegacyIndexToken", home)
        (self.topic / "@INDEX.md").unlink()
        self.assertTrue(any(i["rule"] == "unlinked-index" and i["page_id"].endswith("/@INDEX.md")
                            for i in run_lint(ctx)["issues"]))
        self.assertFalse(any(i["page_id"].endswith("/INDEX.md") for i in run_lint(ctx)["issues"]))

    def test_legacy_index_block_rule_also_protects_the_replacement(self) -> None:
        (self.root / "@local" / "config.yaml").write_text('vault:\n  blocked_paths: ["study/INDEX.md"]\n', encoding="utf-8")
        ctx = load_xpkm_context(cli_vault=self.root, allow_desktop_fallback=False)
        self.assertIn("study/@INDEX.md", ctx.blocked_prefixes)
        # The stale parent entry is visible, but the target must not be echoed.
        found = run_lint(ctx)["issues"]
        self.assertEqual([(i["page_id"], i["rule"], i["target"]) for i in found],
                         [("@INDEX.md", "blocked-reference", ""), ("@INDEX.md", "index-drift", "")])

    def test_missing_ancestor_and_blocked_parent(self) -> None:
        self.brain.unlink()
        root_idx = self.root / "@INDEX.md"
        root_idx.write_text(
            "".join(line for line in root_idx.read_text(encoding="utf-8").splitlines(keepends=True) if "(study/@INDEX.md)" not in line),
            encoding="utf-8",
        )
        self.assertEqual(run_lint(self.ctx)["by_rule"], {"unlinked-index": 1, "index-drift": 4})
        (self.root / "@local" / "config.yaml").write_text('vault:\n  blocked_paths: ["study/@INDEX.md"]\n', encoding="utf-8")
        self.assertEqual(run_lint(load_xpkm_context(cli_vault=self.root))["issues"], [])

    def test_topic_rename_cli_rebuilds_links_preserving_note_anchors_assets_and_eol(self) -> None:
        args = ["rename", "--vault", str(self.root), "--from-topic", "study/graphics/rendering",
                "--to-topic", "study/graphics/shading", "--json"]
        before = self.idx.read_bytes()
        old_topic_index = (self.topic / "@INDEX.md").read_bytes()
        self.assertEqual(_run_cli(args), EXIT_OK)
        self.assertTrue(self.topic.is_dir())
        self.assertEqual(self.idx.read_bytes(), before)
        self.assertEqual(_run_cli(args + ["--apply"]), EXIT_OK)
        self.assertFalse(self.topic.exists())
        moved = self.domain / "shading"
        self.assertEqual((moved / "img" / "test.png").read_bytes(), b"asset")
        self.assertIn(old_topic_index, [f.read_bytes() for f in (self.root / "@local/backups/navigation").glob("*.bak")])
        self.assertIn("# shading\n\n- [PBR](pbr.md)", (moved / "@INDEX.md").read_text(encoding="utf-8"))
        self.assertIn("(@INDEX.md)", (moved / "pbr.md").read_text(encoding="utf-8"))
        self.assertTrue(self.idx.read_bytes().startswith(b"\xef\xbb\xbf---\r\n"))
        self.assertIn(b"- [shading](shading/@INDEX.md)\r\n", self.idx.read_bytes())
        guide = (self.domain / "guide.md").read_text(encoding="utf-8")
        self.assertIn("[Topic](shading/@INDEX.md) [Leaf](shading/pbr.md#pbr) [Dir](shading/)", guide)
        self.assertIn("`[code](rendering/@INDEX.md#overview)`", guide)
        self.assertEqual(run_lint(self.ctx)["issues"], [])

    def test_cross_domain_rebuilds_parent_entries_and_archives_legacy_notes(self) -> None:
        other = self.root / "study" / "physics"
        other.mkdir()
        (other / "@INDEX.md").write_text("# Physics\n", encoding="utf-8")
        self.brain.write_text("# Study\n- [Graphics](graphics/@INDEX.md)\n- [Physics](physics/@INDEX.md)\n", encoding="utf-8")
        plan = run_rename(self.ctx, from_topic="study/graphics/rendering", to_topic="study/physics/light", apply=True)
        self.assertFalse(self.topic.exists())
        src = self.idx.read_text(encoding="utf-8")
        self.assertNotIn("## More", src)
        self.assertNotIn("My own title", src)
        self.assertNotIn("rendering/", src)
        dst = (other / "@INDEX.md").read_text(encoding="utf-8")
        self.assertTrue(dst.endswith("# physics\n\n- [light](light/@INDEX.md)\n"))
        self.assertIn("(../../graphics/guide.md)", (other / "light" / "pbr.md").read_text(encoding="utf-8"))
        self.assertEqual(run_lint(self.ctx)["issues"], [])
        backup = json.loads(Path(plan["backup_manifest"]).read_text(encoding="utf-8"))
        self.assertIn("My own title", backup["files"]["study/graphics/@INDEX.md"]["original_text"])
        self.assertEqual(backup["files"]["study/physics/@INDEX.md"]["original_text"], "# Physics\n")

    def test_cross_domain_replaces_duplicate_or_mixed_entries_and_archives_them(self) -> None:
        old = "# Graphics\n- [Topic](rendering/@INDEX.md) [Other](guide.md)\n- [Duplicate](rendering/@INDEX.md)"
        self.idx.write_text(old, encoding="utf-8")
        result = run_rename(self.ctx, from_topic="study/graphics/rendering", to_topic="study/physics/light", apply=True)
        backup = json.loads(Path(result["backup_manifest"]).read_text(encoding="utf-8"))
        self.assertEqual(backup["files"]["study/graphics/@INDEX.md"]["original_text"], old)
        self.assertTrue(self.idx.read_text(encoding="utf-8").endswith("# graphics\n\n- [Guide](guide.md)\n"))
        new = (self.root / "study/physics/@INDEX.md").read_text(encoding="utf-8")
        self.assertEqual(new.count("(light/@INDEX.md)"), 1)
        self.assertEqual(run_lint(self.ctx)["issues"], [])

    def test_page_move_transfers_direct_entry_to_its_new_index(self) -> None:
        run_rename(self.ctx, "study/graphics/guide.md", "study/graphics/rendering/start.md", apply=True)
        self.assertNotIn("[Guide]", self.idx.read_text(encoding="utf-8"))
        self.assertIn("[Guide](start.md)", (self.topic / "@INDEX.md").read_text(encoding="utf-8"))
        self.assertEqual(run_lint(self.ctx)["issues"], [])

    def test_domain_move_transfers_subtree_including_indexes_and_removes_old_empty_directories(self) -> None:
        run_rename(self.ctx, from_domain="study/graphics", to_domain="work/rendering", apply=True)
        self.assertFalse(self.domain.exists())
        self.assertIn("- [rendering](rendering/@INDEX.md)", (self.root / "work/@INDEX.md").read_text(encoding="utf-8"))
        self.assertIn("[rendering](rendering/@INDEX.md)", (self.root / "work/rendering/@INDEX.md").read_text(encoding="utf-8"))
        self.assertIn("[PBR](pbr.md)", (self.root / "work/rendering/rendering/@INDEX.md").read_text(encoding="utf-8"))
        self.assertEqual(run_lint(self.ctx)["issues"], [])

    def test_deleted_target_is_detected_and_deduplicated_on_rename(self) -> None:
        stale = self.idx.read_text(encoding="utf-8") + "\n- [Removed](shading/@INDEX.md)\n"
        self.idx.write_text(stale, encoding="utf-8")
        self.assertEqual(run_lint(self.ctx)["by_rule"], {"broken-link": 1, "index-drift": 3})
        run_rename(self.ctx, from_topic="study/graphics/rendering", to_topic="study/graphics/shading", apply=True)
        current = self.idx.read_text(encoding="utf-8")
        self.assertEqual(current.count("(shading/@INDEX.md)"), 1)
        self.assertNotIn("Removed", current)
        self.assertEqual(run_lint(self.ctx)["issues"], [])

    def test_page_only_preserves_wrapped_urls_queries_titles_and_local_fragments(self) -> None:
        (self.topic / "img" / "preview 1.png").write_bytes(b"preview")
        overview = (
            "# Overview\n[Self](#overview) [Self also](<#overview>)\n"
            "![Image](rendering/img/preview%201.png?sz=2#part) [Guide](<guide.md#guide>)\n"
            "[External](<https://example.org/rendering.md?x=1#overview>)\n"
        )
        (self.domain / "rendering.md").write_text(overview, encoding="utf-8")
        original = "# Graphics\n"
        references = self.domain / "refs.md"
        refs = (
            '[Wrapped](<rendering.md?x=1#overview> "title") [Plain](rendering.md?size=1#overview)\n'
            "[Local](#graphics) [Untouched](guide.md?foo#guide)\n"
        )
        references.write_text(original + refs, encoding="utf-8")
        run_rename(self.ctx, "study/graphics/rendering.md", "study/graphics/overview.md", page_only=True, apply=True)
        self.assertEqual((self.domain / "overview.md").read_text(encoding="utf-8"), overview)
        self.assertEqual(references.read_text(encoding="utf-8"), original + refs.replace("rendering.md", "overview.md"))
        self.assertFalse((self.domain / "overview").exists())
        # Page-only rename does not rewrite unrelated child navigation.
        issues = run_lint(self.ctx)["issues"]
        self.assertEqual([(i["rule"], i["page_id"]) for i in issues], [
            ("index-drift", "study/graphics/rendering/@INDEX.md")
        ])

    def test_cross_domain_rebases_encoded_destinations_and_local_fragments(self) -> None:
        other = self.root / "study" / "physics"
        other.mkdir()
        (other / "@INDEX.md").write_text("# Physics\n", encoding="utf-8")
        self.brain.write_text("# Study\n[Graphics](graphics/@INDEX.md) [Physics](physics/@INDEX.md)\n", encoding="utf-8")
        (self.domain / "preview #1.png").write_bytes(b"image")
        (self.topic / "refs.md").write_text(
            "# Overview\n[Self](#overview)\n- [PBR](<pbr.md?v=1#pbr>)\n"
            "![Image](../preview%20%231.png?size=4#foo) [External](<https://example.org/p#x>)\n",
            encoding="utf-8",
        )
        run_rename(self.ctx, from_topic="study/graphics/rendering", to_topic="study/physics/light", apply=True)
        dst = (other / "light" / "refs.md").read_text(encoding="utf-8")
        self.assertIn("[PBR](<pbr.md?v=1#pbr>)", dst)
        self.assertIn("[Self](#overview)", dst)
        self.assertIn("![Image](../../graphics/preview%20%231.png?size=4#foo)", dst)
        self.assertIn("[External](<https://example.org/p#x>)", dst)
        self.assertEqual(run_lint(self.ctx)["issues"], [])

    def test_legacy_with_children_preserves_hub_body_and_moves_leaf_and_asset(self) -> None:
        (self.domain / "rendering.md").write_text("# Overview\nUnique detail. [Leaf](rendering/pbr.md)\n", encoding="utf-8")
        (self.topic / "pbr.md").write_text("# PBR\n[Overview](../rendering.md)\n", encoding="utf-8")
        self.assertEqual(_run_cli([
            "rename", "--vault", str(self.root), "study/graphics/rendering.md", "study/graphics/shading.md",
            "--with-children", "--apply",
        ]), EXIT_OK)
        self.assertIn("Unique detail. [Leaf](shading/pbr.md)", (self.domain / "shading.md").read_text(encoding="utf-8"))
        self.assertIn("(../shading.md)", (self.domain / "shading" / "pbr.md").read_text(encoding="utf-8"))
        self.assertEqual((self.domain / "shading" / "img" / "test.png").read_bytes(), b"asset")
        self.assertFalse(self.topic.exists())

    def test_move_empty_topic_generates_its_index_and_updates_ancestors(self) -> None:
        (self.domain / "empty").mkdir()
        run_rename(self.ctx, from_topic="study/graphics/empty", to_topic="study/physics/light", apply=True)
        self.assertFalse((self.domain / "empty").exists())
        self.assertIn("# light\n", (self.root / "study/physics/light/@INDEX.md").read_text(encoding="utf-8"))
        self.assertIn("[light](light/@INDEX.md)", (self.root / "study/physics/@INDEX.md").read_text(encoding="utf-8"))

    def test_generated_indexes_cannot_be_renamed_into_articles_or_overwrite_them(self) -> None:
        for src, dst in (("study/graphics/@INDEX.md", "study/graphics/user.md"),
                         ("study/graphics/guide.md", "study/other/@INDEX.md")):
            with self.subTest(source=src), self.assertRaises(ConfigOrArgError):
                run_rename(self.ctx, src, dst, apply=True)
            self.assertTrue((self.root / src).is_file())
            self.assertFalse((self.root / dst).exists())

    def test_topic_move_refuses_ignored_conflicts_instead_of_splitting_the_directory(self) -> None:
        conflict = self.topic / "pbr.sync-conflict.md"
        conflict.write_text("unresolved", encoding="utf-8")
        with self.assertRaises(ConfigOrArgError):
            run_rename(self.ctx, from_topic="study/graphics/rendering", to_topic="study/graphics/shading", apply=True)
        self.assertEqual(conflict.read_text(encoding="utf-8"), "unresolved")
        self.assertTrue((self.topic / "pbr.md").exists())
        self.assertFalse((self.domain / "shading").exists())

    def test_reject_partial_or_ambiguous_moves_before_writing(self) -> None:
        src, dst = "study/graphics/rendering", "study/graphics/shading"
        args = ["rename", "--vault", str(self.root), "--from-topic", src]
        self.assertEqual(_run_cli(args), EXIT_USAGE_OR_CONFIG)
        self.assertEqual(_run_cli(args + ["--to-topic", dst, "--with-children"]), EXIT_USAGE_OR_CONFIG)
        for invalid in ("study/graphics", "study/graphics/rendering/other", src, "study/../graphics/new", "setup/tools/forbidden"):
            with self.subTest(invalid=invalid), self.assertRaises(ConfigOrArgError):
                run_rename(self.ctx, from_topic=src, to_topic=invalid, apply=True)
        for restricted in (src, dst, src + "/pbr.md", dst + "/nested", "study/graphics/@INDEX.md"):
            (self.root / "@local" / "config.yaml").write_text(
                f'vault:\n  blocked_paths: ["{restricted}"]\n', encoding="utf-8"
            )
            with self.subTest(restricted=restricted), self.assertRaises(BlockedPathError):
                run_rename(load_xpkm_context(cli_vault=self.root), from_topic=src, to_topic=dst, apply=True)
        (self.domain / "shading").mkdir()
        (self.domain / "shading" / "@INDEX.md").write_text("# Existing\n", encoding="utf-8")
        with self.assertRaises(ConfigOrArgError):
            run_rename(self.ctx, from_topic=src, to_topic=dst, apply=True)
        self.assertTrue((self.topic / "pbr.md").exists())
        self.assertEqual((self.root / dst / "@INDEX.md").read_text(encoding="utf-8"), "# Existing\n")
        self.assertFalse(any(self.ctx.backups_dir.glob("rename-*.json")))
