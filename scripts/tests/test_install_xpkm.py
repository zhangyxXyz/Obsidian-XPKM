"""Exercise installer entry points in disposable vaults and profiles, never the developer's home."""

import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest

from engine.xpkm.xpkm_core.parser import parse_markdown_page


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "setup/installers/install_xpkm.py"
EXAMPLES = ROOT / "setup/examples"
MEDIA_EXAMPLE = "@example/02-media-images-and-codeview.md"
EXAMPLE_COVER = "@example/@attachments/showcase/xpkm-book-cover.svg"


class InstallerTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="xpkm kit ")
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.vault = self.base / "测试 vault"
        self.home = self.base / "profile"
        self.codex = self.base / "custom codex"
        self.cursor = self.home / ".cursor"
        self.env = dict(os.environ, HOME=str(self.home), USERPROFILE=str(self.home),
                        CODEX_HOME=str(self.codex), XDG_CONFIG_HOME=str(self.home / ".config"),
                        PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1")
        for name in tuple(self.env):
            if name.startswith(("XPKM_", "DSH_")) or name in {
                "OPENAI_API_KEY", "CLAUDE_CONFIG_DIR", "CURSOR_CONFIG_DIR", "CURSOR_HOME", "GEMINI_CLI_HOME",
            }:
                self.env.pop(name, None)

    def prepare_client_roots(self):
        self.codex.mkdir()
        self.cursor.mkdir(parents=True)

    def invoke(self, *args, command=None, code=0, stdin=""):
        cmd = command or [sys.executable, "-B", SCRIPT]
        result = subprocess.run([*cmd, *args], env=self.env, cwd=self.base, text=True,
                                encoding="utf-8", errors="replace", capture_output=True, input=stdin)
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        self.assertNotIn("do-not-print-secret", result.stdout + result.stderr)
        return result.stdout

    def install(self, *args, **kwargs):
        return self.invoke("--vault", self.vault, "--skip-persist", *args, **kwargs)

    def test_preview_preflight_and_user_isolation(self):
        self.assertIn("INIT", self.install("--init", "--dry-run"))
        self.install(code=2)
        self.invoke("--init", "--skip-user", code=2)
        self.invoke("--vault", ROOT, "--init", "--skip-user", code=2)
        self.install("--init", "--clients", "invalid", code=2)
        self.install("--init", "--skip-user", "--with-agents", code=2)
        self.install("--github", "--components", "xpkm-setup", "--with-agents", code=2)
        self.install("--init", "--overwrite", "--overwrite-tools", code=2)
        self.install("--init", "--with-examples", "--without-examples", code=2)
        self.install("--init", "--install-obsidian", "--overwrite-tools", code=2)
        self.assertEqual(list(self.base.iterdir()), [])

    def test_default_shared_skill_and_independent_opt_ins(self):
        shared = self.home / ".agents/skills"
        bridge = shared / "openspec-knowledge-bridge/SKILL.md"
        self.invoke("--skip-persist")
        self.assertEqual({p.name for p in shared.iterdir()}, {"xpkm"})
        self.assertEqual((shared / "xpkm/SKILL.md").read_bytes(), (ROOT / "setup/skills/xpkm/SKILL.md").read_bytes())
        self.assertFalse(self.codex.exists())
        self.assertFalse((self.home / ".cursor").exists())

        self.invoke("--skip-persist", "--with-openspec")
        self.assertTrue(bridge.is_file())
        self.assertFalse(self.codex.exists())
        bridge.write_bytes(b"custom project bridge")
        self.assertIn("SKIP", self.invoke("--skip-persist", "--with-agents"))
        self.assertFalse(self.codex.exists())
        self.codex.mkdir()
        self.invoke("--skip-persist", "--with-agents")
        roles = self.codex / "agents"
        self.assertEqual({p.name for p in roles.glob("*.toml")}, {
            "xpkm-collector.toml", "xpkm-curator.toml", "xpkm-maintainer.toml",
        })
        self.assertFalse((self.codex / "skills").exists())
        self.assertTrue((self.codex / "AGENTS.md").is_file())
        role = roles / "xpkm-collector.toml"
        role.write_bytes(b"custom role")
        self.assertIn("[XPKM] 0 file change(s)", self.invoke("--skip-persist"))
        self.assertEqual(role.read_bytes(), b"custom role")
        self.assertEqual(bridge.read_bytes(), b"custom project bridge")

    def test_client_choice_does_not_enable_roles_or_erase_only_bridge(self):
        cursor = self.cursor / "skills"
        shared = self.home / ".agents/skills"
        bridge = "openspec-knowledge-bridge/SKILL.md"
        self.assertIn("SKIP", self.invoke("--skip-persist", "--clients", "codex,cursor"))
        self.assertFalse(self.codex.exists())
        self.assertFalse(self.cursor.exists())
        self.cursor.mkdir(parents=True)
        self.invoke("--skip-persist", "--clients", "cursor", "--with-openspec")
        self.assertTrue((cursor / "xpkm/SKILL.md").exists())
        self.assertFalse(shared.exists())
        self.assertFalse(self.codex.exists())
        self.invoke("--skip-persist", "--clients", "agents")
        self.assertTrue((cursor / "xpkm/SKILL.md").exists())
        self.invoke("--skip-persist")
        self.assertTrue((shared / "xpkm/SKILL.md").exists())
        self.assertFalse((shared / bridge).exists())
        self.assertTrue((cursor / bridge).exists())
        self.invoke("--skip-persist", "--with-openspec")
        self.assertTrue((shared / bridge).exists())
        self.assertFalse((cursor / bridge).exists())
        self.assertFalse(self.codex.exists())

    def test_missing_role_templates_only_block_explicit_role_install(self):
        self.install("--init", "--skip-user")
        setup = self.vault / "setup"
        (setup / "agents").rename(self.base / "unused templates")
        command = [sys.executable, "-B", setup / "installers" / SCRIPT.name]
        self.invoke("--skip-user", command=command)
        self.codex.mkdir()
        self.invoke("--skip-persist", "--with-agents", command=command, code=2)
        self.assertFalse(self.home.exists())
        self.assertEqual(list(self.codex.iterdir()), [])
        self.invoke("--skip-persist", command=command)
        self.assertTrue((self.home / ".agents/skills/xpkm/SKILL.md").is_file())
        self.assertFalse((self.codex / "agents").exists())
        self.assertTrue((self.codex / "AGENTS.md").is_file())

    def test_default_upgrade_previews_and_backs_up_identical_copies(self):
        self.prepare_client_roots()
        self.install("--init", "--clients", "agents,codex,cursor", "--with-openspec")
        shared = self.home / ".agents/skills"
        copies = (self.codex / "skills", self.home / ".cursor/skills")
        before = {p: p.read_bytes() for root in copies for p in root.rglob("*") if p.is_file()}
        self.assertTrue(all((root / "openspec-knowledge-bridge/SKILL.md").is_file() for root in copies))
        self.assertFalse((self.codex / "agents").exists())
        backups = self.vault / "@local/backups"
        state = backups / "install-state.json"
        baseline = state.read_bytes()
        self.install("--skip-user")
        preview = self.install("--dry-run")
        for root in copies:
            self.assertIn(str(root / "xpkm/SKILL.md"), preview)
            self.assertIn(str(root / "openspec-knowledge-bridge/SKILL.md"), preview)
        self.assertEqual({p: p.read_bytes() for p in before}, before)
        self.assertEqual(state.read_bytes(), baseline)
        self.assertFalse(list(backups.glob("install-*/manifest.json")))
        self.assertFalse((self.codex / "AGENTS.md").exists())

        self.install()
        self.assertTrue((self.codex / "AGENTS.md").is_file())
        manifest, = backups.glob("install-*/manifest.json")
        records = json.loads(manifest.read_text(encoding="utf-8"))
        self.assertNotIn(str(self.codex / "AGENTS.md"), {row["destination"] for row in records})
        saved = {Path(row["destination"]): (manifest.parent / row["original"]).read_bytes()
                 for row in records if row["original"] and row["installed_sha256"] is None}
        self.assertEqual(saved, before)
        ownership = json.loads(state.read_bytes())
        for p, data in before.items():
            root = next(d for d in copies if p.is_relative_to(d))
            self.assertFalse(p.exists())
            self.assertNotIn(str(p), ownership)
            self.assertEqual((shared / p.relative_to(root)).read_bytes(), data)
        self.assertIn("[XPKM] 0 file change(s)", self.install())

    def test_default_upgrade_retires_matching_registered_old_version(self):
        self.prepare_client_roots()
        self.install("--init", "--clients", "agents,codex,cursor")
        shared = self.home / ".agents/skills/xpkm"
        copies = (self.codex / "skills/xpkm", self.home / ".cursor/skills/xpkm")
        state = self.vault / "@local/backups/install-state.json"
        baseline = json.loads(state.read_bytes())
        old = (shared / "SKILL.md").read_bytes()
        for directory in (shared, *copies):
            entry = directory / "SKILL.md"
            self.assertEqual(entry.read_bytes(), old)
            self.assertEqual(baseline[str(entry)], hashlib.sha256(old).hexdigest())

        # Deliver an updated skill from the vault without touching the checkout.
        new = old + b"\nNew upstream instructions.\n"
        (self.vault / "setup/skills/xpkm/SKILL.md").write_bytes(new)
        launcher = [sys.executable, "-B", self.vault / "setup/installers" / SCRIPT.name]
        self.invoke("--skip-persist", command=launcher)
        self.assertEqual((shared / "SKILL.md").read_bytes(), new)
        updated = json.loads(state.read_bytes())
        self.assertEqual(updated[str(shared / "SKILL.md")], hashlib.sha256(new).hexdigest())
        for root in copies:
            self.assertFalse(root.exists())
            self.assertFalse(any(Path(p).is_relative_to(root) for p in updated))
        self.assertIn("[XPKM] 0 file change(s)", self.invoke("--skip-persist", command=launcher))

    def test_codex_home_equal_to_shared_home_keeps_sole_skill(self):
        self.env["CODEX_HOME"] = str(self.home / ".agents")
        (self.home / ".agents").mkdir(parents=True)
        self.invoke("--skip-persist")
        skill = self.home / ".agents/skills/xpkm"
        original = {p: p.read_bytes() for p in skill.rglob("*") if p.is_file()}
        self.assertIn(skill / "SKILL.md", original)
        self.assertIn("[XPKM] 0 file change(s)", self.invoke("--skip-persist"))
        self.assertEqual({p: p.read_bytes() for p in original}, original)

    def test_default_upgrade_keeps_entire_custom_skill_trees(self):
        self.prepare_client_roots()
        self.invoke("--skip-persist", "--clients", "agents,codex,cursor")
        codex = self.codex / "skills/xpkm"
        cursor = self.home / ".cursor/skills/xpkm"
        (codex / "workflows/query.md").write_bytes(b"custom workflow")
        (cursor / ".personal").write_bytes(b"my local data")
        before = {p: p.read_bytes() for root in (codex, cursor) for p in root.rglob("*") if p.is_file()}
        self.invoke("--skip-persist")
        self.assertEqual({p: p.read_bytes() for p in before}, before)

    def test_failed_refresh_restores_retired_copies_and_state(self):
        self.prepare_client_roots()
        self.install("--init", "--clients", "agents,codex,cursor")
        copies = (self.codex / "skills/xpkm", self.home / ".cursor/skills/xpkm")
        state = self.vault / "@local/backups/install-state.json"
        before = {p: p.read_bytes() for root in copies for p in root.rglob("*") if p.is_file()}
        before[state] = state.read_bytes()
        script = (
            "import sys; from unittest.mock import patch; "
            f"sys.path.insert(0, {str(SCRIPT.parent)!r}); import install_xpkm as setup; "
            "patch.object(setup, 'refresh_local', side_effect=ValueError('refresh failed')).start(); "
            "setup.main()"
        )
        self.install(command=[sys.executable, "-B", "-c", script], code=1)
        self.assertEqual({p: p.read_bytes() for p in before}, before)
        self.assertIn("RETIRE", self.install("--dry-run"))

    def test_default_upgrade_never_retires_a_linked_copy(self):
        self.codex.mkdir()
        self.invoke("--skip-persist", "--clients", "agents,codex")
        copy = self.codex / "skills/xpkm"
        item = copy / "workflows/query.md"
        outside = self.base / "unrelated"
        try:
            os.link(item, outside)
        except OSError:
            self.skipTest("Hard links unavailable on this filesystem")
        self.invoke("--skip-persist")
        self.assertTrue(item.samefile(outside))
        self.assertTrue((copy / "SKILL.md").is_file())

    def test_bootstrap_then_reinstall_in_both_layouts(self):
        self.install("--init", "--skip-user")
        self.assertFalse(self.home.exists())
        self.assertFalse(self.codex.exists())
        self.assertFalse((self.vault / "@example").exists())
        self.assertNotIn("@example/", (self.vault / "@INDEX.md").read_text(encoding="utf-8"))
        self.assertIn("setup/@INDEX.md", (self.vault / "@INDEX.md").read_text(encoding="utf-8"))
        setup_index = (self.vault / "setup/@INDEX.md").read_text(encoding="utf-8")
        for name in ("getting-started.md", "usage.md", "article-layout.md", "troubleshooting.md", "model-access.md",
                     "obsidian-cli.md", "workspace-tools.md", "nas-retrieval.md"):
            self.assertIn(f"({name})", setup_index)
            self.assertTrue((self.vault / "setup" / name).is_file())
        self.assertIn("](setup/usage.md)", (self.vault / "Home.md").read_text(encoding="utf-8"))
        self.invoke("--vault", self.vault, "home", "--check",
                    command=[sys.executable, "-B", self.vault / "setup/tools/xpkm/xpkm.py"])
        result = self.invoke("--vault", self.vault, "query", "知识库", "--mode", "tree", "--json",
                             command=[sys.executable, "-B", self.vault / "setup/tools/xpkm/xpkm.py"])
        self.assertTrue(json.loads(result)["hits"])
        self.assertTrue((self.vault / "@templates/diary.md").is_file())
        self.assertTrue((self.vault / "setup/tools/xpkm/mcp_server.py").is_file())
        self.assertFalse(list(self.vault.rglob("__pycache__")))
        self.assertTrue((self.vault / "@local/wiki.db").is_file())
        self.assertTrue((self.vault / "setup/knowledge-architecture.md").is_file())
        self.assertEqual((self.vault / "setup/syncthing.stignore").read_bytes(),
                         (ROOT / "setup/syncthing.stignore").read_bytes())
        self.assertFalse((self.vault / ".stignore").exists())
        self.assertFalse((self.vault / ".gitignore").exists())
        self.assertIn("[XPKM] 0 file change(s)", self.install("--skip-user"))
        self.prepare_client_roots()
        rules = self.codex / "AGENTS.md"
        rules.write_text("user rules", encoding="utf-8")
        skill = self.home / ".agents/skills/xpkm/SKILL.md"
        setup = self.vault / "setup"
        launcher = setup / "installers" / SCRIPT.name
        options = ("--skip-persist", "--clients", "agents,codex,cursor", "--with-openspec", "--with-agents")
        self.invoke(*options, command=[sys.executable, "-B", launcher])
        self.assertTrue((self.codex / "agents/xpkm-collector.toml").is_file())
        self.assertTrue((self.codex / "skills/xpkm/SKILL.md").is_file())
        self.assertTrue((self.home / ".cursor/skills/xpkm/SKILL.md").is_file())
        self.assertTrue((self.home / ".agents/skills/openspec-knowledge-bridge/SKILL.md").is_file())
        self.assertEqual(skill.read_bytes(), (ROOT / "setup/skills/xpkm/SKILL.md").read_bytes())
        self.assertEqual(rules.read_text(encoding="utf-8"), "user rules")
        self.assertFalse((self.home / ".config/xpkm/root").exists())
        # Old vaults have setup/install-xpkm.* alongside the tools and agents.
        for f in launcher.parent.iterdir():
            f.rename(setup / f.name)
        (self.vault / "@INDEX.md").rename(self.vault / "INDEX.md")
        self.env["XPKM_ROOT"] = str(self.base / "wrong vault")
        self.assertIn("[XPKM] 0 file change(s)", self.invoke(*options, command=[sys.executable, "-B", setup / SCRIPT.name]))
        self.install("--skip-user")  # register the moved installer paths
        self.assertIn("[XPKM] 0 file change(s)", self.install("--skip-user"))
        self.assertFalse(launcher.exists())

    def test_synced_replica_local_navigation_offline_db_and_ignore_priority(self):
        self.vault.mkdir()
        for folder in ("@config", "@local", "work", "life", ".stfolder", ".git"):
            (self.vault / folder).mkdir()
        shared = self.vault / "@config/config.yaml"
        shared.write_bytes(b"vault: {}\n")
        policy = self.vault / "@local/config.yaml"
        policy.write_bytes(b'vault:\n  blocked_paths: ["life"]\n')
        (self.vault / "work/a.md").write_bytes(b"# Installation test\n")
        (self.vault / "life/b.md").write_bytes(b"# do-not-print-secret\n")
        git, sync = self.vault / ".gitignore", self.vault / ".stignore"
        git.write_bytes(b"custom/\n!Home.md")
        prefix = b"\xef\xbb\xbf// existing\r\n#escape=\\\r\n"
        rules = "!**/*.md\r\n// 保留\r\n/original".encode()
        sync.write_bytes(prefix + rules)
        preview = self.install("--skip-user", "--dry-run")
        self.assertIn("navigation --apply", preview)
        self.assertIn("--no-embed", preview)
        self.assertEqual(sync.read_bytes(), prefix + rules)
        self.assertEqual(git.read_bytes(), b"custom/\n!Home.md")
        self.assertFalse((self.vault / "@INDEX.md").exists())
        self.assertFalse((self.vault / "@local/wiki.db").exists())
        self.install("--skip-user")
        merged = sync.read_bytes(), git.read_bytes()
        self.assertTrue(merged[0].startswith(prefix))
        self.assertTrue(merged[0].endswith(rules))
        self.assertIn(b"@INDEX.md\r\n/Home.md\r\n@local\r\n_local\r\n!**/", merged[0])
        self.assertTrue(merged[1].startswith(b"custom/\n!Home.md\n"))
        self.assertTrue(merged[1].endswith(b"@INDEX.md\n/Home.md\n/@local/\n/_local/\n/.stignore\n"))
        self.assertEqual(shared.read_bytes(), b"vault: {}\n")
        self.assertEqual(policy.read_bytes(), b'vault:\n  blocked_paths: ["life"]\n')
        self.assertIn(b"work/@INDEX.md", (self.vault / "@INDEX.md").read_bytes())
        self.assertNotIn(b"life/", (self.vault / "@INDEX.md").read_bytes())
        self.assertFalse((self.vault / "life/@INDEX.md").exists())
        self.assertIn(b"work/a.md", (self.vault / "Home.md").read_bytes())
        self.assertNotIn(b"do-not-print-secret", (self.vault / "Home.md").read_bytes())
        self.assertIn(b"a.md", (self.vault / "work/@INDEX.md").read_bytes())
        db = sqlite3.connect(self.vault / "@local/wiki.db")
        try:
            pages = {r[0] for r in db.execute("SELECT page_id FROM pages")}
            self.assertIn("work/a.md", pages)
            self.assertNotIn("life/b.md", pages)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM chunks WHERE embedding IS NOT NULL").fetchone()[0], 0)
        finally:
            db.close()
        for name in ("Home.md", "@INDEX.md", "work/@INDEX.md", "@local/wiki.db"):
            (self.vault / name).unlink()
        launcher = self.vault / "setup/installers/install_xpkm.py"
        self.invoke("--skip-user", command=[sys.executable, "-B", launcher])
        self.assertTrue(all((self.vault / name).is_file() for name in
                            ("Home.md", "@INDEX.md", "work/@INDEX.md", "@local/wiki.db")))
        self.assertEqual(merged, (sync.read_bytes(), git.read_bytes()))

    def test_opt_in_syncthing_and_refuse_linked_rules(self):
        self.install("--init", "--skip-user", "--syncthing")
        sync = self.vault / ".stignore"
        before = sync.read_bytes()
        self.assertIn(b"@INDEX.md\n/Home.md\n@local\n_local\n", before)
        self.assertFalse((self.vault / ".gitignore").exists())
        try:
            os.link(sync, self.base / "independent")
        except OSError:
            self.skipTest("Hard links unavailable on this filesystem")
        self.install("--skip-user", code=2)
        self.assertEqual(sync.read_bytes(), before)

    def test_first_install_can_choose_the_example_pack_after_model_setup(self):
        common = ("--skip-user", "--init", "--interactive")
        preview = self.install(*common, "--dry-run", stdin="1\n\n")
        self.assertIn("@example", preview)
        self.assertNotIn(Path(MEDIA_EXAMPLE).name, preview)
        self.assertFalse(self.vault.exists())
        self.install(*common, stdin="1\ny\n")
        self.assertEqual(json.loads((self.vault / "@local/models.json").read_bytes()), {"mode": "offline"})
        self.assertEqual((self.vault / "@INDEX.md").read_text(encoding="utf-8").count("(@example/@INDEX.md)"), 1)
        inventory = json.loads((self.vault / "setup/examples.json").read_bytes())
        self.assertEqual(inventory["version"], 1)
        expected = {f.relative_to(EXAMPLES).as_posix(): hashlib.sha256(f.read_bytes()).hexdigest()
                    for f in EXAMPLES.rglob("*") if f.is_file() and not f.name.startswith(".")}
        self.assertIn(MEDIA_EXAMPLE, expected)
        self.assertNotIn("@example/@INDEX.md", inventory["files"])
        self.assertIn("@example/00-guide.md", expected)
        self.assertIn(b"xpkm-local: true", (self.vault / "@example/@INDEX.md").read_bytes())
        self.assertIn("@example/07-drawio.md", expected)
        self.assertIn(EXAMPLE_COVER, expected)
        self.assertEqual(inventory["files"], expected)
        for name, digest in expected.items():
            file = self.vault / name
            self.assertTrue(name.startswith("@example/"), name)
            self.assertEqual(hashlib.sha256(file.read_bytes()).hexdigest(), digest, name)
            if file.suffix != ".md":
                self.assertTrue(name.startswith("@example/@attachments/"), name)
                self.assertFalse((self.vault / name.removeprefix("@example/")).exists())
            if file.suffix == ".md":
                # A new vault lacks the demo's work diary, showcase pages and study folders.
                page = parse_markdown_page(name, file.read_text(encoding="utf-8"))
                for link in page.links:
                    self.assertFalse(link.escapes_root)
                    self.assertTrue((self.vault / link.dst).is_file(), f"{name}:{link.line_no} → {link.dst}")
                    if link.is_image:
                        self.assertIn(link.dst, expected)
                for field in ("banner", "cover_local"):
                    if asset := page.frontmatter.get(field):
                        self.assertIn(asset, expected)
                        self.assertTrue((self.vault / asset).is_file(), asset)
        self.assertIn("[XPKM] 0 file change(s)", self.install("--skip-user", "--non-interactive"))

    def test_upgrade_legacy_examples_never_touches_shared_attachments(self):
        for moved in (False, True):
            with self.subTest(moved=moved):
                self.vault = self.base / ("moved" if moved else "registered")
                self.install("--init", "--skip-user", "--without-examples")
                old_asset = EXAMPLE_COVER.removeprefix("@example/")
                cover = self.vault / old_asset
                cover.parent.mkdir(parents=True, exist_ok=True)
                cover.write_bytes(b"shared cover")
                article = self.vault / "study/reading.md"
                article.parent.mkdir(exist_ok=True)
                original = f"![cover](../{old_asset})\n".encode()
                article.write_bytes(original)
                index = self.vault / "@example/@INDEX.md"
                index.parent.mkdir()
                index.write_bytes(original)
                inventory = self.vault / "setup/examples.json"
                old = {"version": 1, "files": {rel: hashlib.sha256((self.vault / rel).read_bytes()).hexdigest()
                                               for rel in ("@example/@INDEX.md", old_asset)}}
                inventory.write_bytes(json.dumps(old).encode())
                state = self.vault / "@local/backups/install-state.json"
                if moved:
                    state.unlink()
                else:
                    hashes = json.loads(state.read_bytes())
                    for file in (cover, inventory, index):
                        hashes[str(file)] = hashlib.sha256(file.read_bytes()).hexdigest()
                    state.write_bytes(json.dumps(hashes).encode())
                # A legacy inventory is an opt-in marker, never a list of paths to access.
                policy = self.vault / "@local/config.yaml"
                policy.write_bytes(b'vault:\n  blocked_paths: ["@attachments"]\n')
                self.install("--skip-user", "--without-examples", "--dry-run")
                self.assertEqual(json.loads(inventory.read_bytes()), old)
                if moved:
                    self.assertFalse(state.exists())
                launcher = [sys.executable, "-B", self.vault / "setup/installers" / SCRIPT.name]
                output = self.install("--skip-user", "--dry-run", command=launcher)
                self.assertIn("Legacy example layout", output)
                self.install("--skip-user", "--with-examples", "--dry-run", command=launcher, code=2)
                self.install("--skip-user")
                self.assertNotIn(old_asset, json.loads(inventory.read_bytes())["files"])
                hashes = json.loads(state.read_bytes())
                self.assertNotIn(str(cover), hashes)
                self.assertIn(str(self.vault / EXAMPLE_COVER), hashes)
                self.assertEqual((self.vault / EXAMPLE_COVER).read_bytes(), (EXAMPLES / EXAMPLE_COVER).read_bytes())
                self.assertEqual(cover.read_bytes(), b"shared cover")
                self.assertEqual(article.read_bytes(), original)
                self.assertIn("[XPKM] 0 file change(s)", self.install("--skip-user"))

    def test_existing_vault_example_updates_back_up_official_notes_and_leave_custom_files_alone(self):
        self.install("--init", "--skip-user", "--without-examples")
        root = self.vault / "@INDEX.md"
        original = root.read_bytes()
        self.assertNotIn(b"@example/", original)
        note = self.vault / MEDIA_EXAMPLE
        private = self.vault / "@example/custom/my-example.md"
        attachment = self.vault / EXAMPLE_COVER
        for file, data in ((note, b"old example"), (private, b"personal"), (attachment, b"my cover")):
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
        self.install("--skip-user", "--with-examples", "--dry-run")
        self.assertEqual(root.read_bytes(), original)
        self.assertEqual(note.read_bytes(), b"old example")
        self.install("--skip-user", "--with-examples")
        public = (EXAMPLES / MEDIA_EXAMPLE).read_bytes()
        self.assertEqual(note.read_bytes(), public)
        self.assertEqual(root.read_bytes().count(b"(@example/@INDEX.md)"), 1)
        custom_index = b"# My vault\r\n\r\n- [Local label](@example/@INDEX.md) -- my description\r\n"
        root.write_bytes(custom_index)
        note.write_bytes(b"local edits")
        self.install("--skip-user", "--without-examples")
        self.assertEqual(note.read_bytes(), b"local edits")
        self.install("--skip-user", "--non-interactive")
        self.assertEqual(note.read_bytes(), public)
        self.install("--skip-user", "--with-examples", "--overwrite")
        self.assertNotIn(b"my description", root.read_bytes())
        self.assertIn(b"xpkm-local: true", root.read_bytes())
        backups = (self.vault / "@local/backups/navigation").glob("*.bak")
        self.assertIn(custom_index, [file.read_bytes() for file in backups])
        self.assertEqual(root.read_bytes().count(b"(@example/@INDEX.md)"), 1)
        self.assertIn(b"(setup/@INDEX.md)", root.read_bytes())
        self.assertEqual(private.read_bytes(), b"personal")
        self.assertEqual(attachment.read_bytes(), b"my cover")
        prior = [(m.parent / r["original"]).read_bytes()
                 for m in (self.vault / "@local/backups").glob("install-*/manifest.json")
                 for r in json.loads(m.read_bytes()) if Path(r["destination"]) == note and r["original"]]
        self.assertCountEqual(prior, [b"old example", b"local edits"])

    def test_demo_and_installed_launchers_redistribute_only_unmodified_manifest_entries(self):
        demo = [sys.executable, "-B", ROOT / "demo/setup/installers" / SCRIPT.name]
        self.install("--init", "--skip-user", "--with-examples", command=demo)
        # Reuse the pack from the flat setup layout of migrated vaults.
        setup = self.vault / "setup"
        for file in (setup / "installers").iterdir():
            file.rename(setup / file.name)
        launcher = [sys.executable, "-B", setup / SCRIPT.name]
        second = self.base / "second"
        args = ("--vault", second, "--skip-user", "--init", "--with-examples", "--overwrite")
        private = ["@example/custom/my-example.md", "@example/private.md", "@example/@attachments/showcase/private.svg",
                   "@attachments/showcase/private.svg"]
        for rel in private:
            path = self.vault / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"do-not-print-secret")
        self.invoke(*args, command=launcher)
        self.assertEqual((second / EXAMPLE_COVER).read_bytes(), (EXAMPLES / EXAMPLE_COVER).read_bytes())
        for rel in private:
            self.assertFalse((second / rel).exists(), rel)
        note = self.vault / MEDIA_EXAMPLE
        original = note.read_bytes()
        self.assertEqual((second / MEDIA_EXAMPLE).read_bytes(), original)
        policy = self.vault / "@local/config.yaml"
        before = policy.read_bytes()
        policy.write_text('vault:\n  blocked_paths: ["@example"]\n', encoding="utf-8")
        self.invoke(*args, command=launcher, code=3)
        policy.write_bytes(before)
        # Even an explicitly requested replacement must never send an edited note to another vault.
        note.write_bytes(b"do-not-print-secret")
        self.invoke(*args, command=launcher, code=2)
        self.assertEqual((second / MEDIA_EXAMPLE).read_bytes(), original)
        note.write_bytes(original)
        manifest = self.vault / "setup/examples.json"
        content = json.loads(manifest.read_bytes())
        content["files"][private[0]] = hashlib.sha256((self.vault / private[0]).read_bytes()).hexdigest()
        manifest.write_text(json.dumps(content), encoding="utf-8")
        self.invoke(*args, command=launcher, code=2)
        self.assertFalse((second / private[0]).exists())
        # Legacy manifests are accepted only on the destination side of an upgrade.
        (self.vault / "@local/backups/install-state.json").unlink()
        content["files"][private[-1]] = content["files"].pop(private[0])
        manifest.write_text(json.dumps(content), encoding="utf-8")
        self.invoke(*args, command=launcher, code=2)
        self.assertFalse((second / private[-1]).exists())
        # Even when the hashes match, a pack may not link to another vault's root assets.
        del content["files"][private[-1]]
        note.write_bytes(original + b"\n![cover](../@attachments/showcase/private.svg)\n")
        content["files"][MEDIA_EXAMPLE] = hashlib.sha256(note.read_bytes()).hexdigest()
        manifest.write_text(json.dumps(content), encoding="utf-8")
        self.invoke(*args, command=launcher, code=2)
        self.assertEqual((second / MEDIA_EXAMPLE).read_bytes(), original)

    def test_replica_redistributes_examples_without_device_local_index(self):
        self.install("--init", "--skip-user", "--with-examples")
        index = self.vault / "@example/@INDEX.md"
        index.unlink()
        launcher = [sys.executable, "-B", self.vault / "setup/installers" / SCRIPT.name]
        for destination in ("missing-page", "local-page"):
            target = self.base / destination
            self.invoke("--vault", target, "--init", "--skip-user", "--with-examples", command=launcher)
            generated = (target / "@example/@INDEX.md").read_bytes()
            self.assertIn(b"xpkm-local: true", generated)
            self.assertIn(b"02-media-images-and-codeview.md", generated)
            self.assertNotIn(b"do-not-print-secret", generated)
            self.assertEqual((target / "setup/examples.json").read_bytes(),
                             (self.vault / "setup/examples.json").read_bytes())
            index.write_bytes(generated + b"\ndo-not-print-secret\n")

    def test_blocked_example_target_stops_before_other_files_or_navigation_change(self):
        self.install("--init", "--skip-user", "--without-examples")
        policy = self.vault / "@local/config.yaml"
        index = self.vault / "@INDEX.md"
        before = index.read_bytes()
        for blocked in ("@example", "@example/@attachments/showcase"):
            with self.subTest(blocked=blocked):
                policy.write_text(f'vault:\n  blocked_paths: ["{blocked}"]\n', encoding="utf-8")
                self.install("--skip-user", "--with-examples", "--overwrite", code=3)
                self.assertFalse((self.vault / "@example").exists())
                self.assertFalse((self.vault / "@example/@attachments/drawio").exists())
                self.assertFalse((self.vault / "setup/examples.json").exists())
                self.assertEqual(index.read_bytes(), before)

    def test_preserve_local_content_and_backup_opt_in_overwrite(self):
        self.install("--init")
        template = self.vault / "@templates/diary.md"
        template.write_text("private template", encoding="utf-8")
        other = self.home / ".agents/skills/unrelated/SKILL.md"
        other.parent.mkdir(parents=True)
        other.write_text("custom", encoding="utf-8")
        user = self.home / ".agents/skills/xpkm/SKILL.md"
        user.write_text("my local instructions", encoding="utf-8")
        self.install(code=2)
        self.assertEqual(user.read_text(encoding="utf-8"), "my local instructions")
        self.assertIn("KEEP", self.install("--skip-user"))
        self.assertEqual(template.read_text(encoding="utf-8"), "private template")
        self.install("--overwrite")
        self.assertEqual(user.read_bytes(), (ROOT / "setup/skills/xpkm/SKILL.md").read_bytes())
        self.assertEqual(other.read_text(encoding="utf-8"), "custom")
        manifest, = (self.vault / "@local/backups").glob("install-*/manifest.json")
        records = json.loads(manifest.read_text(encoding="utf-8"))
        originals = {row["destination"]: (manifest.parent / row["original"]).read_bytes()
                     for row in records if row["original"]}
        self.assertEqual(originals[str(user)], b"my local instructions")
        self.assertEqual(originals[str(template)], b"private template")
        self.assertIn("[XPKM] 0 file change(s)", self.install())

    def test_adopt_legacy_tools_without_taking_over_personal_content(self):
        self.invoke("init", "--vault", self.vault, command=[sys.executable, "-B", ROOT / "engine/xpkm/xpkm.py"])
        setup = self.vault / "setup"
        old_tools = {
            setup / "install-xpkm.sh": SCRIPT.with_name("install-xpkm.sh"),
            setup / "tools/xpkm/xpkm.py": ROOT / "engine/xpkm/xpkm.py",
            setup / "skills/xpkm/SKILL.md": ROOT / "setup/skills/xpkm/SKILL.md",
            setup / "agents/xpkm-collector.toml": ROOT / "setup/agents/xpkm-collector.toml",
            self.home / ".agents/skills/xpkm/SKILL.md": ROOT / "setup/skills/xpkm/SKILL.md",
            self.codex / "agents/xpkm-collector.toml": ROOT / "setup/agents/xpkm-collector.toml",
        }
        personal = [
            setup / "getting-started.md", setup / "@INDEX.md", self.vault / "@templates/diary.md",
            self.vault / ".obsidian/app.json", self.home / ".config/xpkm/root", self.codex / "AGENTS.md",
            self.home / ".agents/skills/openspec-knowledge-bridge/SKILL.md",
        ]
        for path in [*old_tools, *personal]:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"private or legacy content")
        policy = (self.vault / "@local/config.yaml").read_bytes()
        self.install(code=2)
        preview = self.install("--overwrite-tools", "--with-agents", "--dry-run")
        self.assertIn("KEEP", preview)
        self.assertNotIn("DEFAULT ~/.config/xpkm/root", preview)
        self.assertFalse((setup / SCRIPT.name).exists())
        self.assertFalse((self.vault / "@local/backups/install-state.json").exists())
        self.install("--overwrite-tools", "--with-agents")
        self.assertTrue((setup / SCRIPT.name).exists())
        self.assertTrue((setup / "usage.md").exists())
        self.assertTrue((self.vault / "@templates/note-structured/sop.md").exists())
        self.assertEqual((self.vault / "@local/config.yaml").read_bytes(), policy)
        for path, source in old_tools.items():
            self.assertEqual(path.read_bytes(), source.read_bytes(), path)
        manifest, = (self.vault / "@local/backups").glob("install-*/manifest.json")
        records = json.loads(manifest.read_text(encoding="utf-8"))
        originals = {Path(row["destination"]): (manifest.parent / row["original"]).read_bytes()
                     for row in records if row["original"]}
        self.assertEqual(originals, {path: b"private or legacy content" for path in old_tools})
        self.assertIn("[XPKM] 0 file change(s)", self.install("--overwrite-tools"))
        self.assertIn("[XPKM] 0 file change(s)", self.install("--skip-rules"))
        for path in personal:
            if path == setup / "@INDEX.md":
                self.assertNotIn(b"private or legacy content", path.read_bytes())
                self.assertIn(b"xpkm-local: true", path.read_bytes())
                self.assertIn(b"(knowledge-architecture.md)", path.read_bytes())
                backups = (self.vault / "@local/backups/navigation").glob("*.bak")
                self.assertIn(b"private or legacy content", [entry.read_bytes() for entry in backups])
            else:
                self.assertEqual(path.read_bytes(), b"private or legacy content", path)

    def test_tools_upgrade_refuses_a_linked_target(self):
        self.invoke("init", "--vault", self.vault, command=[sys.executable, "-B", ROOT / "engine/xpkm/xpkm.py"])
        unrelated = self.base / "unrelated"
        unrelated.write_bytes(b"do not import into backups")
        try:
            os.link(unrelated, self.vault / "setup/install-xpkm.ps1")
        except OSError:
            self.skipTest("Hard links unavailable on this filesystem")
        self.install("--skip-user", "--overwrite-tools", code=2)
        self.assertFalse((self.vault / "setup/tools").exists())
        self.assertFalse(list((self.vault / "@local/backups").iterdir()))
        self.assertEqual(unrelated.read_bytes(), b"do not import into backups")

    def test_external_upgrade_from_vault_preserves_config_and_blocks_unsafe_writes(self):
        self.install("--init", "--skip-user")
        second = self.base / "second"
        personal = self.vault / "@templates/private.md"
        personal.write_text("device only", encoding="utf-8")
        command = [sys.executable, "-B", self.vault / "setup/installers" / SCRIPT.name]
        self.invoke("--vault", second, "--init", "--skip-user", "--with-examples", command=command, code=2)
        self.assertFalse(second.exists())
        self.invoke("--vault", second, "--init", "--skip-user", command=command)
        self.assertFalse((second / "@templates/private.md").exists())
        templates = ROOT / "setup/templates"
        for f in templates.rglob("*"):
            if f.suffix in (".md", ".js"):
                self.assertEqual(f.read_bytes(), (second / "@templates" / f.relative_to(templates)).read_bytes())
        original = self.vault / "setup/tools/xpkm/xpkm_core/__init__.py"
        updated = second / original.relative_to(self.vault)
        old = updated.read_bytes()
        original.write_bytes(old + b"\n# upstream update\n")
        upstream = self.vault / "setup/usage.md"
        guide = second / "setup/usage.md"
        before = guide.read_bytes()
        upstream.write_bytes(before + b"\nUpstream guide update\n")
        local = second / "@local/config.yaml"
        local.write_text('vault:\n  blocked_paths: ["setup/tools"]\n', encoding="utf-8")
        self.invoke("--vault", second, "--skip-user", "--overwrite", command=command, code=3)
        self.assertEqual(updated.read_bytes(), old)
        policy = 'vault:\n  blocked_paths: ["life"]\n'
        local.write_text(policy, encoding="utf-8")
        self.invoke("--vault", second, "--skip-user", "--overwrite-tools", command=command)
        self.assertEqual(guide.read_bytes(), before)
        self.assertEqual(updated.read_bytes(), original.read_bytes())
        original.write_bytes(old + b"\n# second upstream update\n")
        self.invoke("--vault", second, "--skip-user", command=command)
        self.assertEqual(guide.read_bytes(), upstream.read_bytes())
        self.assertEqual(updated.read_bytes(), original.read_bytes())
        self.assertIn("[XPKM] 0 file change(s)", self.invoke("--vault", second, "--skip-user", command=command))
        self.assertEqual(local.read_text(encoding="utf-8"), policy)

    def test_platform_entry_point_accepts_spaces_and_skip_user(self):
        if os.name == "nt":
            shell = shutil.which("powershell") or shutil.which("pwsh")
            if not shell:
                self.skipTest("PowerShell missing")
            cmd = [shell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", SCRIPT.with_name("install-xpkm.ps1")]
            self.invoke("-VaultRoot", self.vault.name, "-InitVault", "-SkipUser", "-OverwriteTools", "-WithExamples",
                        "-NonInteractive", "-ModelMode", "local", "-ModelUrl", "http://localhost:8080",
                        "-EmbeddingModel", "my-embed", "-EmbeddingDim", "384", "-JudgeModel", "none", command=cmd)
        else:
            cmd = ["bash", SCRIPT.with_name("install-xpkm.sh")]
            self.invoke("--vault", self.vault.name, "--init", "--skip-user", "--overwrite-tools", "--with-examples",
                        "--non-interactive", "--model-mode", "local", "--model-url", "http://localhost:8080",
                        "--embedding-model", "my-embed", "--embedding-dim", "384", "--judge-model", "none", command=cmd)
        self.assertEqual(json.loads((self.vault / "@local/models.json").read_bytes()),
                         {"mode": "local", "base_url": "http://localhost:8080", "embedding_model": "my-embed",
                          "embedding_dim": 384, "judge_model": None})
        self.assertTrue((self.vault / "setup/tools/xpkm/xpkm.py").exists())
        self.assertTrue((self.vault / MEDIA_EXAMPLE).is_file())
        self.assertFalse((self.home / ".agents").exists())
        self.assertFalse((self.home / ".config/xpkm").exists())
        self.assertFalse(self.codex.exists())

        self.codex.mkdir()
        if os.name == "nt":
            self.invoke("-VaultRoot", self.vault.name, "-SkipPersist", "-WithAgents", "-SkipRules", command=cmd)
        else:
            self.invoke("--vault", self.vault.name, "--skip-persist", "--with-agents", "--skip-rules", command=cmd)
        self.assertTrue((self.codex / "agents/xpkm-collector.toml").is_file())
        self.assertFalse((self.codex / "AGENTS.md").exists())
        self.assertTrue((self.home / ".agents/skills/xpkm/SKILL.md").is_file())
        self.assertFalse((self.home / ".agents/skills/openspec-knowledge-bridge").exists())

    def test_offline_selection_preserves_yaml_and_recovers_from_broken_profile(self):
        self.install("--skip-user", "--init", "--non-interactive")
        profile = self.vault / "@local/models.json"
        local = self.vault / "@local/config.yaml"
        shared = self.vault / "@config/config.yaml"
        self.assertFalse(profile.exists())
        local.write_bytes(b'\xef\xbb\xbf# custom\r\nvault:\r\n  blocked_paths: ["life"]\r\n'
                          b'embedding:\r\n  api_key: "do-not-print-secret" # private\r\n')
        before = local.read_bytes(), shared.read_bytes()
        self.install("--skip-user", "--model-mode", "offline", "--dry-run")
        self.assertFalse(profile.exists())
        self.install("--skip-user", "--model-mode", "offline")
        self.assertEqual(json.loads(profile.read_bytes()), {"mode": "offline"})
        self.assertIn("[XPKM] 0 file change(s)", self.install("--skip-user", "--model-mode", "offline"))
        self.install("--skip-user", "--overwrite-tools")
        self.install("--skip-user", "--model-mode", "keep")
        self.assertEqual(json.loads(profile.read_bytes()), {"mode": "offline"})
        self.install("--skip-user", "--model-mode", "local")
        self.assertEqual(json.loads(profile.read_bytes()), {
            "mode": "local", "base_url": "http://127.0.0.1:19292", "embedding_model": "qwen3-embedding-4b",
            "embedding_dim": 2560, "judge_model": "d3-nano",
        })
        profile.write_bytes(b"{broken")
        self.install("--skip-user", "--model-mode", "keep", code=2)
        self.install("--skip-user", "--model-mode", "config")
        self.assertEqual(json.loads(profile.read_bytes()), {"mode": "config"})
        self.assertEqual(before, (local.read_bytes(), shared.read_bytes()))

    def test_remote_selection_requires_a_trusted_origin_and_avoids_reusing_old_credentials(self):
        common = ["--model-mode", "remote", "--embedding-model", "test-model", "--embedding-dim", "512"]
        profile = self.vault / "@local/models.json"
        trusted = "https://inference.example.org/v1"
        for details in (
            ["--interactive", "--non-interactive"], ["--model-mode", "remote", "--model-url", trusted],
            ["--model-mode", "local", "--model-url", trusted], ["--model-mode", "offline", "--judge-model", "test"],
            ["--api-key", "do-not-print-secret"], [*common, "--model-url", "http://inference.example.org"],
            [*common, "--model-url", "https://user:do-not-print-secret@inference.example.org/v1"],
            [*common, "--model-url", trusted + "?key=do-not-print-secret"],
            [*common, "--model-url", trusted, "--embedding-dim", "0"],
        ):
            self.install("--skip-user", "--init", "--dry-run", *details, code=2)
        self.assertFalse(self.vault.exists())
        self.env["OPENAI_API_KEY"] = "do-not-print-secret"
        self.install("--skip-user", "--init", *common, "--model-url", trusted, "--dry-run")
        self.assertFalse(self.vault.exists())
        self.install("--skip-user", "--init", *common, "--model-url", trusted)
        before = profile.read_bytes()
        self.assertEqual(json.loads(before), {"mode": "remote", "base_url": trusted, "embedding_model": "test-model",
                                              "embedding_dim": 512, "judge_model": None})
        self.env["XPKM_REMOTE_EMBEDDING_API_KEY"] = "do-not-print-secret"
        self.install("--skip-user", *common, "--model-url", "https://another.example.org/v1", code=2)
        self.assertEqual(profile.read_bytes(), before)
        self.install("--skip-user", *common, "--model-url", trusted, "--judge-model", "my-reranker")
        self.assertEqual(json.loads(profile.read_bytes())["judge_model"], "my-reranker")
        self.assertNotIn(b"do-not-print-secret", profile.read_bytes())

    def test_interactive_model_setup_requires_explicit_remote_consent(self):
        profile = self.vault / "@local/models.json"
        answers = "remote\nhttps://inference.example.org/v1\ntest-model\n512\n\n"
        self.install("--skip-user", "--init", "--interactive", stdin=answers + "n\n", code=2)
        self.assertFalse(self.vault.exists())
        self.install("--skip-user", "--init", "--interactive", "--dry-run", stdin=answers + "y\n")
        self.assertFalse(self.vault.exists())
        self.install("--skip-user", "--init", "--interactive", stdin=answers + "yes\n")
        self.assertEqual(json.loads(profile.read_bytes())["mode"], "remote")
        self.install("--skip-user", "--interactive", stdin="1\n")
        self.assertEqual(json.loads(profile.read_bytes()), {"mode": "offline"})
        self.install("--skip-user", "--interactive", stdin="\n")
        self.assertEqual(json.loads(profile.read_bytes()), {"mode": "offline"})

    def test_offline_frontend_preserves_local_plugin_and_workspace_data(self):
        obs = self.vault / ".obsidian"
        mirror = self.vault / "setup/obsidian/themes/XPKM"
        mirror.mkdir(parents=True)
        plugin = obs / "plugins/xpkm-suite"
        plugin.mkdir(parents=True)
        (obs / "app.json").write_text('{"myOption": true}', encoding="utf-8")
        (plugin / "data.json").write_bytes(b'{"myPluginOption": 42}')
        (obs / "workspace.json").write_bytes(b'{"myWorkspace": "untouched"}')
        self.install("--skip-user", "--install-obsidian", "--init", "--dry-run")
        self.assertFalse((plugin / "main.js").exists())
        self.assertFalse((self.vault / "@local").exists())
        self.install("--skip-user", "--install-obsidian", "--init")
        self.assertTrue((plugin / "main.js").is_file())
        self.assertTrue((obs / "themes/XPKM/theme.css").is_file())
        for name in ("manifest.json", "theme.css"):
            self.assertEqual((mirror / name).read_bytes(), (ROOT / "themes/xpkm" / name).read_bytes())
        self.assertTrue(json.loads((obs / "app.json").read_text(encoding="utf-8"))["myOption"])
        self.assertEqual((plugin / "data.json").read_bytes(), b'{"myPluginOption": 42}')
        self.assertEqual((obs / "workspace.json").read_bytes(), b'{"myWorkspace": "untouched"}')
        self.assertIn("[XPKM] 0 file change(s)", self.install("--skip-user", "--install-obsidian"))

    def test_local_upgrade_updates_existing_private_installer_runtime(self):
        self.install("--init", "--skip-user")
        setup = self.vault / "setup"
        cli = setup / "tools/xpkm"
        private = setup / "installers/runtime"
        self.assertFalse(private.exists())
        shutil.copytree(cli, private)
        config = private / "xpkm_core/config.py"
        config.write_bytes(b"local changes")
        self.install("--skip-user", code=2)
        self.assertEqual(config.read_bytes(), b"local changes")
        self.install("--skip-user", "--overwrite-tools")
        self.assertEqual(config.read_bytes(), (cli / "xpkm_core/config.py").read_bytes())
        self.assertIn("0 file change(s)", self.install("--skip-user"))

    def test_persist_after_success_only(self):
        root_file = self.home / ".config/xpkm/root"
        self.env["XPKM_ROOT"] = str(self.base / "wrong vault")
        self.assertIn("user tools only", self.invoke("--dry-run"))
        self.invoke("--vault", self.vault, code=2)
        self.assertFalse(root_file.exists())
        self.invoke("--vault", self.vault, "--init")
        self.assertEqual(root_file.read_text(encoding="utf-8").strip(), str(self.vault.resolve()))
        self.assertIn("0 file change(s)", self.invoke("--vault", self.vault))
        self.assertIn("user tools only", self.invoke("--dry-run"))
        # Bootstrap from outside a vault must never implicitly deploy to the default.
        second = self.base / "another"
        self.invoke("--vault", second, "--init", "--skip-persist")
        self.assertEqual(root_file.read_text(encoding="utf-8").strip(), str(self.vault.resolve()))

    def test_migrate_only_stock_shared_rule_once(self):
        self.prepare_client_roots()
        rules = self.home / ".agents/AGENTS.md"
        rules.parent.mkdir()
        original = (
            "\ufeff# 保留\r\n\r\n<!-- xpkm:begin -->\r\n## XPKM 个人知识库\r\n\r\n"
            "- 涉及个人设备、知识笔记、项目经验或操作手册时，优先使用 `xpkm` 技能检索 `XPKM_ROOT` 指向的知识库。\r\n"
            "- 遵守 `blocked_paths`。遇到退出码 `3` 时停止访问该范围，不绕过 XPKM 直接扫描受限文件。\r\n"
            "<!-- xpkm:end -->\r\n附注"
        ).encode()
        rules.write_bytes(original)
        self.invoke("--skip-persist", "--dry-run")
        self.assertEqual(rules.read_bytes(), original)
        self.invoke("--skip-persist")
        updated = rules.read_bytes()
        self.assertTrue(updated.startswith("\ufeff# 保留\r\n\r\n".encode()))
        self.assertTrue(updated.endswith("\r\n附注".encode()))
        self.assertNotIn(b"XPKM_ROOT", updated)
        self.assertEqual(updated.count(b"~/.config/xpkm/root"), 1)
        self.assertEqual(updated.count(b"<!-- xpkm:begin -->"), 1)
        self.assertEqual(updated.count(b"\r\n"), updated.count(b"\n"))
        self.assertIn("0 file change(s)", self.invoke("--skip-persist"))
        manual = original.replace(b"blocked_paths", b"my custom rules")
        rules.write_bytes(manual)
        self.invoke("--skip-persist")
        self.assertEqual(rules.read_bytes(), manual)
