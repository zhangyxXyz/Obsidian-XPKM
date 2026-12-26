"""Keep the shipped example in sync with the authoring and folder-click contracts."""

import unittest
import tempfile
import shutil
from pathlib import Path

from engine.xpkm.xpkm_core.example_links import check_example_links
from engine.xpkm.xpkm_core.example_paths import parse_example_manifest
from engine.xpkm.xpkm_core.parser import parse_markdown_page
from engine.xpkm.xpkm_core.config import load_xpkm_context
from engine.xpkm.xpkm_core.ops import run_navigation


ROOT = Path(__file__).resolve().parents[2]
DEMO = ROOT / "demo"


class TestDemoNavigation(unittest.TestCase):
    def test_diary_layout(self):
        notes = list(DEMO.glob("*/diary/**/20*.md"))
        self.assertTrue(notes)
        for path in notes:
            with self.subTest(path=path):
                self.assertEqual(path.parent.name, path.stem[:7])
                text = path.read_text(encoding="utf-8")
                parts = ["type: diary", "```ad-diary\ndate: " + path.stem, "## 📋 待办清单", "\n#todo\n", "## 💡 MEMO", "\n#memo\n", "## 每日总结"]
                for part in parts:
                    self.assertEqual(text.count(part), 1, part)
                offsets = [text.index(part) for part in parts]
                self.assertEqual(offsets, sorted(offsets))

    def test_clean_replica_recreates_published_indexes_and_home(self):
        # A replica has no prior indexes, local DB or plugin state to draw on.
        with tempfile.TemporaryDirectory() as tmp:
            replica = Path(tmp)
            (replica / "@config").mkdir()
            shutil.copyfile(DEMO / "@config/config.yaml", replica / "@config/config.yaml")
            notes = list(DEMO.glob("*.md")) + list((DEMO / "setup").glob("*.md"))
            notes.extend((DEMO / "@example").glob("[0-9][0-9]-*.md"))
            for name in ("infra", "study", "work", "life", "shared", "inbox", "meta"):
                notes.extend((DEMO / name).rglob("*.md"))
            for note in notes:
                if note.name in {"@INDEX.md", "Home.md"}:
                    continue
                target = replica / note.relative_to(DEMO)
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(note, target)
            ctx = load_xpkm_context(cli_vault=replica, allow_desktop_fallback=False)
            first = run_navigation(ctx, apply=True)
            self.assertFalse(first["warnings"])
            expected = {p.relative_to(DEMO).as_posix() for p in notes if p.name in {"@INDEX.md", "Home.md"}}
            expected.add("@example/@INDEX.md")
            self.assertEqual(set(first["created"]), expected)
            for rel in sorted(expected):
                with self.subTest(rebuilt=rel):
                    self.assertEqual((replica / rel).read_text(encoding="utf-8"),
                                     (DEMO / rel).read_text(encoding="utf-8"))
            self.assertEqual(run_navigation(ctx, apply=False)["changed"], [])
            self.assertFalse(ctx.db_path.exists())

    def test_example_pages_and_local_assets(self):
        # @example is deliberately outside the normal knowledge index.
        files = parse_example_manifest((DEMO / "setup/examples.json").read_bytes())
        check_example_links({name: (DEMO / name).read_bytes() for name in files})
        pages = {}
        assets = set()
        for name in files:
            self.assertTrue(name.startswith("@example/"), name)
            if not name.endswith(".md"):
                self.assertTrue(name.startswith("@example/@attachments/"), name)
                continue
            path = DEMO / name
            page = parse_markdown_page(name, path.read_text(encoding="utf-8"))
            pages[name] = page
            with self.subTest(example=name):
                for link in page.links:
                    self.assertFalse(link.escapes_root)
                    self.assertTrue((DEMO / link.dst).is_file(), f"{name}:{link.line_no} → {link.dst}")
                    if link.is_image:
                        assets.add(link.dst)
                for field in ("banner", "cover_local"):
                    asset = page.frontmatter.get(field)
                    if asset:
                        assets.add(asset)
        self.assertEqual(assets, set(files) - set(pages))

        index = "@example/@INDEX.md"
        self.assertNotIn(index, files)
        pages[index] = parse_markdown_page(index, (DEMO / index).read_text(encoding="utf-8"))
        self.assertTrue(pages[index].frontmatter["xpkm-local"])
        entries = [link for link in pages[index].links if link.dst.startswith("@example/")]
        for number in range(8):
            prefix = f"{number:02d}"
            targets = [link.dst for link in entries if link.link_text.startswith(prefix)]
            self.assertEqual(len(targets), 1, prefix)
            self.assertTrue(targets[0].startswith(f"@example/{prefix}-"), targets[0])

        reachable = {index}
        queue = [index]
        while queue:
            for link in pages[queue.pop()].links:
                if link.dst in pages and link.dst not in reachable:
                    reachable.add(link.dst)
                    queue.append(link.dst)
        self.assertEqual(reachable, set(pages))

    def test_indexes_only_list_children_and_direct_articles(self):
        # Restrict this test to the published sample. Never inspect local/runtime folders.
        for prefix in ("", "infra", "study", "work", "life", "shared", "inbox", "meta", "setup"):
            folder = DEMO / prefix
            dirs = [folder]
            if prefix and prefix != "setup":
                dirs.extend(p for p in folder.rglob("*") if p.is_dir()
                            and not any(part.startswith((".", "@")) for part in p.relative_to(folder).parts))
            for directory in dirs:
                path = directory / "@INDEX.md"
                rel = path.relative_to(DEMO)
                with self.subTest(index=rel):
                    text = path.read_text(encoding="utf-8")
                    page = parse_markdown_page(rel.as_posix(), text)
                    self.assertEqual(page.frontmatter["view-mode"], "preview")
                    self.assertNotRegex(text, r"(?m)^>\s*\[!abstract\]")
                    targets = [link.dst for link in page.links if link.kind == "page"]
                    # The demo excludes its showcase walkthrough at the root.
                    expected = [p for p in directory.glob("*.md") if p != path and p != DEMO / "SHOWCASE-GUIDE.md"]
                    self.assertLessEqual(len(rel.parts), 4)
                    expected.extend(p for p in directory.glob("*/@INDEX.md")
                                    if not p.parent.name.startswith((".", "@")) or p.parent.name == "@example")
                    self.assertCountEqual(targets, [p.relative_to(DEMO).as_posix() for p in expected])
                    self.assertTrue(page.frontmatter["xpkm-local"])
                    self.assertEqual(page.title, directory.name if directory != DEMO else "知识库目录")
                    self.assertNotIn("banner", page.frontmatter)
                    if len(rel.parts) == 4:
                        self.assertFalse(directory.with_suffix(".md").exists())
                        lines = text.splitlines()
                        for link in page.links:
                            self.assertTrue(lines[link.line_no - 1].startswith("- ["))
                        if directory.parent.name == "diary":
                            self.assertEqual(targets, sorted(targets, reverse=True))
                            self.assertTrue(all(Path(t).stem.startswith(directory.name + "-") for t in targets))

    def test_template_types_and_domain_example(self):
        setup = ROOT / "setup"
        for filename, kind in (
            ("templates/note-knowledge.md", "note"),
            ("skills/xpkm/templates/knowledge-note.md", "note"),
            ("templates/note-structured/sop.md", "sop"),
            ("templates/note-structured/experience.md", "experience"),
        ):
            page = parse_markdown_page(filename, (setup / filename).read_text(encoding="utf-8"))
            self.assertEqual(page.page_type, kind)
            self.assertTrue({"status", "summary", "tags", "aliases", "source"} <= page.frontmatter.keys())
        template = (setup / "skills/xpkm/templates/domain-index.md").read_text(encoding="utf-8")
        page = parse_markdown_page("study/graphics/@INDEX.md", template)
        self.assertTrue(page.frontmatter["xpkm-local"])
        self.assertEqual(page.title, "graphics")
        self.assertIn("\n- [topic-slug](topic-slug/@INDEX.md)", template)
        self.assertNotIn("[!abstract]", template)
        self.assertCountEqual([link.dst for link in page.links], [
            "study/graphics/topic-slug/@INDEX.md", "study/graphics/standalone.md",
        ])
        topic = (setup / "skills/xpkm/templates/topic-index.md").read_text(encoding="utf-8")
        page = parse_markdown_page("study/graphics/topic-slug/@INDEX.md", topic)
        self.assertEqual(page.frontmatter["view-mode"], "preview")
        self.assertCountEqual([link.dst for link in page.links], [
            "study/graphics/topic-slug/article.md", "study/graphics/topic-slug/guide.md",
        ])
