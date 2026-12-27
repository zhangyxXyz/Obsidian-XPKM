"""Offline directory maintenance: temporary vaults only, never touching the user's vault."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tests.test_cli_ops_lint_migrate import _run_cli
from xpkm_core.config import load_xpkm_context
from xpkm_core.directory import maintain_directories
from xpkm_core.example_paths import example_manifest
from xpkm_core.lint import run_lint
from xpkm_core.ops import run_init
from xpkm_core.safety import ConfigOrArgError, EXIT_OK, EXIT_USAGE_OR_CONFIG


class DirectoryTests(unittest.TestCase):
    def setUp(self) -> None:
        vault = tempfile.TemporaryDirectory()
        self.addCleanup(vault.cleanup)
        self.root = Path(vault.name).resolve()
        run_init(self.root)
        self.ctx = load_xpkm_context(cli_vault=self.root, env={})

    def put(self, rel: str, text: str) -> Path:
        file = self.root / rel
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(text.encode("utf-8"))
        return file

    def read(self, rel: str) -> str:
        return (self.root / rel).read_bytes().decode("utf-8")

    def snapshot(self) -> dict[str, bytes]:
        return {p.relative_to(self.root).as_posix(): p.read_bytes() for p in self.root.rglob("*") if p.is_file()}

    def test_author_style_survives_force_and_respects_privacy(self) -> None:
        rel = "meta/writing-style.md"
        self.assertIn("## 我的写作偏好", self.read(rel))
        for original in ("", "## 我的写作偏好\n\n标题用问句。\n"):
            note = self.put(rel, original)
            run_init(self.root, force=True)
            self.assertEqual(self.read(rel), original)
        note.unlink()
        self.put("@local/config.yaml", 'vault:\n  blocked_paths: ["meta"]\n')
        run_init(self.root, force=True)
        self.assertFalse(note.exists())

    def test_examples_link_once_without_entering_custom(self) -> None:
        self.put("@example/@INDEX.md", "# 示例\n")
        self.put("@example/00-guide.md", "# 示例入口\n")
        self.put("@example/sample-cards/10-asset.md", "# 示例数据\n")
        self.put("@example/custom/sub/one.md", "# 我的笔记\n")
        self.assertEqual(maintain_directories(self.ctx, apply=True)["changed"], ["@example/@INDEX.md", "@INDEX.md"])
        self.assertIn("[示例入口](00-guide.md)", self.read("@example/@INDEX.md"))
        self.assertNotIn("sample-cards", self.read("@example/@INDEX.md"))
        self.assertIn("@example/@INDEX.md", self.read("@INDEX.md"))
        self.assertFalse((self.root / "@example/custom/@INDEX.md").exists())
        self.assertEqual(maintain_directories(self.ctx)["changed"], [])
        self.put("@local/config.yaml", "vault:\n  blocked_paths: ['@example']\n")
        self.put("@INDEX.md", "# 导航\n")
        ctx = load_xpkm_context(cli_vault=self.root, env={})
        maintain_directories(ctx, apply=True)
        self.assertNotIn("@example", self.read("@INDEX.md"))

    def test_example_lint_tracks_only_public_files(self) -> None:
        files = {"@example/00-guide.md": b"# Example\n", "@example/@attachments/showcase/test.svg": b"<svg/>"}
        self.put("setup/examples.json", example_manifest(files).decode())
        for path, content in files.items():
            self.put(path, content.decode())
        self.put("@example/custom/personal.md", "# Experiment\n")
        self.put("@example/custom/sub/secret.sync-conflict.md", "# PRIVATE\n")
        maintain_directories(self.ctx, apply=True)
        before = self.snapshot()
        self.assertEqual(run_lint(self.ctx, strict=True)["issues"], [])
        self.assertEqual(before, self.snapshot())
        self.put("@example/mine.md", "not a kit file")
        self.put("@example/00-guide.md", "# Modified\n")
        self.put("@example/@INDEX.md", "# Old\n")
        (self.root / "@example/@attachments/showcase/test.svg").unlink()
        issues = run_lint(self.ctx, strict=True)["issues"]
        self.assertEqual({i["rule"] for i in issues}, {"example-modified", "example-location", "example-missing", "index-drift"})
        self.assertNotIn("personal.md", str(issues))
        self.put("@local/config.yaml", "vault:\n  blocked_paths: ['@example', '@attachments']\n")
        ctx = load_xpkm_context(cli_vault=self.root, env={})
        self.assertFalse(any(i["rule"].startswith("example-") for i in run_lint(ctx)["issues"]))
        self.put("setup/examples.json", example_manifest({**files, "@example/custom/unsafe.md": b""}).decode())
        self.assertEqual(run_lint(self.ctx)["by_rule"].get("example-manifest"), 1)

    def test_example_assets_never_fall_back_to_root_or_custom(self) -> None:
        index = "@example/00-guide.md"
        asset = "@example/@attachments/showcase/test.svg"
        old = "@attachments/showcase/test.svg"
        self.put(old, "shared image")
        self.put(asset, "example image")
        for dest in ("../@attachments/showcase/test.svg", "custom/test.svg", "./@attachments/showcase/test.svg"):
            with self.subTest(dest=dest):
                note = self.put(index, f"# Example\n\n![image]({dest})\n")
                files = {index: note.read_bytes(), asset: b"example image"}
                self.put("setup/examples.json", example_manifest(files).decode())
                count = run_lint(self.ctx)["by_rule"].get("example-link", 0)
                self.assertEqual(count, 0 if dest.startswith("./") else 1)
        for path in (old, "@example/@INDEX.md", "@example/custom/unsafe.md"):
            with self.subTest(path=path):
                self.put("setup/examples.json", example_manifest({index: b"# Example", path: b""}).decode())
                issues = [i for i in run_lint(self.ctx)["issues"] if i["rule"].startswith("example-")]
                self.assertEqual([(i["rule"], i["severity"]) for i in issues], [("example-manifest", "error")])
        self.assertEqual(self.read(old), "shared image")

    def test_init_noop_and_dry_run_then_bottom_up_apply_with_no_database(self) -> None:
        self.assertEqual(maintain_directories(self.ctx)["changed"], [])
        self.put("study/graphics/shading/lighting.md", "---\ntitle: 照明模型\n---\n# 备用标题\n")
        self.put("study/graphics/readme.md", "# 图形入门\n")
        self.put("study/graphics/empty/.placeholder", "")
        self.put("study/graphics/empty-topic/file.md", "# 临时\n").unlink()
        before = self.snapshot()
        plan = maintain_directories(self.ctx)
        self.assertFalse(plan["applied"])
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(plan["created"], [
            "study/graphics/empty/@INDEX.md", "study/graphics/empty-topic/@INDEX.md",
            "study/graphics/shading/@INDEX.md", "study/graphics/@INDEX.md",
        ])
        self.assertEqual(plan["changed"], plan["created"] + ["study/@INDEX.md"])
        result = maintain_directories(self.ctx, apply=True)
        self.assertTrue(result["applied"])
        self.assertEqual(result["warnings"], [])
        self.assertEqual(result["changed"], plan["changed"])
        domain = self.read("study/graphics/@INDEX.md")
        self.assertIn("view-mode: preview", domain)
        self.assertIn("- [图形入门](readme.md)", domain)
        self.assertIn("- [shading](shading/@INDEX.md)", domain)
        self.assertNotIn("lighting.md", domain)
        self.assertNotIn("shading", self.read("study/@INDEX.md"))
        self.assertIn("- [备用标题](lighting.md)", self.read("study/graphics/shading/@INDEX.md"))
        self.assertEqual(run_lint(self.ctx, strict=True)["issues"], [])
        after = self.snapshot()
        self.assertEqual(maintain_directories(self.ctx, apply=True)["changed"], [])
        self.assertEqual(self.snapshot(), after)
        self.assertFalse(self.ctx.db_path.exists())
        for name, data in before.items():
            if name not in plan["changed"]:
                self.assertEqual(after[name], data)

    def test_cli_preview_and_apply_include_setup_guides_but_not_distributed_tools(self) -> None:
        self.put("setup/installers/readme.md", "# 工具开发文档\n")
        self.put("setup/skills/readme.md", "# 技能实现\n")
        self.put("setup/getting-started.md", "# 新设备接入\n")
        self.put("meta/about.md", "# 规范\n")
        args = ["directories", "--vault", str(self.root)]
        before = self.snapshot()
        self.assertEqual(_run_cli(args), EXIT_OK)
        self.assertEqual(_run_cli(args + ["--dry-run", "--json"]), EXIT_OK)
        self.assertEqual(before, self.snapshot())
        self.assertEqual(_run_cli(args + ["--apply", "--json"]), EXIT_OK)
        self.assertIn("[新设备接入](getting-started.md)", self.read("setup/@INDEX.md"))
        self.assertIn("[规范](about.md)", self.read("meta/@INDEX.md"))
        self.assertIn("(setup/@INDEX.md)", self.read("@INDEX.md"))
        self.assertNotIn("readme.md", self.read("setup/@INDEX.md"))
        self.assertFalse((self.root / "setup/installers/@INDEX.md").exists())
        self.assertEqual(maintain_directories(self.ctx)["changed"], [])

    def test_uninitialized_directory_is_not_a_write_target(self) -> None:
        with tempfile.TemporaryDirectory() as dirname:
            root = Path(dirname)
            (root / "readme.md").write_bytes(b"# Project\n")
            self.assertEqual(_run_cli(["directories", "--vault", dirname, "--apply"]), EXIT_USAGE_OR_CONFIG)
            self.assertEqual(os.listdir(root), ["readme.md"])

    def test_direct_note_and_topic_share_a_domain_without_mixing_sections(self) -> None:
        self.put("study/math/@INDEX.md", "# 数学\n\n## 专题\n\n- [数论](numbers/@INDEX.md)\n")
        self.put("study/math/numbers/@INDEX.md", "# Number theory\n")
        self.put("study/math/algebra/@INDEX.md", "# 代数\n")
        self.put("study/math/start.md", "# 起步\n")
        self.assertEqual(maintain_directories(self.ctx, apply=True)["warnings"], [])
        self.assertEqual(self.read("study/math/@INDEX.md").split("# math\n")[1],
                         "\n- [algebra](algebra/@INDEX.md)\n- [numbers](numbers/@INDEX.md)\n- [起步](start.md)\n")

    def test_custom_index_replaced_and_backed_up_exactly_with_escaped_labels(self) -> None:
        original = (
            "\ufeff---\r\naliases: [入口]\r\n---\r\n# 手写中文标题\r\n原有说明\n"
            "## 专题\r\n\r\n- **[自定义名](<./shading/@INDEX.md#overview> \"附注\")** — 别名\r\n"
            "  后续说明\r\n\r\n## 本级文档\r\n\r\n- [旧文](old.md) 与 [相关](related.md)\r\n"
            "\r\n## 说明\r\n~~~md\r\n- [示例](new.md)\r\n~~~\r\n- [失效链接](missing.md)\r\n"
        )
        self.put("study/graphics/@INDEX.md", original)
        self.put("study/graphics/shading/@INDEX.md", "# Overview\n")
        self.put("study/graphics/images/@INDEX.md", "# 图像处理\n")
        self.put("study/graphics/old.md", "# 原文\n")
        self.put("study/graphics/related.md", "# 另一个标题\n")
        self.put("study/graphics/new.md", "# 观察 [HDR] 资料\n")
        self.put("study/graphics/版本 (1)#50%.md", "# 编码路径\n")
        report = maintain_directories(self.ctx, apply=True)
        self.assertEqual(report["warnings"], [])
        self.assertIn("[graphics](graphics/@INDEX.md)", self.read("study/@INDEX.md"))
        self.assertEqual(self.read(report["backups"]["study/graphics/@INDEX.md"]), original)
        actual = self.read("study/graphics/@INDEX.md")
        self.assertTrue(actual.startswith("\ufeff---\r\n"))
        self.assertEqual(actual.split("# graphics\r\n")[1],
                         "\r\n- [images](images/@INDEX.md)\r\n- [shading](shading/@INDEX.md)\r\n"
                         "- [观察 \\[HDR\\] 资料](new.md)\r\n- [原文](old.md)\r\n"
                         "- [另一个标题](related.md)\r\n- [编码路径](版本%20%281%29%2350%25.md)\r\n")
        self.assertEqual(maintain_directories(self.ctx)["changed"], [])

    def test_diary_periods_and_days_insert_newest_first_with_current_h1(self) -> None:
        self.put("work/diary/2025-03/@INDEX.md", "# 2025 年 3 月\n\n- [手写标题](2025-03-05.md) 春天\n")
        for date in ["2025-02-01", "2025-03-02", "2025-03-05", "2025-03-11"]:
            self.put(f"work/diary/{date[:7]}/{date}.md", "---\ntype: diary\n---\n# 今日进展\n")
        self.assertEqual(maintain_directories(self.ctx, apply=True)["warnings"], [])
        period = self.read("work/diary/@INDEX.md")
        self.assertIn("[2025-03](2025-03/@INDEX.md)\n- [2025-02](2025-02/@INDEX.md)", period)
        self.assertEqual(self.read("work/diary/2025-03/@INDEX.md").split("# 2025-03\n")[1],
                         "\n- [今日进展](2025-03-11.md)\n- [今日进展](2025-03-05.md)\n- [今日进展](2025-03-02.md)\n")
        self.assertEqual(run_lint(self.ctx, strict=True)["issues"], [])

    def test_blocked_excluded_system_conflict_and_deep_entries_stay_invisible(self) -> None:
        self.put("@local/config.yaml", (
            "vault:\n  blocked_paths: ['life', 'study/secrets', 'study/crypto/INDEX.md', 'work/f.md']\n"
            "  exclude_dirs: ['work/excluded']\nhome:\n  exclude_brains: ['shared']\n"
        ))
        ctx = load_xpkm_context(cli_vault=self.root, env={})
        for name in [
            "life/p.md", "study/secrets/p.md", "study/crypto/k.md", "work/f.md", "shared/x.md", "work/excluded/x.md",
            "@raw/x.md", "@example/y.md", ".trash/x.md", "setup/tools/x.md", "meta/tools/x.md",
            "work/.hidden.md", "work/@hidden.md", "work/assets/x.md", "work/attachments/z.md",
            "work/a/b/c/deep.md", "work/hidden.sync-conflict-2335.md", "SHOWCASE-GUIDE.md", "MIGRATION-REPORT.md",
        ]:
            self.put(name, "# PRIVATE_TOKEN\n")
        self.put("work/allowed.md", "# study%2Fsecrets%2Fp.md\n")
        self.put("setup/getting-started.md", "# 开始\n")
        initial = self.snapshot()
        report = maintain_directories(ctx, apply=True)
        self.assertEqual(set(report["changed"]), {"setup/@INDEX.md", "work/@INDEX.md", "@INDEX.md",
                                                  "work/a/@INDEX.md", "work/a/b/@INDEX.md"})
        self.assertNotIn("secrets", str(report))
        self.assertIn("[allowed](allowed.md)", self.read("work/@INDEX.md"))
        self.assertIn("[开始](getting-started.md)", self.read("setup/@INDEX.md"))
        for name, data in self.snapshot().items():
            if name in report["changed"]:
                self.assertNotIn(b"PRIVATE_TOKEN", data)
            else:
                self.assertEqual(initial[name], data)

    def test_ambiguous_or_unfinished_indexes_are_not_replaced(self) -> None:
        for name, index, raw in [
            ("legacy", "INDEX.md", "# Legacy\n"),
            ("case", "@index.md", "# Lowercase\n"),
            ("conflict", "@INDEX.sync-conflict-1.md", "# Conflict\n"),
            ("fence", "@INDEX.md", "# Unfinished\n~~~md\n"),
            ("incomplete", "@INDEX.md", "---\ntitle: unfinished\n"),
        ]:
            self.put(f"study/{name}/{index}", raw)
            self.put(f"study/{name}/note.md", "# 内容\n")
        before = self.snapshot()
        report = maintain_directories(self.ctx, apply=True)
        self.assertEqual(report["changed"], [])
        self.assertEqual(len(report["warnings"]), 5)
        self.assertEqual(self.snapshot(), before)

    def test_in_vault_and_external_symlinks_not_followed(self) -> None:
        outside = tempfile.TemporaryDirectory()
        self.addCleanup(outside.cleanup)
        secret = self.put("@raw/hidden.md", "# PRIVATE_TOKEN\n")
        ext = Path(outside.name) / "external.md"
        ext.write_bytes(b"# Outside\n")
        nav = self.root / "study" / "skip" / "@INDEX.md"
        nav.parent.mkdir()
        try:
            (self.root / "study" / "alias.md").symlink_to(secret)
            (self.root / "study" / "outside").symlink_to(ext.parent, target_is_directory=True)
            nav.symlink_to(ext)
        except OSError:
            self.skipTest("File symlinks unavailable")
        self.put("study/skip/extra.md", "# 内容\n")
        result = maintain_directories(self.ctx, apply=True)
        self.assertEqual(result["changed"], [])
        self.assertTrue(nav.is_symlink())
        self.assertEqual(os.listdir(ext.parent), ["external.md"])
        self.assertEqual(ext.read_bytes(), b"# Outside\n")

    def test_concurrent_changes_not_overwritten(self) -> None:
        self.put("study/read.md", "# Hello\n")
        original_read = Path.read_bytes
        idx = self.root / "study" / "@INDEX.md"

        def concurrent_read(path: Path) -> bytes:
            original = original_read(path)
            if path == idx:
                path.write_bytes(b"# Edited\n")
            return original

        with patch.object(Path, "read_bytes", concurrent_read), self.assertRaises(ConfigOrArgError):
            maintain_directories(self.ctx, apply=True)
        self.assertEqual(idx.read_bytes(), b"# Edited\n")

    def test_policy_change_aborts_pending_writes(self) -> None:
        self.put("work/project/read.md", "# Hello\n")
        original_read = Path.read_text

        def change_policy(path: Path, *args, **kwargs) -> str:
            original = original_read(path, *args, **kwargs)
            if path.name == "read.md":
                self.put("@local/config.yaml", 'vault:\n  blocked_paths: ["work"]\n')
            return original

        with patch.object(Path, "read_text", change_policy), self.assertRaises(ConfigOrArgError):
            maintain_directories(self.ctx, apply=True)
        self.assertFalse((self.root / "work/project/@INDEX.md").exists())
