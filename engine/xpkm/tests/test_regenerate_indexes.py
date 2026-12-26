"""Local navigation rebuilt on new, partial and upgraded vaults."""

from __future__ import annotations

import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from xpkm_core.config import load_xpkm_context
from xpkm_core.directory import backup_navigation, regenerate_indexes
from xpkm_core.safety import ConfigOrArgError


class RegenerateIndexTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.put("@config/config.yaml", "schema_version: 1\n")

    def ctx(self):
        return load_xpkm_context(cli_vault=self.root, env={})

    def put(self, name: str, content: str):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content.encode("utf-8"))
        return path

    def read(self, name: str):
        return (self.root / name).read_bytes().decode("utf-8")

    def snapshot(self):
        return {p.relative_to(self.root).as_posix(): p.read_bytes() for p in self.root.rglob("*") if p.is_file()}

    def test_fresh_replica_and_repeat_rebuild(self):
        self.put("study/graphics/gpu/01.md", "---\ntitle: 顶点着色器\n---\n# 备用标题\n")
        self.put("study/graphics/gpu/02.md", "# 片元着色器\n")
        self.put("study/graphics/顶点 (10).md", "no heading\n")
        self.put("setup/guide.md", "# 安装说明\n")
        self.put("setup/tools/runtime.md", "# Excluded\n")
        self.put("@example/01-callouts.md", "# 示例\n")
        self.put("@example/custom/mine.md", "# Personal\n")
        self.put("@example/other.md", "# Not a numbered example\n")
        self.put("@raw/legacy/01.md", "# Ignored\n")
        (self.root / "inbox").mkdir()
        for date in ("2026-01-01", "2026-05-09", "2026-05-07"):
            self.put(f"work/diary/{date[:7]}/{date}.md", "# 记录\n")
        before = self.snapshot()
        plan = regenerate_indexes(self.ctx())
        self.assertEqual(before, self.snapshot())
        result = regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(plan["created"], result["created"])
        self.assertEqual(result["warnings"], [])
        self.assertEqual(result["backups"], {})
        root = self.read("@INDEX.md")
        self.assertIn("xpkm-local: true", root)
        self.assertIn("[全库汇总](Home.md)", root)
        self.assertIn("[@example](@example/@INDEX.md)", root)
        self.assertIn("[study](study/@INDEX.md)", root)
        self.assertIn("[inbox](inbox/@INDEX.md)", root)
        self.assertNotIn("graphics", root)
        self.assertIn("[graphics](graphics/@INDEX.md)", self.read("study/@INDEX.md"))
        self.assertIn("[备用标题](01.md)", self.read("study/graphics/gpu/@INDEX.md"))
        self.assertIn("[片元着色器](02.md)", self.read("study/graphics/gpu/@INDEX.md"))
        self.assertIn("[顶点 (10)](顶点%20%2810%29.md)", self.read("study/graphics/@INDEX.md"))
        self.assertIn("[安装说明](guide.md)", self.read("setup/@INDEX.md"))
        self.assertIn("[示例](01-callouts.md)", self.read("@example/@INDEX.md"))
        self.assertNotIn("other", self.read("@example/@INDEX.md"))
        for directory in ("@raw", "setup/tools", "@example/custom"):
            self.assertFalse((self.root / directory / "@INDEX.md").exists())
        dates = self.read("work/diary/2026-05/@INDEX.md")
        self.assertLess(dates.index("2026-05-09"), dates.index("2026-05-07"))
        months = self.read("work/diary/@INDEX.md")
        self.assertLess(months.index("2026-05"), months.index("2026-01"))
        after = self.snapshot()
        self.assertEqual(regenerate_indexes(self.ctx(), apply=True)["changed"], [])
        self.assertEqual(after, self.snapshot())
        for name in result["created"]:
            (self.root / name).unlink()
        self.assertEqual(self.snapshot(), before)
        regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(after, self.snapshot())

    def test_lowercase_index_is_an_article_and_trailing_hash_is_part_of_its_label(self):
        self.put("study/index.md", "# C#\n")
        self.put("study/other.md", "# C# ###\n")
        result = regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(result["warnings"], [])
        self.assertTrue(self.read("study/@INDEX.md").endswith("- [C#](index.md)\n- [C#](other.md)\n"))

    def test_generated_titles_and_rows_update_without_archiving_transient_output(self):
        self.put("work/a.md", "# 初版\n")
        self.put("work/b.md", "# 要删除\n")
        regenerate_indexes(self.ctx(), apply=True)
        self.put("work/a.md", "# 已更新\n")
        (self.root / "work/b.md").unlink()
        changes = regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(changes["changed"], ["work/@INDEX.md"])
        self.assertIn("[已更新](a.md)", self.read("work/@INDEX.md"))
        self.assertNotIn("要删除", self.read("work/@INDEX.md"))
        self.assertEqual(changes["backups"], {})
        self.assertFalse((self.root / "@local/backups").exists())

    def test_nested_folders_with_non_ascii_and_spaces(self):
        self.put("工作 项目/图形学/着色器/one.md", "# 第一章\n")
        for skip in ("_local", "_config", "@hidden", ".private", ".obsidian"):
            self.put(f"{skip}/secret.md", "# 不应出现\n")
        result = regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(result["warnings"], [])
        self.assertEqual(len(result["created"]), 4)
        self.assertIn("[工作 项目](工作%20项目/@INDEX.md)", self.read("@INDEX.md"))
        self.assertIn("[图形学](图形学/@INDEX.md)", self.read("工作 项目/@INDEX.md"))
        self.assertIn("[第一章](one.md)", self.read("工作 项目/图形学/着色器/@INDEX.md"))
        self.assertEqual(regenerate_indexes(self.ctx(), apply=True)["changed"], [])

    def test_archive_custom_content_and_regenerate_sorted_rows_preserving_bom(self):
        root = ("\ufeff# 入口\r\n\r\n导读\r\n\r\n- [中文目录](work/@INDEX.md) 说明\r\n"
                "- [本机没有](life/@INDEX.md) 不应显示\r\n  私人说明\r\n")
        self.put("@INDEX.md", root)
        content = "# 工作记录\n\n细节\n\n- [先看第二篇](b.md) 有说明\n- [再看第一篇](a.md)\n"
        self.put("work/@INDEX.md", content)
        self.put("work/a.md", "# A\n")
        self.put("work/b.md", "# B\n")
        self.put("work/c.md", "# C\n")
        before = self.snapshot()
        plan = regenerate_indexes(self.ctx())
        self.assertIn("@INDEX.md", plan["would_backup"])
        self.assertEqual(before, self.snapshot())
        result = regenerate_indexes(self.ctx(), apply=True)
        current = self.read("@INDEX.md")
        self.assertTrue(current.startswith("\ufeff---\r\n"))
        self.assertIn("# 知识库目录\r\n\r\n- [work](work/@INDEX.md)", current)
        self.assertNotIn("导读", current)
        self.assertNotIn("本机没有", current)
        self.assertNotIn("私人说明", current)
        self.assertTrue(self.read("work/@INDEX.md").endswith("# work\n\n- [A](a.md)\n- [B](b.md)\n- [C](c.md)\n"))
        self.assertIn("[C](c.md)", self.read("work/@INDEX.md"))
        backup = result["backups"]["@INDEX.md"]
        self.assertEqual(self.read(backup), root)
        self.assertEqual(backup, backup_navigation(self.ctx(), "@INDEX.md", root.encode()))
        initial_backup = result["backups"]["work/@INDEX.md"]
        self.assertEqual(self.read(initial_backup), content)
        self.assertEqual(regenerate_indexes(self.ctx(), apply=True)["changed"], [])
        self.put("work/d.md", "# D\n")
        changed = regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(changed["backups"], {})
        self.assertEqual(self.read(initial_backup), content)
        self.assertEqual(len(list((self.root / "@local/backups/navigation").iterdir())), 2)

    def test_blocked_scope_is_not_imported_from_old_index(self):
        self.put("@local/config.yaml", "vault:\n  blocked_paths: ['life', 'work/hidden', 'Home.md']\n")
        self.put("@INDEX.md", "# Sensitive\n\n- [私人](life/@INDEX.md) 不应显示\n")
        self.put("life/@INDEX.md", "# PRIVATE\n")
        self.put("life/note.md", "# PRIVATE\n")
        self.put("work/@INDEX.md", "# 工作\n\n[[hidden/sensitive|不应显示]]\n")
        self.put("work/hidden/item.md", "# 不应显示\n")
        self.put("work/item.md", "# 正常\n")
        result = regenerate_indexes(self.ctx(), apply=True)
        self.assertNotIn("life", str(result))
        self.assertNotIn("hidden", str(result))
        self.assertNotIn("Home.md", self.read("@INDEX.md"))
        self.assertEqual(self.read("life/@INDEX.md"), "# PRIVATE\n")
        self.assertIn("正常", self.read("work/@INDEX.md"))
        for name in result["changed"]:
            self.assertNotIn("不应显示", self.read(name))
            self.assertNotIn("Sensitive", self.read(name))
        self.assertEqual(regenerate_indexes(self.ctx(), apply=True)["changed"], [])

    def test_protect_edited_generated_intro(self):
        self.put("life/guide.md", "# 生活\n")
        regenerate_indexes(self.ctx(), apply=True)
        name = "life/@INDEX.md"
        customized = self.read(name).replace("# life", "# 日常生活\n\n导读")
        self.put(name, customized)
        self.put("life/new.md", "# 加入\n")
        result = regenerate_indexes(self.ctx(), apply=True)
        self.assertNotIn("导读", self.read(name))
        self.assertEqual(self.read(result["backups"][name]), customized)

    def test_hidden_roots_are_removed_even_if_their_files_exist(self):
        self.put("@local/config.yaml", "vault:\n  exclude_dirs: ['custom']\nhome:\n  exclude_brains: ['life']\n")
        self.put("@INDEX.md", "# 首页\n- [Private](life/@INDEX.md) 不应显示\n"
                             "- [Private](custom/@INDEX.md)\n    隐藏的导读\n- [保留](SHOWCASE-GUIDE.md)\n")
        for folder in ("life", "custom"):
            self.put(folder + "/@INDEX.md", "# Private\n")
        self.put("SHOWCASE-GUIDE.md", "# Guide\n")
        regenerate_indexes(self.ctx(), apply=True)
        current = self.read("@INDEX.md")
        self.assertNotIn("SHOWCASE-GUIDE.md", current)
        self.assertNotIn("Private", current)
        self.assertNotIn("导读", current)
        self.assertNotIn("不应显示", current)

    def test_archive_does_not_follow_links_or_overwrite_a_concurrent_edit(self):
        path = self.put("@INDEX.md", "# 初版\n")
        when_backed_up = backup_navigation

        def edit(ctx, rel, before, **kwargs):
            name = when_backed_up(ctx, rel, before, **kwargs)
            path.write_bytes(b"# Edited\n")
            return name

        with patch("xpkm_core.directory.backup_navigation", edit), self.assertRaises(ConfigOrArgError):
            regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(self.read("@INDEX.md"), "# Edited\n")
        archive = next((self.root / "@local/backups/navigation").glob("*.bak"))
        self.assertEqual(archive.read_text(encoding="utf-8"), "# 初版\n")
        sentinel = self.put("@local/other.txt", "do not overwrite")
        # A second edit has its own archival digest.
        digest = hashlib.sha256(b"@INDEX.md\n# Edited\n").hexdigest()
        archive = archive.with_name(digest + ".bak")
        os.link(sentinel, archive)
        with self.assertRaises(ConfigOrArgError):
            regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(self.read("@INDEX.md"), "# Edited\n")
        self.assertEqual(sentinel.read_bytes(), b"do not overwrite")

    def test_invalid_target_and_backup_collision_do_not_overwrite(self):
        self.put("study/@INDEX.md", "---\ntitle: 文档\n")
        self.put("study/a.md", "# Note\n")
        self.put("work/@INDEX.sync-conflict-1.md", "# No winner\n")
        self.put("work/b.md", "# Note\n")
        result = regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(len(result["warnings"]), 2)
        self.assertEqual(self.read("study/@INDEX.md"), "---\ntitle: 文档\n")
        self.assertFalse((self.root / "work/@INDEX.md").exists())
        original = "# 保留\n\n- [删除](missing.md)\n"
        self.put("@INDEX.md", original)
        digest = hashlib.sha256(("@INDEX.md\n" + original).encode()).hexdigest()
        self.put(f"@local/backups/navigation/{digest}.bak", "other")
        with self.assertRaises(ConfigOrArgError):
            regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(self.read("@INDEX.md"), original)

    def test_refuse_unconfigured_repository_even_with_an_index(self):
        self.put("@INDEX.md", "# Hand-written\n")
        (self.root / "@config/config.yaml").unlink()
        before = self.snapshot()
        with self.assertRaises(ConfigOrArgError):
            regenerate_indexes(self.ctx(), apply=True)
        self.assertEqual(before, self.snapshot())
