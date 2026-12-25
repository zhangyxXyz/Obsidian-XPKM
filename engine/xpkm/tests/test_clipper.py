"""Browser handoff, attribution privacy and static extraction. All URLs are mocked."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

import xpkm
from xpkm_core.parser import parse_markdown_page
from xpkm_core.safety import EXIT_BLOCKED_PATH, EXIT_LOCK_OR_DEP, EXIT_OK, EXIT_USAGE_OR_CONFIG


class TestBrowserClip(unittest.TestCase):
    url = "https://docs.example.org/articles/42"

    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.vault = Path(temp.name) / "vault"
        self.vault.mkdir()
        self.cli("init")
        self.source = Path(temp.name) / "private-staging.md"
        self.source.write_bytes("\ufeff# 核对笔记\r\n\r\n正文".encode())

    def cli(self, *args: str, code: int = EXIT_OK) -> dict:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            result = xpkm.main(["--vault", str(self.vault), *args, "--json"])
        self.assertEqual(result, code, out.getvalue())
        return json.loads(out.getvalue())

    def assert_no_clips(self) -> None:
        self.assertFalse(list((self.vault / "@raw").rglob("*.md")))

    @patch("xpkm_core.clipper._download_bounded_url")
    def test_local_attribution_uses_markdown_and_no_network(self, download) -> None:
        url = "https://user:PRIVATE@docs.example.org/articles/42?id=42&access_token=PRIVATE&x-api-key=PRIVATE&other=PRIVATE#PRIVATE"
        args = ("clip", str(self.source), "--source-url", url, "--slug", "article", "--note", "核对过正文")
        preview = self.cli(*args, "--dry-run")
        self.assert_no_clips()
        created = self.cli(*args)
        repeated = self.cli(*args)
        download.assert_not_called()
        self.assertFalse(created["deduplicated"])
        self.assertTrue(repeated["deduplicated"])
        self.assertEqual(preview["raw_path"], created["raw_path"])
        self.assertEqual(repeated["raw_path"], created["raw_path"])
        self.assertTrue(created["raw_path"].endswith("-article.md"))
        text = (self.vault / created["raw_path"]).read_text(encoding="utf-8")
        fm = parse_markdown_page(created["raw_path"], text).frontmatter
        self.assertEqual(fm["title"], "核对笔记")
        self.assertEqual(fm["source_type"], "url")
        self.assertEqual(fm["capture_method"], "local-markdown")
        self.assertEqual(fm["source"], created["source"])
        self.assertTrue(fm["source"].startswith(self.url + "?id=42&"))
        self.assertTrue(fm["untrusted"])
        self.assertEqual(fm["note"], "核对过正文")
        self.assertIn("# 核对笔记\n\n正文", text)
        for output in (text, str(preview), str(created), str(repeated)):
            self.assertNotIn("PRIVATE", output)
            self.assertNotIn(self.source.stem, output)
            self.assertNotIn(str(self.source.parent), output)

    @patch("xpkm_core.clipper._download_bounded_url")
    def test_rejects_invalid_attribution_before_download(self, download) -> None:
        for bad in ("", "ftp://docs.example.org", "file:///tmp/x", "https:///path", "https://a:PRIVATE",
                    "https://user@/path", "https://[PRIVATE", "https://a\\b", "https://a\nPRIVATE"):
            with self.subTest(bad=bad):
                result = self.cli("clip", str(self.source), "--source-url", bad, code=EXIT_USAGE_OR_CONFIG)
                self.assertNotIn("PRIVATE", str(result))
        for src in (self.url, str(self.source.with_suffix(".html")), str(self.source.parent / "private-missing.md")):
            result = self.cli("clip", src, "--source-url", self.url, code=EXIT_USAGE_OR_CONFIG)
            self.assertNotIn("private-", str(result))
        for raw in (b" \r\n", b"\xff", b"\x00\x00"):
            self.source.write_bytes(raw)
            self.cli("clip", str(self.source), "--source-url", self.url, code=EXIT_USAGE_OR_CONFIG)
        download.assert_not_called()
        self.assert_no_clips()

    def test_blocked_source_and_destination(self) -> None:
        hidden = self.vault / "life/private-staging.md"
        hidden.write_bytes(self.source.read_bytes())
        for blocked, src in (("life", hidden), ("@raw/clips", self.source)):
            (self.vault / "@local/config.yaml").write_text(
                f'vault:\n  blocked_paths: ["{blocked}"]\n', encoding="utf-8"
            )
            result = self.cli("clip", str(src), "--source-url", self.url, code=EXIT_BLOCKED_PATH)
            self.assertNotIn("private-staging", str(result))
        self.assert_no_clips()

    @patch("xpkm_core.clipper._download_bounded_url")
    def test_html_shell_and_login_prompts_never_become_successful_clips(self, download) -> None:
        for body in (
            "<title>Notion</title><div></div><script>init()</script>",
            "<title>Notion</title><p>JavaScript must be enabled in order for you to use this page.</p>",
            "<title>空白页</title>",
            "<p>知乎安全验证</p><p>请先登录</p>",
            "<p>Login required</p><input type='password'>",
        ):
            with self.subTest(body=body):
                download.return_value = (body.encode(), "text/html")
                result = self.cli("clip", self.url, code=EXIT_LOCK_OR_DEP)
                self.assertIn("--source-url", result["error"])
        self.assert_no_clips()
        download.return_value = ("<title>短文</title><p>这是可读的正文。</p>".encode(), "text/html")
        self.assertEqual(self.cli("clip", self.url)["title"], "短文")

    @patch("urllib.request.build_opener")
    def test_http_access_wall_suggests_authorized_handoff(self, build_opener) -> None:
        build_opener.return_value.open.side_effect = urllib.error.HTTPError(self.url, 403, "Forbidden", {}, None)
        result = self.cli("clip", self.url + "?token=PRIVATE", code=EXIT_LOCK_OR_DEP)
        self.assertIn("403", result["error"])
        self.assertIn("--source-url", result["error"])
        self.assertNotIn("PRIVATE", str(result))
        self.assert_no_clips()
