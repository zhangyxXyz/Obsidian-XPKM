#!/usr/bin/env python3
"""Preview, bootstrap or update XPKM without requiring a model, a database or Obsidian."""

from __future__ import annotations

import argparse
import codecs
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

if sys.version_info < (3, 10):
    raise SystemExit("XPKM needs Python 3.10+.")

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
SETUP = HERE.parent if HERE.name == "installers" else HERE
ROOT = SETUP.parent
TOOLS = next((p for p in (HERE / "runtime", SETUP / "tools/xpkm", ROOT / "engine/xpkm", ROOT)
              if (p / "xpkm.py").is_file() and (p / "xpkm_core/config.py").is_file()), None)
if not TOOLS:
    raise SystemExit("Incomplete XPKM kit. Keep the installer with setup/skills and setup/tools/xpkm or engine/xpkm.")
sys.path.insert(0, str(TOOLS))

from xpkm_core.config import DEFAULT_CONFIG, load_xpkm_context
from xpkm_core.example_links import check_example_links
from xpkm_core.example_paths import (
    RENAMED_KIT_NOTES, example_manifest, example_sources, is_published_copy, parse_example_manifest,
)
from xpkm_core.model_profile import apply_model_profile, load_model_profile
from xpkm_core.safety import (
    XpkmError, atomic_write_bytes, is_rel_path_blocked, is_reparse_or_symlink, resolve_safe_vault_path,
)
from xpkm_core.yaml_lite import load_yaml_file

HOME = Path.home().resolve()
CODEX_PATH = Path(os.environ.get("CODEX_HOME") or HOME / ".codex").expanduser().absolute()
CODEX = CODEX_PATH.resolve()
DSH = Path(os.environ.get("DSH_HOME", "").strip() or HOME / ".dsh").expanduser()
DSH_AGENTS = Path(os.environ.get("DSH_AGENTS_HOME", "").strip() or HOME / ".agents").expanduser()
CLIENTS = {"agents": HOME / ".agents", "codex": CODEX, "cursor": HOME / ".cursor",
           "antigravity": HOME / ".gemini/config", "dsh": DSH}
USER_BACKUPS = HOME / ".config/xpkm/backups"
XPKM_RULE = """<!-- xpkm:begin -->
## XPKM 个人知识库

- 涉及个人设备、知识笔记、项目经验或操作手册时，优先使用 `xpkm` 技能。默认库路径保存在 `~/.config/xpkm/root`，指定其他库时使用 `--vault`。
- 遵守 `blocked_paths`。遇到退出码 `3` 时停止访问该范围，不绕过 XPKM 直接扫描受限文件。
<!-- xpkm:end -->"""
# Match only the previous stock block. Never replace custom instructions.
PREVIOUS_RULE = XPKM_RULE.replace(
    "技能。默认库路径保存在 `~/.config/xpkm/root`，指定其他库时使用 `--vault`。",
    "技能检索 `XPKM_ROOT` 指向的知识库。",
)
XPKM_REFERENCE = """<!-- xpkm:begin -->
- 涉及个人知识库时，先读取用户主目录下的 `~/.agents/AGENTS.md`，遵循其中的 XPKM 约定。
<!-- xpkm:end -->"""
ANTIGRAVITY_RULE = "---\ntrigger: always_on\n---\n\n@[XPKM](~/.agents/AGENTS.md)"
# A single surviving marker also protects a hand-edited or incomplete block.
RULE_MARKER = re.compile(r"<!--\s*xpkm\s*:\s*(?:begin|end)\s*-->", re.I)
SHARED_REFERENCE = re.compile(r"(?<![\w.-])\.agents[\\/]+AGENTS\.md(?![\w-]|\.\w)", re.I)
LEGACY_RULE = re.compile(r"(?<![\w-])xpkm(?:_root)?(?![\w-])", re.I)
SCRIPTS = ("install-xpkm.ps1", "install-xpkm.sh", "install_xpkm.py", "github_assets.py", "github_install.py")
GUIDES = ("getting-started.md", "usage.md", "article-layout.md", "troubleshooting.md", "model-access.md",
          "obsidian-cli.md", "workspace-tools.md", "nas-retrieval.md", "knowledge-architecture.md")
SYNC_TEMPLATE = "syncthing.stignore"
SYNC_RULES = ("@INDEX.md", "/Home.md", "@local", "_local")
GIT_RULES = ("@INDEX.md", "/Home.md", "/@local/", "/_local/", "/.stignore")
MODEL_MODES = ("keep", "offline", "local", "remote", "config")
# A synced @templates folder may also have personal notes and scripts. Only
# redistribute the public kit. The checkout's setup/templates is authoritative.
TEMPLATES = (
    "daily-note-lite.md", "daily-summary.md", "diary.md", "folder-index.md",
    "note-book.md", "note-knowledge.md", "diary-task.md",
    "note-structured/architecture.md", "note-structured/checklist.md", "note-structured/decision.md",
    "note-structured/experience.md", "note-structured/sop.md",
    "scripts/getrandomImage.js", "scripts/getTitleSnippet.js", "scripts/getweather.js",
)


def arguments():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--vault", help="Explicit destination. Defaults to the enclosing vault or user tools only.")
    parser.add_argument("--github", action="store_true", help="Install or update selected GitHub releases in an explicit vault only.")
    parser.add_argument("--components", help="Comma-separated xpkm,xpkm-suite,xpkm-engine,xpkm-setup,xpkm-demo, or personal / all.")
    parser.add_argument("--demo-dir", help="Separate demo destination, required when combining xpkm-demo with other components.")
    parser.add_argument("--init", action="store_true", help="Scaffold a vault. Requires --vault.")
    parser.add_argument("--syncthing", action="store_true",
                        help="Add device-local Syncthing exclusions even without .stfolder or .stignore.")
    parser.add_argument("--dry-run", action="store_true", help="Show planned changes without writing to the vault or user profile.")
    parser.add_argument("--skip-persist", action="store_true", help="Do not change the default vault.")
    parser.add_argument("--skip-user", action="store_true", help="Only deploy the vault kit. Do not install user tools or persist a root.")
    parser.add_argument("--skip-rules", action="store_true", help="Install skills without adding XPKM hints to detected clients' global instructions.")
    parser.add_argument("--clients", help="Install complete skills in selected roots: " + ",".join(CLIENTS)
                        + ". By default use shared skills and retire verified duplicate copies.")
    parser.add_argument("--with-agents", action="store_true", help="Install three optional Codex roles if CODEX_HOME exists.")
    parser.add_argument("--with-openspec", action="store_true", help="Also install the optional OpenSpec bridge skill.")
    examples = parser.add_mutually_exclusive_group()
    examples.add_argument("--with-examples", dest="examples", action="store_const", const=True,
                          help="Install official notes and @example/@attachments/. Keep personal examples in @example/custom/.")
    examples.add_argument("--without-examples", dest="examples", action="store_const", const=False,
                          help="Skip examples for this run. Never remove previously installed files.")
    replace = parser.add_mutually_exclusive_group()
    replace.add_argument("--overwrite", action="store_true", help="Back up and replace conflicting kit files, including templates.")
    replace.add_argument("--overwrite-tools", action="store_true",
                         help="Adopt CLI, installer scripts, skills and agents after backup. Keep existing guides, templates and default vault.")
    parser.add_argument("--install-obsidian", action="store_true", help="Also merge the bundled frontend into the target vault.")
    prompts = parser.add_mutually_exclusive_group()
    prompts.add_argument("--interactive", action="store_true", help="Ask about model access and examples, including when updating.")
    prompts.add_argument("--non-interactive", action="store_true", help="No prompts. Keep the current selection unless explicitly changed.")
    parser.add_argument("--model-mode", choices=MODEL_MODES, help="Machine-local selection. 'config' returns to YAML settings.")
    parser.add_argument("--model-url", help="Loopback base URL for local or trusted HTTPS base URL for remote. No credentials.")
    parser.add_argument("--embedding-model", help="Embedding model ID, required for remote.")
    parser.add_argument("--embedding-dim", type=int, help="Positive embedding dimension, required for remote or a custom model.")
    parser.add_argument("--judge-model", help="Optional reranker model ID. Use none to disable.")
    args, unknown = parser.parse_known_args()
    if unknown:  # Never echo an unsupported credential option or its value.
        parser.error("Unknown argument. See --help. Use dedicated model environment variables for credentials.")
    if args.vault is not None and not args.vault.strip():
        parser.error("--vault needs a non-empty directory")
    if args.github:
        if not args.vault or not args.components:
            parser.error("--github requires --vault and --components")
        if (args.overwrite or args.install_obsidian or args.with_agents or args.with_openspec or args.skip_rules or args.clients is not None
                or args.examples is not None or args.interactive or any(x is not None for x in (
                    args.model_mode, args.model_url, args.embedding_model, args.embedding_dim, args.judge_model))):
            parser.error("--github only accepts component selection, destinations, --init, --syncthing, --dry-run and --overwrite-tools")
    elif args.components is not None or args.demo_dir is not None:
        parser.error("--components and --demo-dir require --github")
    if args.init and not args.vault:
        parser.error("--init needs an explicit --vault")
    if args.skip_user and (args.clients or args.with_agents or args.with_openspec):
        parser.error("--skip-user cannot be combined with --clients, --with-agents or --with-openspec")
    if args.overwrite_tools and args.install_obsidian:
        parser.error("--overwrite-tools preserves local settings. Run --install-obsidian separately to merge frontend settings.")
    if args.clients is not None:
        args.clients = {c.strip().lower() for c in args.clients.split(",")}
        if args.clients - CLIENTS.keys():
            parser.error("--clients must be a comma-separated subset of " + ",".join(CLIENTS))
    return args


def is_vault(root: Path) -> bool:
    # Neither navigation page is expected on a freshly synced machine.
    config = root / "@config"
    return (root.is_dir() and not is_reparse_or_symlink(config) and config.is_dir()
            and any(p.name == "config.yaml" and not is_reparse_or_symlink(p) and p.is_file() for p in config.iterdir()))


def checked(root: Path, path: Path, blocked=()) -> Path:
    """Disallow linked targets even if they point to another directory within the vault."""
    rel = path.relative_to(root)
    resolve_safe_vault_path(root, rel.as_posix(), blocked)
    current = root
    for part in rel.parts:
        current /= part
        if is_reparse_or_symlink(current):
            raise ValueError(f"Refusing linked path {current}")
    if path.is_file() and path.stat().st_nlink > 1:
        raise ValueError(f"Refusing a file with multiple hard links: {path}")
    return path


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def encoded(data) -> bytes:
    return (json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode()


class Plan:
    """Only update owned files, with a local baseline and a copy of every replaced file."""

    def __init__(self, vault: Path | None, overwrite: bool, overwrite_tools: bool):
        self.vault = vault
        self.overwrite = overwrite
        self.overwrite_tools = overwrite_tools
        self.blocked = load_xpkm_context(cli_vault=vault, must_exist=False, skip_model_profile=True).blocked_prefixes if vault else []
        self.instructions: dict[Path, Path] = {}
        self.base = self.target(vault / "@local/backups") if vault else checked(HOME, USER_BACKUPS)
        self.state = self.target(self.base / "install-state.json")
        self.hashes = json.loads(self.state.read_text(encoding="utf-8")) if self.state.exists() else {}
        if not isinstance(self.hashes, dict):
            raise ValueError(f"Invalid installer state {self.state}")
        self.changes: dict[Path, tuple[bytes | None, bytes | None]] = {}
        self.conflicts: list[Path] = []
        self.created_dirs: list[Path] = []
        self.retired_dirs: set[Path] = set()
        self.shared_copies: dict[Path, tuple[Path, bytes]] = {}

    def target(self, path: Path) -> Path:
        if self.vault and path.is_relative_to(self.vault):
            return checked(self.vault, path, self.blocked)
        if path in self.instructions:
            root = self.instructions[path]
            if not safe_profile(root, self.vault):
                raise ValueError(f"Unsafe instruction directory: {root}")
            return checked(root, path)
        if path.is_relative_to(DSH / "skills") and not path.is_relative_to(HOME):
            if not safe_profile(DSH, self.vault):
                raise ValueError("Unsafe DeepSeek Harness profile")
            return checked(DSH, path)
        return checked(CODEX if path.is_relative_to(CODEX) else HOME, path)

    def add(self, path: Path, data: bytes, *, kind: str, adopt_untracked: bool = False):
        self.target(path)
        old = path.read_bytes() if path.exists() else None
        if kind != "merged":
            if old is not None and old != data and kind != "example":
                owned = self.hashes.get(str(path)) == digest(old)
                if kind == "example-asset" and not owned:
                    print(f"  KEEP local attachment {path}")
                    return
                if kind == "content" and (self.overwrite_tools or not (self.overwrite or owned)):
                    print(f"  KEEP local file {path}")
                    return
                adopt = self.overwrite_tools or (adopt_untracked and str(path) not in self.hashes)
                if not owned and not self.overwrite and not (adopt and kind == "tool"):
                    self.conflicts.append(path)
                    return
            self.hashes[str(path)] = digest(data)
        if old != data:
            self.changes[path] = (old, data)
        if self.vault and path.is_relative_to(self.vault):
            rename = RENAMED_KIT_NOTES.get(path.relative_to(self.vault).as_posix())
            if rename and not is_rel_path_blocked(rename[0], self.blocked):
                previous = self.target(self.vault / rename[0])
                if previous.is_file() and previous not in self.changes:
                    original = previous.read_bytes()
                    if is_published_copy(original, rename[1]):
                        self.changes[previous] = (original, None)
                        self.hashes.pop(str(previous), None)
                    else:
                        print(f"  KEEP local file {previous}")

    def backup(self):
        groups = {}
        for path, change in self.changes.items():
            # A user's global instructions may contain unrelated private material.
            base = USER_BACKUPS if path in self.instructions else self.base
            groups.setdefault(base, {})[path] = change
        for base, changes in groups.items():
            if not any(old is not None or path in self.instructions for path, (old, _) in changes.items()):
                continue
            backup = self.target(base / datetime.now().strftime("install-%Y%m%d-%H%M%S-%f"))
            backup.mkdir(parents=True, exist_ok=False)
            print(f"[XPKM] Backup: {backup}")
            records = []
            for i, (path, (old, new)) in enumerate(changes.items()):
                filename = f"{i:04d}-{path.name}" if old is not None else None
                if filename:
                    atomic_write_bytes(backup / filename, old)
                records.append({"destination": str(path), "original": filename,
                                "installed_sha256": digest(new) if new is not None else None})
            atomic_write_bytes(backup / "manifest.json", encoded(records))

    def write_planned(self, path: Path):
        old, new = self.changes[path]
        self.target(path)
        if (path.read_bytes() if path.exists() else None) != old:
            raise ValueError(f"Destination changed during install: {path}")
        if new is None:
            if path in self.shared_copies:
                shared, expected = self.shared_copies[path]
                if self.target(shared).read_bytes() != expected:
                    raise ValueError(f"Shared skill changed during install: {shared}")
            path.unlink()
            return
        if self.vault and path.is_relative_to(self.vault):
            missing = []
            for folder in path.parents:
                if folder.exists():
                    break
                missing.append(folder)
                if folder == self.vault:
                    break
            for folder in reversed(missing):
                folder.mkdir(parents=folder == self.vault)
                self.created_dirs.append(folder)
        atomic_write_bytes(path, new)

    def apply(self, *, init: bool = False, refresh: bool = False):
        written = []
        try:
            # Protect @local before creating even an installer backup. Original
            # bytes are kept in the plan for the manifest and rollback.
            sync = self.vault / ".stignore" if self.vault else None
            if sync in self.changes:
                self.write_planned(sync)
                written.append(sync)
            self.backup()
            for path in self.changes:
                if path != sync:
                    self.write_planned(path)
                    written.append(path)
            if init:
                run_cli(self.vault, "init")
            if refresh:
                refresh_local(self.vault, TOOLS)
        except (Exception, KeyboardInterrupt):
            self.rollback(written)
            raise
        for folder in sorted(self.retired_dirs, key=lambda p: len(p.parts), reverse=True):
            try:
                self.target(folder).rmdir()  # Never recurse or remove an enclosing skills directory.
            except (OSError, ValueError, XpkmError):
                print(f"  KEEP directory {folder}")

    def rollback(self, written):
        for path in reversed(written):
            old, new = self.changes[path]
            self.target(path)
            if new is None and path.exists():
                continue
            if new is not None and (not path.is_file() or path.read_bytes() != new):
                continue
            if old is None:
                path.unlink()
            else:
                atomic_write_bytes(path, old)
        for folder in reversed(self.created_dirs):
            try:
                if not is_reparse_or_symlink(folder):
                    folder.rmdir()  # Never remove a preexisting or nonempty directory.
            except OSError:
                pass


def merge_ignore_rules(old: bytes, *, git: bool) -> bytes:
    """Keep existing UTF-8 text byte-for-byte and respect both clients' rule priority."""
    bom = codecs.BOM_UTF8 if old.startswith(codecs.BOM_UTF8) else b""
    text = old[len(bom):].decode("utf-8")
    eol = "\r\n" if "\r\n" in text else "\n"
    lines = text.splitlines(keepends=True)
    rules = GIT_RULES if git else SYNC_RULES
    # Git uses the last matching rule. Syncthing uses the first matching
    # pattern and allows a leading #escape directive before all patterns.
    pos = len(lines) if git else 0
    if not git:
        while pos < len(lines) and (not lines[pos].strip() or lines[pos].strip().startswith(("//", "#escape="))):
            pos += 1
    effective = set()
    for line in reversed(lines) if git else lines:
        rule = line.strip()
        if rule.startswith("!") or (not git and re.match(r"^(?:\(\?[di]\))*(?:!|#include\s)", rule)):
            # An earlier exception can undo an exclusion lower down in
            # priority. Repeat such exclusions without moving user rules.
            break
        if rule in rules:
            effective.add(rule)
    missing = [rule for rule in rules if rule not in effective]
    if not missing:
        return old
    before, after = "".join(lines[:pos]), "".join(lines[pos:])
    if before and not before.endswith(("\n", "\r")):
        before += eol
    comment = "#" if git else "//"
    block = eol.join([f"{comment} XPKM: local navigation and device state", *missing, ""])
    return bom + (before + block + after).encode("utf-8")


def stage_ignores(plan: Plan, syncthing: bool):
    """Only change files in this vault. Never invoke git or a sync client."""
    root = plan.vault
    if not root:
        return
    paths = [(".stignore", ".stfolder", False), (".gitignore", ".git", True)]
    for name, marker, git in paths:
        if git and root.name == "demo" and (root.parent / "engine/xpkm/xpkm.py").is_file():
            continue
        path = root / name
        if not ((syncthing and not git) or os.path.lexists(path) or os.path.lexists(root / marker)):
            continue
        plan.target(path)
        old = path.read_bytes() if path.exists() else None
        new = merge_ignore_rules(old or b"", git=git)
        if new != old:
            plan.changes[path] = (old, new)


@contextmanager
def trusted_runtime(plans):
    """An in-vault GitHub update can replace the very CLI that launched it.
    Pin that trusted local runtime before updating files. Do not run release code.
    """
    if not any(path.is_relative_to(TOOLS) for plan in plans for path in plan.changes):
        yield TOOLS
        return
    with tempfile.TemporaryDirectory(prefix="xpkm-maintenance-") as tmp:
        runtime = Path(tmp)
        for file in (TOOLS / "xpkm.py", *(TOOLS / "xpkm_core").rglob("*.py")):
            checked(TOOLS, file)
            target = runtime / file.relative_to(TOOLS)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(file, target)
        yield runtime


def refresh_local(vault: Path, runtime: Path):
    """Rebuild device-local views without involving Obsidian, a model or the network."""
    for command in (("navigation", "--apply"), ("index", "--incremental", "--no-embed")):
        result = subprocess.run([sys.executable, "-B", str(runtime / "xpkm.py"), "--vault", str(vault),
                                 *command, "--json"], stdout=subprocess.PIPE)
        report = json.loads(result.stdout) if result.stdout else {}
        if result.returncode or not report.get("ok"):
            print(f"[XPKM] {command[0]}: {report.get('error_code', 'failed')}. "
                  f"Retry with xpkm {' '.join(command)}.", file=sys.stderr)
            raise subprocess.CalledProcessError(result.returncode or 2, result.args)
        print(f"[XPKM] {' '.join(command)} OK")
        if report.get("backups"):
            print(f"[XPKM] Navigation backups: {len(report['backups'])} in @local/backups/")
        for message in report.get("warnings", []):
            print(f"  WARNING {message}", file=sys.stderr)


def ask(label: str, default: str = "", *, optional: bool = False) -> str:
    try:
        return input(f"{label} [{default}] " if default else f"{label} ").strip() or default
    except EOFError:
        if optional:
            return default
        raise ValueError("No input. Use --non-interactive for unattended setup.") from None


def configure_models(plan: Plan, args):
    """Keep local privacy YAML intact. Only a deliberate choice creates an override."""
    details = (args.model_url, args.embedding_model, args.embedding_dim, args.judge_model)
    has_details = any(v is not None for v in details)
    if not plan.vault:
        if args.interactive or args.model_mode not in (None, "keep") or has_details:
            raise ValueError("Model selection needs --vault <path>.")
        return
    profile = plan.target(plan.vault / "@local/models.json")
    interactive = args.interactive
    if (not args.non_interactive and not args.overwrite_tools and not args.model_mode and not has_details
            and sys.stdin and sys.stdin.isatty() and sys.stdout.isatty() and not profile.exists() and not plan.state.exists()):
        local = plan.target(plan.vault / "@local/config.yaml")
        settings = (load_yaml_file(local) or {}) if local.is_file() else {}
        if not any(k in settings for k in ("embedding", "judge")):
            interactive = True
    mode = args.model_mode
    if interactive and not mode:
        print("\n模型接入只影响本机，安装过程不会联网。各平台的服务与鉴权见 setup/model-access.md。")
        print("0 沿用现状 keep      1 纯离线 offline（目录与全文）      2 本机 local（回环或隧道）")
        print("3 远程 remote（向受信任的 HTTPS 服务发送查询和文档分块）   4 使用原 YAML 配置 config")
        choice = ask("选择编号或模式", "keep").lower()
        mode = MODEL_MODES[int(choice)] if choice in ("0", "1", "2", "3", "4") else choice
    mode = mode or "keep"
    if mode not in MODEL_MODES:
        raise ValueError("Expected a model mode: keep, offline, local, remote or config.")
    if has_details and mode not in ("local", "remote"):
        raise ValueError("Model parameters require --model-mode local or remote.")
    previous = {}
    if mode != "config":  # An explicit reset can repair a damaged file without trusting its contents.
        load_model_profile(plan.vault, previous)
    if mode == "keep":
        return

    raw = {"mode": mode}
    if mode in ("local", "remote"):
        remote = mode == "remote"
        defaults = DEFAULT_CONFIG["embedding"]

        def field(value, label, default=""):
            if value is not None:
                return value
            return ask(label, default) if interactive else default

        url = field(args.model_url, "服务基础地址（不含密钥）", "" if remote else defaults["base_url"])
        model = field(args.embedding_model, "Embedding 模型 ID", "" if remote else defaults["model"])
        dim_default = str(defaults["dimensions"]) if not remote and model == defaults["model"] else ""
        dim = field(args.embedding_dim, "向量维度", dim_default)
        ranker = field(args.judge_model, "精排模型 ID（none 关闭）", "none" if remote else DEFAULT_CONFIG["judge"]["model"])
        if not url or not model or dim == "":
            raise ValueError("Provide --model-url, --embedding-model and --embedding-dim. Local custom IDs need their actual dimension.")
        try:
            dim = int(dim)
        except ValueError:
            raise ValueError("--embedding-dim must be a positive integer.") from None
        raw.update(base_url=url.rstrip("/"), embedding_model=model, embedding_dim=dim,
                   judge_model=None if ranker.lower() == "none" else ranker)
    effective = {}
    apply_model_profile(raw, effective)
    if mode in ("local", "remote"):
        print("[XPKM] 切换服务地址前，请核对并轮换该模式的专用凭据。")
        if previous["model_mode"] == mode and previous["embedding"]["base_url"] != raw["base_url"]:
            for section in ("embedding", "judge"):
                key = effective[section]["api_key_env"]
                if effective[section]["enabled"] and os.environ.get(key, "").strip():
                    raise ValueError(f"Endpoint changed. Unset {key} first, then configure credentials for the new service.")
        if mode == "remote":
            print(f"[XPKM] 以后索引与检索可能向 {urlsplit(raw['base_url']).netloc} 发送文档分块和查询。")
            if interactive and ask("信任该服务并授权发送？y/N", "N").lower() not in ("y", "yes", "是"):
                raise ValueError("未授权远程服务，未应用安装计划。")
        keys = [effective[k]["api_key_env"] for k in ("embedding", "judge") if effective[k]["enabled"]]
        print("[XPKM] Optional credential variables: " + ", ".join(keys))
    print(f"[XPKM] Model mode: {mode} | @local/models.json | setup/model-access.md")
    plan.add(profile, encoded(raw), kind="merged")


def select_examples(plan: Plan, args) -> bool:
    if args.examples is not None:
        if args.examples and not plan.vault:
            raise ValueError("Installing examples requires --vault <path>.")
        return args.examples
    if not plan.vault:
        return False
    inventory = plan.vault / "setup/examples.json"
    installed = str(inventory) in plan.hashes
    # A moved vault may have no machine-local installer records. The old
    # inventory indicates opt-in only. It never defines what to overwrite.
    if not installed and not is_rel_path_blocked("setup/examples.json", plan.blocked):
        if plan.target(inventory).is_file():
            # A pre-migration target may still list shared @attachments/ files.
            # Do not read, rename or remove them, even when the vault has moved.
            parse_example_manifest(inventory.read_bytes(), allow_legacy=True)
            installed = True
    first_run = (not args.non_interactive and not args.overwrite_tools and not plan.state.exists()
                 and sys.stdin and sys.stdin.isatty() and sys.stdout.isatty())
    if not (args.interactive or first_run):
        return installed
    print("\n可选示例包含排版、媒体、日记和 Draw.io 等笔记。配图放在 @example/@attachments/，更新前备份官方同名笔记。")
    print("自己的示例请放在 @example/custom/。本次跳过不会删除已有文件。")
    answer = ask("安装或更新 @example？", "Y" if installed else "N", optional=True).lower()
    if answer not in ("y", "yes", "是", "n", "no", "否"):
        raise ValueError("Please answer y or n for @example.")
    return answer in ("y", "yes", "是")


def vault_examples(manifest: Path, blocked) -> tuple[dict[str, bytes], bytes]:
    """Read only verified public files from another vault, never scan personal folders."""
    raw = manifest.read_bytes()
    files = parse_example_manifest(raw, allow_legacy=True)
    if any(rel.startswith("@attachments/") for rel in files):
        raise ValueError("Legacy example assets. Install from a current checkout or demo.")
    state = checked(ROOT, ROOT / "@local/backups/install-state.json", blocked)
    if state.is_file():
        hashes = json.loads(state.read_bytes())
        if not isinstance(hashes, dict) or hashes.get(str(manifest), digest(raw)) != digest(raw):
            raise ValueError("Modified setup/examples.json. Run from a clean demo or source checkout.")
    sources = {}
    for rel, expected in files.items():
        if rel == "@example/@INDEX.md":
            continue  # An older inventory may still include a device-local index.
        path = checked(ROOT, ROOT / rel, blocked)
        data = path.read_bytes() if path.is_file() else None
        if data is None or digest(data) != expected:
            raise ValueError(f"Missing or modified example source: {rel}. Run from a clean demo or source checkout.")
        sources[rel] = data
    inventory = example_manifest(sources)
    parse_example_manifest(inventory)
    return sources, inventory


def install_examples(plan: Plan, args, source_policy):
    if not select_examples(plan, args):
        return
    vault = plan.vault
    manifest = vault / "setup/examples.json"
    if TOOLS == ROOT / "engine/xpkm" and not is_vault(ROOT):
        sources = example_sources(SETUP / "examples")
        inventory_bytes = example_manifest(sources)
    else:
        inventory = checked(ROOT, SETUP / "examples.json", source_policy)
        if not inventory.is_file():
            message = "No example pack here. Install with --with-examples from the source checkout or demo."
            if args.examples or args.interactive:
                raise ValueError(message)
            print(f"  SKIP {message}")
            return
        if vault == ROOT:
            # Re-running the in-vault launcher cannot supply pristine replacements.
            # Never adopt locally edited files as a new baseline.
            installed = parse_example_manifest(inventory.read_bytes(), allow_legacy=True)
            if any(rel.startswith("@attachments/") for rel in installed):
                message = "Legacy example layout. Update with --with-examples from a current checkout or demo."
                if args.examples or args.interactive:
                    raise ValueError(message)
                print(f"  SKIP {message}")
                return
            return
        sources, inventory_bytes = vault_examples(inventory, source_policy)
    check_example_links(sources)
    print("[XPKM] @example: back up official notes before updating. Assets go in @example/@attachments/. "
          "Preserve @example/custom/ and existing vault attachments.")
    plan.hashes.pop(str(vault / "@example/@INDEX.md"), None)
    for rel, data in sources.items():
        kind = "example-asset" if rel.startswith("@example/@attachments/") else "example"
        if kind == "example-asset":
            # Release the former location from kit ownership. Do not inspect,
            # overwrite or delete the shared image, even on a forced upgrade.
            plan.hashes.pop(str(vault / rel.removeprefix("@example/")), None)
        plan.add(vault / rel, data, kind=kind)
    plan.add(manifest, inventory_bytes, kind="example")


def safe_profile(path: Path, vault: Path | None) -> bool:
    """Never turn a working tree, a redirected profile or a missing client into an install target."""
    if not path.is_absolute() or path == HOME or path == path.parent or path.is_relative_to(ROOT):
        return False
    if vault and path.is_relative_to(vault):
        return False
    try:
        return (path.resolve() == path and not is_reparse_or_symlink(path)
                and (path.is_dir() or (path == CLIENTS["agents"] and not path.exists())))
    except (OSError, RuntimeError):
        return False


def detect_clients(plan: Plan) -> dict[str, Path]:
    """Detect profiles before the first write. Skill and instruction discovery differ."""
    gemini = HOME / ".gemini"
    roots = {"codex": CODEX_PATH, "cursor": CLIENTS["cursor"], "dsh": DSH}
    if any(safe_profile(p, plan.vault) for p in (
            HOME / ".antigravity", gemini / "antigravity", gemini / "antigravity-cli",
            gemini / "antigravity-cli-acp", gemini / "antigravity-ide")):
        roots["antigravity"] = gemini
    active = {name: p for name, p in roots.items() if safe_profile(p, plan.vault) and p.is_dir()}
    print("[XPKM] Detected client profiles: " + (", ".join(active) or "none"))
    return active


def read_instructions(root: Path, name: str) -> tuple[bytes | None, str]:
    path = checked(root, root / name)
    if not path.exists():
        return None, ""
    if not path.is_file():
        raise ValueError("Not a regular instruction file")
    data = path.read_bytes()
    text = data.decode("utf-8-sig")
    if "\x00" in text:
        raise ValueError("Not UTF-8 text")
    return data, text


def has_instruction(text: str, *, reference: bool = True) -> bool:
    return bool(RULE_MARKER.search(text) or LEGACY_RULE.search(text)
                or (reference and SHARED_REFERENCE.search(text)))


def add_instruction(plan: Plan, root: Path, name: str, rule: str, *, create_only=False):
    path = root / name
    if path in plan.changes:
        return
    old, text = read_instructions(root, name)
    if rule == XPKM_RULE and old and len(RULE_MARKER.findall(text)) == 2:
        for eol in ("\n", "\r\n"):
            previous = PREVIOUS_RULE.replace("\n", eol).encode()
            if previous in old:
                plan.instructions[path] = root
                plan.changes[path] = (old, old.replace(previous, rule.replace("\n", eol).encode(), 1))
                return
    if (create_only and old is not None) or has_instruction(text, reference=rule != XPKM_RULE):
        print(f"  KEEP existing instructions {path}")
        return
    newline = "\r\n" if "\r\n" in text else "\n"
    gap = "" if not text else newline if text.endswith("\n") else newline * 2
    addition = gap + rule.replace("\n", newline) + newline
    plan.instructions[path] = root
    plan.changes[path] = (old, (old or b"") + addition.encode("utf-8"))


def stage_instructions(plan: Plan, active: dict[str, Path]):
    # Only one source for user-level policy. Clients that load the shared file
    # natively do not need a reference. Skills are discovered independently.
    if not active:
        return
    shared = CLIENTS["agents"]
    try:
        if not safe_profile(shared, plan.vault):
            raise ValueError("Unsafe shared directory")
        add_instruction(plan, shared, "AGENTS.md", XPKM_RULE)
    except (OSError, ValueError, XpkmError):
        print("  KEEP unreadable or linked shared instructions; skip references")
        return
    for client, root in active.items():
        if client == "cursor":
            print("  SHARED cursor: ~/.agents/skills/xpkm (User Rules unchanged)")
            continue
        try:
            name = "AGENTS.md"
            if client == "codex" and read_instructions(root, "AGENTS.override.md")[1].strip():
                name = "AGENTS.override.md"
            if client == "dsh":
                if DSH_AGENTS == shared:
                    print("  SHARED dsh: ~/.agents/AGENTS.md")
                    continue
                if has_instruction(read_instructions(root, name)[1]):
                    print("  KEEP existing XPKM instructions in DeepSeek Harness")
                    continue
                root = DSH_AGENTS
                if not safe_profile(root, plan.vault):
                    print("  SKIP missing or unsafe DSH_AGENTS_HOME")
                    continue
            if client == "antigravity":
                modules = checked(root, root / "config/rules")
                candidates = ["AGENTS.md", "GEMINI.md", "config/AGENTS.md", "config/GEMINI.md"]
                if modules.is_dir():
                    candidates.extend(p.relative_to(root).as_posix() for p in modules.glob("*.md"))
                if any(has_instruction(read_instructions(root, rel)[1]) for rel in candidates):
                    print("  KEEP existing XPKM instructions in Antigravity")
                    continue
                add_instruction(plan, root, "config/rules/xpkm.md", ANTIGRAVITY_RULE, create_only=True)
                continue
            if root != shared or name != "AGENTS.md":
                add_instruction(plan, root, name, XPKM_REFERENCE)
        except (OSError, ValueError, XpkmError):
            print(f"  KEEP unreadable or linked {client} instructions")


def retire_duplicate_skills(plan: Plan, name: str, kit: dict[Path, bytes], baseline: dict,
                            selected_roots, active: dict[str, Path]):
    """Only retire a complete copy of the shared kit, before or after a managed upgrade."""
    shared = CLIENTS["agents"] / "skills" / name
    if Path("SKILL.md") not in kit:
        return
    previous = {}
    try:
        for rel, data in kit.items():
            path = plan.target(shared / rel)
            old = path.read_bytes() if path.is_file() else None
            if plan.changes.get(path, (old, old))[1] != data:
                return  # No shared installation (e.g. the only bridge lives in Cursor).
            if old == data or (old is not None and baseline.get(str(path)) == digest(old)):
                previous[rel] = old
    except (OSError, ValueError, XpkmError):
        return

    dirs = {parent for rel in kit for parent in rel.parents}
    # Only inspect detected clients. Antigravity detects ~/.gemini but installs
    # skills in ~/.gemini/config. Custom DSH profiles can require a local copy.
    for home in dict.fromkeys(CLIENTS[client] for client in active):
        root = home / "skills" / name
        if home in selected_roots or home == DSH_AGENTS:
            continue
        if (home == CODEX and CODEX_PATH != CODEX) or not safe_profile(home, plan.vault):
            continue
        if root.is_relative_to(ROOT) or (plan.vault and root.is_relative_to(plan.vault)):
            continue
        try:
            if not plan.target(root).exists():
                continue
            # Enumerate only the expected directories. Extra, hidden, linked or
            # missing entries protect the entire copy, including its entry point.
            entries = {entry.relative_to(root) for d in dirs
                       for entry in plan.target(root / d).iterdir()}
            if entries != (kit.keys() | dirs) - {Path(".")}:
                print(f"  KEEP local skill {root}")
                continue
            copy = {}
            for rel in kit:
                item = plan.target(root / rel)
                if not item.is_file():
                    break
                copy[rel] = item.read_bytes()
        except (OSError, ValueError, XpkmError):
            print(f"  KEEP local skill {root}")
            continue
        if len(copy) != len(kit) or (copy != kit and copy != previous):
            print(f"  KEEP local skill {root}")
            continue
        for rel, original in copy.items():
            path = root / rel
            plan.changes[path] = (original, None)
            plan.shared_copies[path] = (shared / rel, kit[rel])
            plan.hashes.pop(str(path), None)
        plan.retired_dirs.update(root / d for d in dirs)


def distribute(plan: Plan, args):
    vault = plan.vault
    active = {} if args.skip_user else detect_clients(plan)
    skill_roots = []
    if not args.skip_user:
        selected = args.clients or {"agents"}
        if args.clients is None and "dsh" in active and DSH_AGENTS != CLIENTS["agents"]:
            # A custom DSH_AGENTS_HOME replaces ~/.agents. Install the complete
            # skill under the existing harness profile, never a forwarding stub.
            selected.add("dsh")
        for client in sorted(selected):
            if client == "agents" or client in active:
                skill_roots.append(CLIENTS[client])
            else:
                print(f"  SKIP {client} skills: client profile not found or unsafe")
    source_policy = load_xpkm_context(cli_vault=ROOT, skip_model_profile=True).blocked_prefixes if is_vault(ROOT) else []
    install_examples(plan, args, source_policy)

    def copy(src: Path, dst: Path, *, kind="tool"):
        checked(ROOT, src, source_policy)
        if src != dst:
            plan.add(dst, src.read_bytes(), kind=kind)
        elif not src.is_file():
            raise ValueError(f"Missing kit file {src}")

    def files(folder: Path, extensions: tuple[str, ...]):
        checked(ROOT, folder, source_policy)
        for file in sorted(folder.iterdir()):
            if file.name.startswith(".") or file.name == "__pycache__" or "sync-conflict" in file.name:
                continue
            if file.is_dir():
                yield from files(file, extensions)
            elif file.suffix in extensions and file.is_file():
                yield file

    if vault and vault != ROOT:
        dest = vault / "setup"
        if (SETUP / SYNC_TEMPLATE).is_file():
            copy(SETUP / SYNC_TEMPLATE, dest / SYNC_TEMPLATE, kind="content")
        # Some migrated vaults kept both launchers. Avoid a stale second entry point.
        launchers = [d for d in (dest, dest / "installers") if any((d / name).is_file() for name in SCRIPTS)]
        runtimes = [dest / "tools/xpkm"]
        for folder in launchers or [dest / "installers"]:
            for name in SCRIPTS:
                copy(HERE / name, folder / name)
            # A GitHub installation may have a private runtime ahead of the CLI
            # on the launcher's search path. Keep it aligned on local upgrades.
            private = plan.target(folder / "runtime")
            if private.is_dir() and plan.target(private / "xpkm.py").is_file():
                runtimes.append(private)
        for file in (TOOLS / "xpkm.py", TOOLS / "mcp_server.py", *files(TOOLS / "xpkm_core", (".py",))):
            for runtime in runtimes:
                copy(file, runtime / file.relative_to(TOOLS))
        if (SETUP / "templates").is_dir():
            templates = SETUP / "templates"
            pages = files(templates, (".md", ".js"))
        else:
            templates = checked(ROOT, ROOT / "@templates", source_policy)
            pages = (templates / rel for rel in TEMPLATES if (templates / rel).is_file())
        for file in pages:
            copy(file, vault / "@templates" / file.relative_to(templates), kind="content")
        guides = SETUP / "guides"
        pages = guides.glob("*.md") if guides.is_dir() else (SETUP / name for name in GUIDES)
        for file in pages:
            if file.is_file() and file.name not in ("@INDEX.md", "INDEX.md"):
                copy(file, dest / file.name, kind="content")

    deduplicate = not args.skip_user and args.clients is None
    baseline = plan.hashes.copy()
    for name in ("xpkm", "openspec-knowledge-bridge"):
        folder = SETUP / "skills" / name
        if not (folder / "SKILL.md").is_file():
            if name == "xpkm" or args.with_openspec:
                raise ValueError(f"Missing {folder / 'SKILL.md'}")
            continue
        targets = [vault / "setup/skills" / name] if vault and vault != ROOT else []
        if name == "xpkm" or args.with_openspec:
            targets.extend(home / "skills" / name for home in skill_roots)
        if not targets and not deduplicate:
            continue
        kit = {}
        for file in files(folder, (".md", ".py", ".yaml", ".yml", ".json", ".sh", ".ps1")):
            rel = file.relative_to(folder)
            kit[rel] = checked(ROOT, file, source_policy).read_bytes()
            for destination in dict.fromkeys(targets):
                if destination / rel != file:
                    plan.add(destination / rel, kit[rel], kind="tool")
        if deduplicate:
            retire_duplicate_skills(plan, name, kit, baseline, skill_roots, active)

    if deduplicate and not args.skip_rules and not args.overwrite_tools:
        stage_instructions(plan, active)

    install_roles = args.with_agents and "codex" in active
    if args.with_agents and not install_roles:
        print("  SKIP Codex roles: client profile not found or unsafe")
    for role in ("collector", "curator", "maintainer"):
        file = SETUP / "agents" / f"xpkm-{role}.toml"
        if not file.is_file():
            if install_roles:
                raise ValueError(f"Missing {file}")
            continue
        if vault and vault != ROOT:
            copy(file, vault / "setup/agents" / file.name)
        if install_roles:
            copy(file, CODEX / "agents" / file.name)


OFFLINE_FRONTENDS = {
    "xpkm": ("themes/XPKM", ("manifest.json", "theme.css")),
    "xpkm-suite": ("plugins/xpkm-suite", ("manifest.json", "main.js", "styles.css")),
}


def stage_frontend_mirror(plan: Plan, component, files, *, adopt_untracked=False):
    """Update only existing offline kits. Never mirror workspace or plugin settings."""
    relative, names = OFFLINE_FRONTENDS[component]
    folder = "setup/obsidian/" + relative
    if any(is_rel_path_blocked(f"{folder}/{name}", plan.blocked) for name in names):
        return
    mirror = plan.target(plan.vault / folder)
    if not mirror.is_dir():
        return
    if __package__:
        from . import github_install
    else:
        import github_install
    current = plan.target(mirror / "manifest.json")
    incoming = github_install.manifest_version(component, files["manifest.json"])
    if current.is_file():
        previous = github_install.manifest_version(component, current.read_bytes())
        github_install.check_upgrade(component, previous, incoming)
    for name in names:
        plan.add(mirror / name, files[name], kind="tool", adopt_untracked=adopt_untracked)


def stage_obsidian(plan: Plan):
    """Let the platform installer merge known JSON in isolation. Never import a workspace or plugin data."""
    vault = plan.vault
    suffix = ".ps1" if os.name == "nt" else ".sh"
    script = next((d / ("install-obsidian" + suffix) for d in (HERE, SETUP / "obsidian")
                   if (d / ("install-obsidian" + suffix)).is_file()), None)
    if not script:
        raise ValueError("Obsidian frontend assets are not in this kit. "
                         "Use --github --components personal with --vault, or run --install-obsidian from a checkout or demo.")
    checked(ROOT, script, load_xpkm_context(cli_vault=ROOT, skip_model_profile=True).blocked_prefixes if is_vault(ROOT) else [])
    configs = ("app.json", "core-plugins.json", "appearance.json", "community-plugins.json", "templates.json")
    destination = vault / ".obsidian"
    with tempfile.TemporaryDirectory(prefix="xpkm-frontend-") as tmp:
        obs = Path(tmp) / ".obsidian"
        obs.mkdir()
        (Path(tmp) / "@templates").mkdir()
        previous = {}
        for name in configs:
            current = plan.target(destination / name)
            previous[name] = current.read_bytes() if current.is_file() else None
            if previous[name] is not None:
                (obs / name).write_bytes(previous[name])
        command = (["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script), "-VaultPath", tmp]
                   if os.name == "nt" else ["bash", str(script), "--vault", tmp])
        subprocess.run(command, check=True, stdout=subprocess.PIPE)
        for name in configs:
            current = destination / name
            if previous[name] != (current.read_bytes() if current.is_file() else None):
                raise ValueError(f"Preferences changed while merging {current}. Retry after Obsidian has finished saving.")
            plan.add(current, (obs / name).read_bytes(), kind="merged")
        for glob in ("plugins/xpkm-suite/main.js", "plugins/xpkm-suite/manifest.json", "plugins/xpkm-suite/styles.css",
                     "themes/XPKM/theme.css", "themes/XPKM/manifest.json", "fonts/*.woff2", "snippets/*.css"):
            for file in obs.glob(glob):
                plan.add(destination / file.relative_to(obs), file.read_bytes(), kind="frontend")
        for component, (relative, names) in OFFLINE_FRONTENDS.items():
            source = obs / relative
            if source.is_dir() and any(source.iterdir()):
                stage_frontend_mirror(plan, component, {name: (source / name).read_bytes() for name in names})


def run_cli(vault: Path, *args):
    subprocess.run([sys.executable, "-B", str(TOOLS / "xpkm.py"), *args, "--vault", str(vault)], check=True)


def main() -> int:
    args = arguments()
    if args.github:
        if __package__:
            from . import github_install
        else:
            import github_install
        return github_install.install(args, sys.modules[__name__])
    if args.install_obsidian and (SETUP / "obsidian-base").is_dir() and not (ROOT / "themes/xpkm/theme.css").is_file():
        raise ValueError("The standalone Setup ZIP does not bundle the theme or plugin. "
                         "Replace --install-obsidian with --github --components personal and specify --vault.")
    vault = Path(args.vault) if args.vault else ROOT if is_vault(ROOT) else None
    if vault:
        vault = vault.expanduser().resolve()
        if vault == ROOT and (ROOT / "engine/xpkm").is_dir():
            raise ValueError("The source checkout cannot be the target vault. Use --vault demo or specify a separate directory.")
        if not args.init and not is_vault(vault):
            raise ValueError(f"Expected @config/config.yaml at {vault}. Use --vault <path> --init for a new vault.")
    elif args.install_obsidian or args.skip_user or args.syncthing:
        raise ValueError("No vault found. Specify --vault <path>.")
    initialize = args.init and not is_vault(vault)
    print(f"[XPKM] {'Preview' if args.dry_run else 'Install'} | {vault or 'user tools only'}")
    plan = Plan(vault, args.overwrite, args.overwrite_tools)
    stage_ignores(plan, args.syncthing)
    configure_models(plan, args)
    distribute(plan, args)
    if args.install_obsidian:
        stage_obsidian(plan)
    persist = bool(vault and not args.skip_persist and not args.skip_user and not args.overwrite_tools)
    if plan.hashes:
        plan.add(plan.state, encoded(plan.hashes), kind="merged")
    if persist:
        plan.add(HOME / ".config/xpkm/root", (str(vault) + "\n").encode(), kind="merged")
        print(f"  DEFAULT ~/.config/xpkm/root -> {vault}")
    if initialize:
        print(f"  INIT {vault}")
    if vault:
        print("  LOCAL navigation --apply + index --incremental --no-embed")
    for path, (old, new) in plan.changes.items():
        print(f"  {'RETIRE' if new is None else 'ADD' if old is None else 'UPDATE'} {path}")
    for path in plan.conflicts:
        print(f"  CONFLICT {path}", file=sys.stderr)
    print(f"[XPKM] {len(plan.changes)} file change(s), {len(plan.conflicts)} conflict(s)")
    if args.dry_run:
        return 0
    if plan.conflicts:
        raise ValueError("No changes applied. Review conflicts. Use --overwrite-tools for tools only or --overwrite for all kit files.")
    plan.apply(init=initialize, refresh=bool(vault))
    if vault:
        print("[XPKM] Exclude @local/, _local/, @INDEX.md and /Home.md on every device. "
              "Use setup/syncthing.stignore as a reference. Git ignores do not untrack existing files.")
        python = "python" if os.name == "nt" else "python3"
        print(f'[XPKM] Offline: {python} -B "{vault / "setup/tools/xpkm/xpkm.py"}" --vault "{vault}" query "XPKM" --mode tree')
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (XpkmError, OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"[XPKM] {error}", file=sys.stderr)
        sys.exit(getattr(error, "exit_code", getattr(error, "returncode", 2)))
