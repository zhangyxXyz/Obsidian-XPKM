"""Offline release-selection, integrity and archive tests. Never contact GitHub."""

import hashlib
import io
import json
import os
import stat
import unittest
import warnings
import zipfile
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request

from setup.installers import github_assets as assets


def archive(entries):
    stream = io.BytesIO()
    with warnings.catch_warnings(), zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as bundle:
        warnings.filterwarnings("ignore", message="Duplicate name")
        for name, data in entries:
            bundle.writestr(name, data)
    return stream.getvalue()


def listing(tag, *packages, **options):
    prefix, _, version = tag.partition("/v")
    manifest = f"{prefix}-{version}" if version else f"bundle-{tag.removeprefix('v')}"
    names = [*packages, manifest + ".sha256"]
    return {"tag_name": tag, "assets": [{"name": name} for name in names], **options}


class ReleaseRequestTests(unittest.TestCase):
    url = assets._API + "?per_page=100&page=1"

    @patch.object(assets, "_gh_listing", return_value=b"[]")
    @patch.object(assets, "build_opener")
    def test_gh_fallback_only_for_api_rate_limits(self, opener, fallback):
        depleted = {"X-RateLimit-Remaining": "0"}
        for url, code, headers in [(self.url, 403, {}), (self.url, 500, depleted),
                                   (assets._DOWNLOAD + "v1.0.2/file", 429, {})]:
            opener.return_value.open.side_effect = HTTPError(url, code, "", headers, None)
            with self.assertRaises(OSError):
                assets._fetch(url, 100)
        fallback.assert_not_called()
        for code, headers in [(403, depleted), (429, {})]:
            opener.return_value.open.side_effect = HTTPError(self.url, code, "", headers, None)
            self.assertEqual(assets._fetch(self.url, 100), b"[]")
            fallback.assert_called_with(self.url)
        with self.assertRaises(ValueError):
            assets._fetch(self.url, 1)

    @patch.dict(os.environ, {"GH_DEBUG": "api", "GH_HOST": "example.org", "PATH": "."})
    @patch.object(assets.subprocess, "check_output", return_value=b"[]")
    def test_gh_uses_explicit_program_host_and_environment(self, command):
        with patch.object(Path, "is_file", return_value=False), self.assertRaisesRegex(OSError, "rate limit"):
            assets._gh_listing(self.url)
        command.assert_not_called()
        with patch.object(Path, "is_file", return_value=True):
            assets._gh_listing(self.url)
        args, options = command.call_args
        executable = Path(args[0][0])
        self.assertTrue(executable.is_absolute())
        self.assertEqual(options["cwd"], executable.parent)
        self.assertEqual(args[0][1:], ["api", "--hostname", "github.com", self.url.removeprefix("https://api.github.com/")])
        self.assertFalse(set(options["env"]).intersection({"GH_DEBUG", "GH_HOST", "PATH"}))


class GitHubAssetTests(unittest.TestCase):
    def setUp(self):
        fetch = patch.object(assets, "_fetch")
        self.fetch = fetch.start()
        self.addCleanup(fetch.stop)
        self.name = "xpkm-suite-1.0.2.zip"
        self.asset = assets.Asset("xpkm-suite", "1.0.2", self.name, "xpkm-suite/v1.0.2", "xpkm-suite-1.0.2.sha256")
        self.data = archive([("xpkm-suite/main.js", b"test")])
        self.digest = hashlib.sha256(self.data).hexdigest()
        self.manifest = f"{self.digest}  {self.name}\n".encode()

    def test_resolve_components_by_archive_version_across_pages(self):
        first = [
            listing("v3.0.0", "xpkm-theme-1.0.9.zip", "xpkm-suite-1.0.2.zip", "xpkm-engine-1.0.7.zip",
                    "xpkm-setup-2.1.0.zip", "Obsidian-XPKM-demo-v1.0.3.zip"),
            listing("xpkm/v8.0.0", "xpkm-theme-8.0.0.zip", draft=True),
            listing("xpkm/v7.0.0", "xpkm-theme-7.0.0.zip", prerelease=True),
            listing("v1.0.0", "xpkm-engine-1.0.6.zip"),
            listing("tmp-xpkm-1", "xpkm-theme-9.0.0.zip"),
            listing("xpkm-suite/v1.0.2", self.name, published_at="2026-12-24T10:00:00Z"),
        ]
        second = [
            listing("xpkm/v1.0.10", "xpkm-theme-1.0.10.zip"),
            listing("xpkm-engine/v1.0.1", "xpkm-engine-1.0.1.zip"),
            listing("xpkm-demo/v1.0.4", "Obsidian-XPKM-demo-v1.0.4.zip"),
        ]
        self.fetch.side_effect = [json.dumps(first + [{"draft": True}] * (100 - len(first))), json.dumps(second)]
        selected = assets.resolve(list(assets.COMPONENTS))
        self.assertEqual([a.version for a in selected.values()], ["1.0.10", "1.0.2", "1.0.7", "2.1.0", "1.0.4"])
        self.assertEqual(selected["xpkm-suite"], self.asset)
        self.assertEqual(selected["xpkm-engine"].tag, "v3.0.0")
        self.assertEqual(self.fetch.call_count, 2)
        self.assertTrue(self.fetch.call_args.args[0].endswith("&page=2"))

    def test_same_version_prefers_newer_publication_then_bundle(self):
        timestamp = "2026-12-24T10:00:00Z"
        single = listing(self.asset.tag, self.name, published_at=timestamp)
        for bundle_time in (timestamp, "2026-12-25T10:00:00Z"):
            bundle = listing("v3.0.0", self.name, published_at=bundle_time)
            for rows in ([bundle, single], [single, bundle]):
                self.fetch.return_value = json.dumps(rows)
                self.assertEqual(assets.resolve(["xpkm-suite"])["xpkm-suite"].tag, "v3.0.0")

    def test_no_silent_fallback_to_an_unsigned_or_missing_package(self):
        for choice in ([], ["unknown"]):
            with self.assertRaises(ValueError):
                assets.resolve(choice)
        self.fetch.assert_not_called()
        for rows in ([], [{"tag_name": "v1.0.2", "assets": [{"name": self.name}]}],
                     [listing("v1.0.2", self.name, "another.sha256")],
                     [listing("xpkm-suite/v2.0.0", self.name)], [listing("v1.0.2", self.name, self.name)]):
            self.fetch.return_value = json.dumps(rows)
            with self.assertRaises(ValueError):
                assets.resolve(["xpkm-suite"])

    def test_download_uses_fixed_origin_and_verifies_both_github_digests(self):
        row = listing(self.asset.tag, self.name)
        for item, data in zip(row["assets"], [self.data, self.manifest]):
            item["browser_download_url"] = "https://untrusted.example.org/file"
            item["digest"] = "sha256:" + hashlib.sha256(data).hexdigest()
        self.fetch.side_effect = [json.dumps([row]), self.manifest, self.data]
        asset = assets.resolve(["xpkm-suite"])["xpkm-suite"]
        self.assertEqual(assets.download(asset), {"main.js": b"test"})
        urls = [call.args[0] for call in self.fetch.call_args_list]
        self.assertTrue(urls[0].startswith(assets._API))
        self.assertEqual(urls[1:], [assets._DOWNLOAD + "xpkm-suite%2Fv1.0.2/" + f
                                    for f in (asset.checksum, asset.name)])
        for modified in (replace(asset, digest="sha256:000"), replace(asset, checksum_digest="sha256:000")):
            self.fetch.side_effect = [self.manifest, self.data]
            with self.assertRaises(ValueError):
                assets.download(modified)

    def test_digest_and_checksum_manifest_must_match_before_extraction(self):
        for manifest, data in ((self.manifest, b"different"), (self.manifest * 2, self.data),
                               (self.manifest.replace(b"suite", b"other"), self.data), (b"invalid", self.data)):
            self.fetch.side_effect = [manifest, data]
            with patch.object(assets, "_read_zip") as reader, self.assertRaises(ValueError):
                assets.download(self.asset)
            reader.assert_not_called()

    def test_only_release_cdn_redirects_allowed(self):
        handler = assets._ReleaseRedirect()
        req = Request(assets._DOWNLOAD + "v1.0.2/pkg.zip")
        for url in ("http://release-assets.githubusercontent.com/file", "https://untrusted.example.org/redirect",
                    "file:///local", "https://objects.githubusercontent.com@untrusted.example.org/"):
            with self.assertRaises(ValueError):
                handler.redirect_request(req, None, 302, "", {}, url)
        dest = "https://release-assets.githubusercontent.com/asset"
        self.assertEqual(handler.redirect_request(req, None, 302, "", {}, dest).full_url, dest)

    def test_rejects_unsafe_archive_names_collisions_and_symlinks(self):
        link = zipfile.ZipInfo("XPKM/linked")
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for paths in [
            [], ["XPKM"], ["bad/file"], ["XPKM/../outside"], ["/XPKM/theme.css"],
            ["XPKM/CON.txt"], ["XPKM/file."], ["XPKM/C:drive"], ["XPKM//a"], [link],
            ["XPKM/f", "XPKM/f"], ["XPKM/A", "XPKM/a"], ["XPKM/a/b", "XPKM/a"],
            ["XPKM/Ab/c", "XPKM/ab/d"], ["XPKM/a", "XPKM/a/b"],
        ]:
            with self.subTest(paths=paths), self.assertRaises(ValueError):
                assets._read_zip(archive([(name, b"test") for name in paths]), "XPKM")
        # ZipInfo replaces backslashes on Windows at creation time, so supply raw names.
        raw = archive([("XPKM/a_b", b"test")])
        for name in (b"XPKM/a\\b", b"XPKM/a\0b"):
            with self.assertRaises(ValueError):
                assets._read_zip(raw.replace(b"XPKM/a_b", name), "XPKM")
        with self.assertRaises(ValueError):
            assets._read_zip(archive([("XPKM/data", b"0" * (2 * 1024 * 1024))]), "XPKM")

    def test_reads_expected_roots_and_preserves_unicode_filenames(self):
        for component, (_, root) in assets._PACKAGES.items():
            with self.subTest(component=component):
                entries = [(root + "/", b""), (root + "/folder/", b""), (root + "/folder/示例.md", b"note")]
                self.assertEqual(assets._read_zip(archive(entries), root), {"folder/示例.md": b"note"})
