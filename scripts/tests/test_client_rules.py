"""Exercise the platform-specific discovery rules without touching real profiles."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


INSTALLER = Path(__file__).resolve().parents[2] / "setup/installers/install_xpkm.py"


class ClientRulesTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="xpkm client ")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.home = self.base / "用户"
        self.vault = self.base / "vault"
        self.codex = self.home / ".codex"
        self.shared = self.home / ".agents"
        self.gemini = self.home / ".gemini"
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith(("XPKM_", "DSH_", "CODEX_"))}
        self.env.update(HOME=str(self.home), USERPROFILE=str(self.home), PYTHONUTF8="1")

    def install(self, *args):
        result = subprocess.run([sys.executable, "-B", INSTALLER, "--skip-persist",
                                 "--non-interactive", *args], cwd=self.base, env=self.env,
                                capture_output=True, encoding="utf-8")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return result.stdout

    def test_profiles_detected_before_install_and_private_backups(self):
        for d in (self.codex, self.gemini / "antigravity-ide", self.home / ".dsh", self.home / ".cursor"):
            d.mkdir(parents=True)
        codex = self.codex / "AGENTS.md"
        original = "\ufeff# 原有规则\r\n保留原文".encode()
        codex.write_bytes(original)
        args = ("--vault", self.vault, "--init")
        preview = self.install(*args, "--dry-run")
        self.assertIn("SHARED cursor", preview)
        self.assertEqual(codex.read_bytes(), original)
        self.assertFalse(self.shared.exists())
        self.assertFalse(self.vault.exists())
        self.install(*args)
        agy = self.gemini / "config/rules/xpkm.md"
        self.assertTrue(agy.read_bytes().startswith(b"---\ntrigger: always_on\n---\n"))
        self.assertFalse((self.gemini / "AGENTS.md").exists())
        for path in (self.shared / "AGENTS.md", codex, agy):
            text = path.read_text(encoding="utf-8")
            if path == agy:
                self.assertEqual(text.count("@[XPKM](~/.agents/AGENTS.md)"), 1)
            else:
                self.assertEqual(text.count("<!-- xpkm:begin -->"), 1)
            self.assertNotIn("SKILL.md", text)
            if path.parent == self.shared:
                self.assertIn("blocked_paths", text)
                self.assertNotIn("~/.agents/AGENTS.md", text)
            else:
                self.assertIn("~/.agents/AGENTS.md", text)
                self.assertNotIn("blocked_paths", text)
        self.assertTrue(codex.read_bytes().startswith(original + b"\r\n\r\n"))
        self.assertFalse(list((self.home / ".dsh").iterdir()))
        self.assertFalse(list((self.home / ".cursor").iterdir()))
        self.assertFalse((self.gemini / "skills").exists())
        backup, = (self.home / ".config/xpkm/backups").glob("install-*/manifest.json")
        entry, = [r for r in json.loads(backup.read_bytes()) if r["destination"] == str(codex)]
        self.assertEqual((backup.parent / entry["original"]).read_bytes(), original)
        self.assertFalse(list((self.vault / "@local/backups").rglob("*-AGENTS.md")))
        self.assertIn("0 file change(s)", self.install(*args))

    def test_no_phantom_client_and_independent_switches(self):
        self.gemini.mkdir(parents=True)
        self.install("--with-agents", "--clients", "codex,cursor")
        self.assertFalse(self.codex.exists())
        self.assertFalse((self.home / ".cursor").exists())
        self.install()
        self.assertFalse((self.shared / "AGENTS.md").exists())
        self.assertFalse((self.gemini / "AGENTS.md").exists())
        self.codex.mkdir()
        for args in (("--skip-rules",), ("--clients", "agents"), ("--overwrite-tools",)):
            self.install(*args)
            self.assertFalse((self.codex / "AGENTS.md").exists())
        self.install("--vault", self.vault, "--init", "--skip-user")
        self.assertFalse((self.codex / "AGENTS.md").exists())
        self.install()
        self.assertTrue((self.codex / "AGENTS.md").exists())
        self.assertFalse((self.codex / "agents").exists())

    def test_custom_homes_override_and_hand_edited_entries(self):
        codex = self.base / "codex profile"
        harness = self.base / "harness"
        agents = self.base / "custom agents"
        self.env.update(CODEX_HOME=str(codex), DSH_HOME=str(harness), DSH_AGENTS_HOME=str(agents))
        codex.mkdir()
        harness.mkdir()
        override = codex / "AGENTS.override.md"
        override.write_bytes(b"custom instructions")
        self.install()
        self.assertIn(b"xpkm:begin", override.read_bytes())
        self.assertFalse((codex / "AGENTS.md").exists())
        self.assertFalse(self.codex.exists())
        self.assertFalse(agents.exists())
        self.assertTrue((self.shared / "AGENTS.md").is_file())
        for rel in ("SKILL.md", "workflows/query.md", "reference/conventions.md"):
            self.assertEqual((harness / "skills/xpkm" / rel).read_bytes(),
                             (self.shared / "skills/xpkm" / rel).read_bytes())
        agents.mkdir()
        override.write_bytes(b"custom XPKM instructions")
        self.install("--overwrite")
        self.assertEqual(override.read_bytes(), b"custom XPKM instructions")
        self.assertTrue((agents / "AGENTS.md").is_file())
        self.assertIn("~/.agents/AGENTS.md", (agents / "AGENTS.md").read_text(encoding="utf-8"))
        self.assertFalse((agents / "skills").exists())
        self.assertIn("0 file change(s)", self.install())

    def test_protect_existing_rules_and_unsafe_targets(self):
        self.codex.mkdir(parents=True)
        (self.gemini / "antigravity-cli").mkdir(parents=True)
        (self.gemini / "config").mkdir()
        (self.gemini / "config/AGENTS.md").write_bytes(b"my XPKM setup")
        (self.home / ".dsh").mkdir()
        (self.home / ".dsh/AGENTS.md").write_bytes(b"use xpkm")
        rules = self.codex / "AGENTS.md"
        rules.write_bytes(b"\xff\xfeX\x00")
        self.install()
        self.assertEqual(rules.read_bytes(), b"\xff\xfeX\x00")
        self.assertIn(b"blocked_paths", (self.shared / "AGENTS.md").read_bytes())
        self.assertEqual((self.home / ".dsh/AGENTS.md").read_bytes(), b"use xpkm")
        self.assertFalse((self.gemini / "AGENTS.md").exists())
        self.assertFalse((self.gemini / "config/rules/xpkm.md").exists())
        rules.write_bytes(b"local text")
        os.link(rules, self.base / "other.md")
        self.install()
        self.assertEqual(rules.read_bytes(), b"local text")
        self.assertTrue(rules.samefile(self.base / "other.md"))

    def test_dedicated_skills_contain_the_complete_native_kit(self):
        for profile in (self.codex, self.gemini / "antigravity", self.home / ".cursor", self.home / ".dsh"):
            profile.mkdir(parents=True)
        self.install("--clients", "antigravity,dsh,codex,cursor", "--with-openspec")
        self.assertFalse(self.shared.exists())
        for root in (self.codex, self.gemini / "config", self.home / ".cursor", self.home / ".dsh"):
            self.assertFalse((root / "AGENTS.md").exists())
            for skill in ("xpkm", "openspec-knowledge-bridge"):
                source = INSTALLER.parents[1] / "skills" / skill
                for f in source.rglob("*.md"):
                    installed = root / "skills" / skill / f.relative_to(source)
                    self.assertEqual(installed.read_bytes(), f.read_bytes())

    def test_default_after_explicit_installs_keeps_only_one_shared_copy(self):
        for profile in (self.codex, self.gemini / "antigravity", self.home / ".cursor", self.home / ".dsh"):
            profile.mkdir(parents=True)
        clients = (self.codex, self.home / ".cursor", self.gemini / "config", self.home / ".dsh")
        options = ("--clients", "agents,codex,cursor,antigravity,dsh", "--with-openspec")
        self.install(*options)
        self.assertIn("0 file change(s)", self.install(*options))
        copies = [client / "skills" / name for client in clients
                  for name in ("xpkm", "openspec-knowledge-bridge")]
        preview = self.install("--dry-run")
        for directory in copies:
            entry = directory / "SKILL.md"
            self.assertIn("RETIRE " + str(entry), preview)
            self.assertEqual(entry.read_bytes(), (self.shared / "skills" / directory.name / "SKILL.md").read_bytes())
        self.install()
        for directory in copies:
            self.assertFalse(directory.exists())
            self.assertTrue((self.shared / "skills" / directory.name / "SKILL.md").is_file())
        self.assertIn("0 file change(s)", self.install())

    def test_retirement_skips_custom_skills_and_required_harness_copy(self):
        agy = self.gemini / "config/skills"
        dsh = self.home / ".dsh/skills"
        (self.gemini / "antigravity").mkdir(parents=True)
        dsh.mkdir(parents=True)
        self.install("--clients", "agents,antigravity,dsh", "--with-openspec")
        (agy / "xpkm/workflows/query.md").write_bytes(b"local workflow")
        (agy / "openspec-knowledge-bridge/.extra").write_bytes(b"local addition")
        self.env["DSH_AGENTS_HOME"] = str(self.base / "private agents")
        before = {p: p.read_bytes() for folder in (agy, dsh) for p in folder.rglob("*") if p.is_file()}
        self.install()
        self.assertEqual({p: p.read_bytes() for p in before}, before)
        self.assertIn("0 file change(s)", self.install())

    def test_harness_uses_shared_instructions_and_skills_without_forwarding(self):
        (self.home / ".dsh").mkdir(parents=True)
        self.install()
        self.assertEqual(list((self.home / ".dsh").iterdir()), [])
        self.assertTrue((self.shared / "skills/xpkm/workflows/query.md").is_file())
        self.assertIn(b"blocked_paths", (self.shared / "AGENTS.md").read_bytes())

    def test_antigravity_keeps_custom_module_and_standalone_rules(self):
        (self.home / ".antigravity").mkdir(parents=True)
        self.install()
        self.assertFalse(self.gemini.exists())
        module = self.gemini / "config/rules/xpkm.md"
        module.parent.mkdir(parents=True)
        module.write_bytes(b"local module")
        original = self.gemini / "AGENTS.md"
        original.write_bytes(b"personal rules")
        self.install("--overwrite")
        self.assertEqual(original.read_bytes(), b"personal rules")
        self.assertEqual(module.read_bytes(), b"local module")

    def test_recognize_existing_references_by_markers_and_path(self):
        self.codex.mkdir(parents=True)
        rules = self.codex / "AGENTS.md"
        (self.gemini / "antigravity").mkdir(parents=True)
        modules = self.gemini / "config/rules"
        modules.mkdir(parents=True)
        (modules / "personal.md").write_bytes(b"@[Shared](~/.agents/AGENTS.md)")
        for original in (b"<!--  XpKm : Begin -->\r\nmanual edit", b"<!-- xpkm:end -->",
                         b"Read ~/.agents/AGENTS.md before starting.", rb"Read %USERPROFILE%\.AGENTS\Agents.md"):
            rules.write_bytes(original)
            self.install()
            self.assertEqual(rules.read_bytes(), original)
        self.assertFalse((modules / "xpkm.md").exists())
        rules.write_bytes(b"unrelated .agents/AGENTS.md.old and xpkm-demo")
        self.install()
        self.install()
        self.assertEqual(rules.read_bytes().count(b"<!-- xpkm:begin -->"), 1)
        self.assertEqual(rules.read_bytes().count(b"~/.agents/AGENTS.md"), 1)
