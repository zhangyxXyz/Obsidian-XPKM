"""Check the authoring guide against the optional example kit and shipped theme."""

import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / "setup/examples/@example"
GUIDE = ROOT / "setup/skills/xpkm/reference/article-layout.md"
NATIVE = {
    "note", "abstract", "summary", "tldr", "info", "todo", "tip", "hint",
    "important", "success", "check", "done", "question", "help", "faq",
    "warning", "caution", "attention", "failure", "fail", "missing", "danger",
    "error", "bug", "example", "quote", "cite",
}
CALLOUT = r"\[!([\w-]+)(?:\|([^\]\n]+))?\]"


def text(path):
    return path.read_text(encoding="utf-8")


class TestArticleLayout(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = text(GUIDE)
        cls.kit = "\n".join(text(p) for p in KIT.glob("[0-9]*.md"))
        cls.css = re.sub(r"/\*.*?\*/", "", text(ROOT / "themes/xpkm/theme.css"), flags=re.S)

    def test_font_defaults_match_style_settings_and_demo(self):
        theme = ROOT / "themes/xpkm/theme.css"
        self.assertEqual(theme.read_bytes(), (ROOT / "demo/.obsidian/themes/XPKM/theme.css").read_bytes())
        for name in ("xpkm-font-sans", "xpkm-font-mono"):
            section = text(theme).split(f"  - id: {name}\n", 1)[1].split("\n  - id:", 1)[0]
            setting = re.search(r'(?m)^    default: "([^"]+)"$', section).group(1)
            stack = re.search(rf"--{name}:\s*([^;]+);", self.css).group(1)
            self.assertEqual(setting, stack)
            self.assertTrue(stack.startswith("'0xProto Nerd Font Mono', '0xProto Nerd Font',"))
            self.assertNotIn("monolisa", stack.casefold())

    def test_example_lookup_paths(self):
        # Resolve from the vault, including on machines with a user-level Skill copy.
        paths = set(re.findall(r"@example/([^`\"\s]+\.md)", self.guide))
        self.assertIn("@INDEX.md", paths)
        self.assertFalse((KIT / "@INDEX.md").exists())
        self.assertIn("00-guide.md", paths)
        self.assertEqual(paths - {"@INDEX.md"}, {p.name for p in KIT.glob("*.md")})
        generated = text(ROOT / "demo/@example/@INDEX.md")
        for path in paths - {"@INDEX.md"}:
            self.assertIn(f"]({path})", generated)

    def test_non_native_callouts_have_examples_and_css(self):
        samples = set(re.findall(r"^> " + CALLOUT, self.kit, flags=re.M))
        mentioned = set(re.findall(CALLOUT, self.guide))
        self.assertIn(("infobox", ""), mentioned)
        self.assertIn(("example", "noborder grid"), mentioned)
        for kind, metadata in mentioned:
            if kind in NATIVE and not metadata:
                continue
            with self.subTest(kind=kind, metadata=metadata):
                self.assertIn((kind, metadata), samples)
                if kind not in NATIVE:
                    self.assertRegex(self.css, rf'\[data-callout[*~^]?="{re.escape(kind)}"')
                for token in metadata.split():
                    self.assertRegex(self.css, rf'\[data-callout-metadata[*~^]?="{re.escape(token)}"')

    def test_skill_and_searchable_guide_cover_themes_callouts(self):
        kinds = set(re.findall(r'\[data-callout[*~^]?="([\w-]+)"', self.css))
        modifiers = set(re.findall(r'\[data-callout-metadata[*~^]?="([\w-]+)"', self.css))
        # The icon callout also accepts icon-prefixed metadata.
        custom = kinds - (modifiers - {"icon"}) - NATIVE
        self.assertTrue({"bookinfo", "flex", "cornell", "stickies2", "page-preview"} <= custom)
        for guide in (GUIDE, ROOT / "setup/guides/article-layout.md"):
            with self.subTest(guide=guide):
                documented = {kind for kind, _ in re.findall(CALLOUT, text(guide))}
                self.assertEqual(custom, documented - NATIVE)
        self.assertIn("](article-layout.md)", text(ROOT / "setup/guides/usage.md"))
        self.assertIn("](reference/article-layout.md)", text(ROOT / "setup/skills/xpkm/SKILL.md"))

    def test_page_classes_match_layout_examples_and_theme(self):
        layouts = text(KIT / "04-cssclasses-and-layouts.md")
        classes = {
            name.strip()
            for names in re.findall(r"cssclasses: \[([^\]]+)\]", self.guide)
            for name in names.split(",")
        }
        self.assertTrue({"moc-index", "cards", "noyaml"}.issubset(classes))
        self.assertIn("`type: diary`", self.guide)
        self.assertIn("`#memo`", self.guide)
        for name in classes:
            with self.subTest(name=name):
                self.assertIn(f"`{name}`", layouts)
                self.assertRegex(self.css, rf"\.{re.escape(name)}(?![\w-])")


if __name__ == "__main__":
    unittest.main()
