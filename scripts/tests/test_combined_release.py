"""Exercise draft downloads and uploads without GitHub credentials or network access."""

import hashlib
import json
import os
import sys
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import draft_releases as releases  # noqa: E402


def checksums(files):
    return "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in sorted(files.items())).encode()


class ReleaseNotesTests(unittest.TestCase):
    def test_component_and_bundle_entries_have_separate_anchors(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for filename in ("CHANGELOG.md", "CHANGELOG.zh-CN.md"):
                (root / filename).write_text("## v1.2.3\n\n## xpkm-suite v1.2.3\n", encoding="utf-8")
            for tag, fragment in (("v1.2.3", "#v123"), ("xpkm-suite/v1.2.3", "#xpkm-suite-v123"),
                                  ("xpkm-engine/v1.2.3", "")):
                with self.subTest(tag=tag):
                    self.assertEqual(
                        releases.changelog_links(root, "blob", tag),
                        f"[Changelog](blob/CHANGELOG.md{fragment}) · [更新日志](blob/CHANGELOG.zh-CN.md{fragment})",
                    )

    @patch.dict(os.environ, GITHUB_REPOSITORY="owner/project", GITHUB_SHA="abc123",
                GITHUB_RUN_ID="1", GITHUB_RUN_ATTEMPT="1", GITHUB_OUTPUT="")
    def test_draft_ends_with_changelog_at_build_commit(self):
        def fake_api(endpoint, method="GET", payload=None):
            if endpoint.startswith("git/matching-refs/"):
                return []
            return {"sha": "abc123", "id": 1}

        with patch.object(releases, "list_releases", return_value=[]), \
                patch.object(releases, "gh_api", side_effect=fake_api) as api:
            releases.prepare(["xpkm-suite"], include_bundle=False)
        body = api.call_args.args[2]["body"]
        blob = "https://github.com/owner/project/blob/abc123"
        self.assertIn(f"({blob}/setup/README.md)", body)
        self.assertIn("xpkm-suite-", body)
        self.assertRegex(body, rf"\[Changelog\]\({blob}/CHANGELOG\.md[^)]*\) · "
                               rf"\[更新日志\]\({blob}/CHANGELOG\.zh-CN\.md[^)]*\)$")


class CombinedReleaseTests(unittest.TestCase):
    def setUp(self):
        self.archives = {
            "xpkm": "xpkm-theme-1.0.1.zip",
            "xpkm-suite": "xpkm-suite-1.0.1.zip",
            "xpkm-engine": "xpkm-engine-1.0.1.zip",
            "xpkm-setup": "xpkm-setup-1.0.1.zip",
            "xpkm-demo": "Obsidian-XPKM-demo-v1.0.1.zip",
        }
        self.drafts = {}
        self.assets = {}
        for i, (name, archive) in enumerate(self.archives.items()):
            self.drafts[name] = dict(id=i, temp_tag="tmp-" + name, version="1.0.1",
                                     final_tag=releases.final_tag(name, "1.0.1"), title=name)
            files = {archive: name.encode()}
            if name in ("xpkm", "xpkm-suite"):
                files["manifest.json"] = name.encode()
            files[f"{name}-1.0.1.sha256"] = checksums(files)
            self.assets["tmp-" + name] = files
        self.drafts["bundle"] = dict(id=5, temp_tag="tmp-bundle", version="1.0.1",
                                     final_tag="v1.0.1", title="bundle")
        self.assets["tmp-bundle"] = {}
        mocks = ExitStack()
        self.addCleanup(mocks.close)
        mocks.enter_context(patch.dict(os.environ, GITHUB_SHA="abc", GITHUB_REPOSITORY="owner/repo", REPUBLISH_FROM="",
                                       DRAFT_TAGS=json.dumps(self.drafts)))
        mocks.enter_context(patch.object(releases, "list_releases", return_value=[]))
        catalog = dict.fromkeys(self.archives)
        mocks.enter_context(patch.object(releases, "load_catalog", return_value=catalog))
        mocks.enter_context(patch.object(releases.subprocess, "check_call", side_effect=self.transfer))
        self.api = mocks.enter_context(patch.object(releases, "gh_api", side_effect=self.github))
        self.uploaded = []
        self.published = []
        self.deleted = []

    def github(self, endpoint, method="GET", payload=None):
        if endpoint.startswith("git/matching-refs/tags/"):
            return [{"ref": endpoint.replace("git/matching-refs", "refs"),
                     "object": {"type": "commit", "sha": "abc"}}]
        if method == "PATCH":
            self.published.append(payload["tag_name"])
        elif method == "DELETE":
            self.deleted.append(endpoint)
        else:
            draft = next(item for item in self.drafts.values() if endpoint == f"releases/{item['id']}")
            return {"draft": True, "tag_name": draft["temp_tag"]}

    def transfer(self, command):
        action, tag = command[2:4]
        if action == "download":
            for name, data in self.assets[tag].items():
                (Path(command[5]) / name).write_bytes(data)
        else:
            self.assertEqual(action, "upload")
            self.uploaded.append(tag)
            for file in map(Path, command[4:command.index("--clobber")]):
                self.assets[tag][file.name] = file.read_bytes()

    def test_full_release_has_five_verified_archives_and_no_component_releases(self):
        releases.finalize(self.drafts)
        self.assertEqual(self.uploaded, ["tmp-bundle"])
        expected = {archive: name.encode() for name, archive in self.archives.items()}
        merged = self.assets["tmp-bundle"].copy()
        self.assertEqual(merged.pop("bundle-1.0.1.sha256").splitlines(), checksums(expected).splitlines())
        self.assertEqual(merged, expected)
        self.assertEqual(self.published, ["v1.0.1"])
        self.assertCountEqual(self.deleted, [f"releases/{i}" for i in range(5)] +
                              [f"git/refs/tags/tmp-{name}" for name in self.drafts])

    def test_bad_source_checksum_stops_before_upload_or_publication(self):
        self.assets["tmp-xpkm-suite"][self.archives["xpkm-suite"]] = b"corrupt"
        with self.assertRaisesRegex(RuntimeError, "Checksum mismatch"):
            releases.finalize(self.drafts)
        self.api.assert_not_called()
        self.assertFalse(self.uploaded)

    def test_missing_archive_after_upload_stops_publication(self):
        def incomplete_upload(command):
            self.transfer(command)
            if command[2] == "upload":
                del self.assets["tmp-bundle"][self.archives["xpkm-engine"]]

        with patch.object(releases.subprocess, "check_call", side_effect=incomplete_upload):
            with self.assertRaisesRegex(RuntimeError, "missing asset"):
                releases.finalize(self.drafts)
        self.assertFalse(self.published)
        self.assertFalse(self.deleted)

    def test_single_component_and_partial_bundle_keep_independent_releases(self):
        releases.finalize({"xpkm": self.drafts["xpkm"]})
        self.assertEqual(self.published, ["xpkm/v1.0.1"])
        releases.finalize({key: self.drafts[key] for key in ("xpkm-suite", "xpkm-demo")})
        self.assertEqual(self.published[1:], ["xpkm-suite/v1.0.1", "xpkm-demo/v1.0.1"])
        self.assertFalse(self.uploaded)

    def test_partial_bundle_is_rejected(self):
        with self.assertRaises(ValueError):
            releases.finalize({key: self.drafts[key] for key in ("xpkm-engine", "bundle")})
        self.assertFalse(self.published)

    def test_missing_or_misnamed_archive_blocks_all_components(self):
        files = {"wrong.zip": b"oops"}
        files["xpkm-setup-1.0.1.sha256"] = checksums(files)
        self.assets["tmp-xpkm-setup"] = files
        with self.assertRaisesRegex(RuntimeError, "exactly one archive"):
            releases.finalize({key: self.drafts[key] for key in ("xpkm", "xpkm-setup")})
        self.assertFalse(self.published)

    def test_existing_release_blocks_combination_before_any_publish(self):
        with patch.object(releases, "list_releases", return_value=[{"tag_name": "xpkm-demo/v1.0.1"}]):
            with self.assertRaisesRegex(ValueError, "already exists"):
                releases.finalize({key: self.drafts[key] for key in ("xpkm", "xpkm-demo")})
        self.assertFalse(self.published)
        self.assertFalse(self.deleted)

    @patch.dict(os.environ, GITHUB_REF="refs/heads/main", GITHUB_EVENT_NAME="workflow_dispatch")
    def test_rebuild_leases_all_previous_tag_objects(self):
        self.drafts.pop("bundle")
        previous, sha = "a" * 40, "b" * 40
        refs = [f"refs/tags/{item['final_tag']}" for item in self.drafts.values()]
        listing = "".join(f"{i:040x}\t{ref}\n{previous}\t{ref}^{{}}\n" for i, ref in enumerate(refs))
        with patch.object(releases.subprocess, "check_output", return_value=listing), \
                patch.object(releases.subprocess, "check_call") as git:
            with self.assertRaises(ValueError):
                releases.retag_rebuild(self.drafts, "d" * 40, sha)
            git.assert_not_called()
            releases.retag_rebuild(self.drafts, previous, sha)
            leases = [f"--force-with-lease={ref}:{i:040x}" for i, ref in enumerate(refs)]
            git.assert_called_with(["git", "push", "--atomic", *leases, "origin", *refs])

    def test_rebuild_does_not_move_tags_for_an_unverified_bundle(self):
        self.assets["tmp-xpkm"]["manifest.json"] = b"changed"
        with patch.dict(os.environ, REPUBLISH_FROM="a" * 40), patch.object(releases, "retag_rebuild") as retag:
            with self.assertRaises(RuntimeError):
                releases.finalize(self.drafts)
            retag.assert_not_called()
            self.assertFalse(self.deleted)

    @patch.dict(os.environ, GITHUB_REF="refs/heads/main", GITHUB_EVENT_NAME="workflow_dispatch")
    def test_bundle_only_rebuild_does_not_move_component_tags(self):
        previous = "a" * 40
        ref = "refs/tags/v1.0.1"
        listing = f"{previous}\t{ref}\n{previous}\trefs/tags/xpkm/v1.0.1\n"
        with patch.object(releases.subprocess, "check_output", return_value=listing), \
                patch.object(releases.subprocess, "check_call") as git:
            releases.retag_rebuild(self.drafts, previous, "b" * 40)
            git.assert_called_with(["git", "push", "--atomic", f"--force-with-lease={ref}:{previous}", "origin", ref])


class CommunityMetadataTests(unittest.TestCase):
    def test_installed_theme_can_resolve_repository_cover_and_readme(self):
        root = releases.repo_root()
        theme = json.loads((root / "themes/xpkm/manifest.json").read_text(encoding="utf-8"))
        plugin = json.loads((root / "plugins/xpkm-suite/manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(theme["repo"], "zhangyxXyz/Obsidian-XPKM")
        self.assertEqual(plugin["repo"], theme["repo"])
        self.assertEqual(set(theme["modes"]), {"dark", "light"})
        self.assertTrue((root / theme["screenshot"]).is_file())
        for folder in (root, root / "plugins/xpkm-suite"):
            for doc in ("README.md", "README.zh-CN.md"):
                self.assertTrue((folder / doc).is_file())
