"""Plan verified GitHub component updates. Never run a downloaded installer."""

from __future__ import annotations

import json
import re
import sys
import tempfile
from pathlib import Path

if __package__:
    from . import github_assets
else:
    import github_assets


DEMO = "xpkm-demo"
FRONTEND = {
    "xpkm": (".obsidian/themes/XPKM", {"theme.css", "manifest.json", "screenshot.png"}),
    "xpkm-suite": (".obsidian/plugins/xpkm-suite", {"main.js", "manifest.json", "styles.css"}),
}
ENGINE = "setup/tools/xpkm"
BASE_ASSETS = {
    "fonts/LICENSES.md",
    "fonts/0xProtoNerdFontMono-Regular.woff2",
    "fonts/0xProtoNerdFontMono-Bold.woff2",
    "fonts/0xProtoNerdFontMono-Italic.woff2",
    "fonts/GenSenMaruGothicTW-Regular.woff2",
    "fonts/GenSenMaruGothicTW-Bold.woff2",
    "fonts/GenSenMaruGothicTW-Medium.woff2",
    "snippets/awesome-brain-manager.css",
}


def destinations(args, kit):
    requested = args.components.strip().lower()
    if requested in ("all", "personal"):
        components = [c for c in github_assets.COMPONENTS if requested == "all" or c != DEMO]
    else:
        components = list(dict.fromkeys(part.strip() for part in requested.split(",")))
        if set(components).difference(github_assets.COMPONENTS):
            raise ValueError("Unknown component. Choose personal, all or " + ", ".join(github_assets.COMPONENTS))

    def directory(value):
        path = Path(value).expanduser().absolute()
        if kit.is_reparse_or_symlink(path):
            raise ValueError(f"Refusing linked destination {path}")
        path = path.resolve()
        if path == path.parent or (path == kit.ROOT and (path / "engine/xpkm").is_dir()):
            raise ValueError("Choose a vault outside the source checkout root and filesystem root")
        if path.exists() and not path.is_dir():
            raise ValueError(f"Expected a directory at {path}")
        return path

    vault = directory(args.vault)
    if DEMO in components and len(components) > 1:
        if not args.demo_dir or not args.demo_dir.strip():
            raise ValueError("Combining xpkm-demo with other components requires a separate --demo-dir")
        demo = directory(args.demo_dir)
        if demo.is_relative_to(vault) or vault.is_relative_to(demo):
            raise ValueError("--demo-dir and --vault must be separate, non-nested directories")
        return {vault: [c for c in components if c != DEMO], demo: [DEMO]}
    if args.demo_dir is not None:
        raise ValueError("Use --demo-dir only when combining xpkm-demo with other components")
    return {vault: components}


def version(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", value):
        raise ValueError("Invalid component version")
    return tuple(map(int, value.split(".")))


def check_upgrade(component, current, incoming):
    if version(current) > version(incoming):
        raise ValueError(f"Refusing downgrade of {component} from {current} to {incoming}")


def manifest_version(component, data):
    manifest = json.loads(data)
    field, expected = ("name", "XPKM") if component == "xpkm" else ("id", component)
    if not isinstance(manifest, dict) or manifest.get(field) != expected:
        raise ValueError(f"Unexpected manifest for {component}")
    value = manifest.get("version")
    version(value)
    return value


def engine_version(data):
    match = re.search(rb"""(?m)^__version__\s*=\s*["']([\d.]+)["']""", data)
    if not match:
        raise ValueError("Missing XPKM engine version")
    return match[1].decode()


def verify_runtime(plan, component, files, expected=None):
    """Also protect versions installed outside this installer, e.g. through Obsidian."""
    if component in FRONTEND:
        folder, required = FRONTEND[component]
        marker = "manifest.json"
        if not (required - {"screenshot.png"}) <= files.keys():
            raise ValueError(f"Incomplete {component} archive")
        def read(data):
            return manifest_version(component, data)
    else:
        folder, marker = ENGINE, "xpkm_core/__init__.py"
        if not {marker, "xpkm.py", "mcp_server.py", "xpkm_core/config.py"} <= files.keys():
            raise ValueError("Incomplete XPKM engine archive")
        read = engine_version
    incoming = read(files[marker])
    version(incoming)
    if expected is not None and incoming != expected:
        raise ValueError(f"Version mismatch for {component}")
    current = plan.target(plan.vault / folder / marker)
    if current.is_file():
        check_upgrade(component, read(current.read_bytes()), incoming)


def engine_file(name):
    return name in ("xpkm.py", "mcp_server.py") or re.fullmatch(r"xpkm_core/[\w/]+\.py", name)


def setup_files(plan, files, kit):
    # Keep private installer dependencies separate from the independently selected CLI.
    runtime = {k.removeprefix("engine/xpkm/"): v for k, v in files.items() if k.startswith("engine/xpkm/")}
    if not {"xpkm.py", "mcp_server.py", "xpkm_core/config.py", "xpkm_core/__init__.py"} <= runtime.keys() or any(
            "setup/installers/" + name not in files for name in kit.SCRIPTS):
        raise ValueError("Incomplete XPKM Setup archive")
    launchers = [d for d in ("setup", "setup/installers")
                 if any(plan.target(plan.vault / d / n).is_file() for n in kit.SCRIPTS)]
    for folder in launchers or ["setup/installers"]:
        for name in kit.SCRIPTS:
            yield f"{folder}/{name}", files["setup/installers/" + name], "tool"
        for name, data in runtime.items():
            if engine_file(name):
                yield f"{folder}/runtime/{name}", data, "tool"
    for name, data in files.items():
        if name == "setup/" + kit.SYNC_TEMPLATE:
            yield name, data, "content"
        elif name.startswith(("setup/skills/", "setup/agents/")):
            yield name, data, "tool"
        elif name.startswith("setup/guides/") and name.removeprefix("setup/guides/") in kit.GUIDES:
            yield "setup/" + Path(name).name, data, "content"
        elif name.startswith("setup/templates/") and name.removeprefix("setup/templates/") in kit.TEMPLATES:
            yield "@" + name.removeprefix("setup/"), data, "seed"
        elif name.startswith("setup/obsidian-base/") and name.removeprefix("setup/obsidian-base/") in BASE_ASSETS:
            yield ".obsidian/" + name.removeprefix("setup/obsidian-base/"), data, "seed"


def demo_files(plan, files):
    if "@config/config.yaml" not in files:
        raise ValueError("Incomplete XPKM demo archive")
    tools = set()
    for component, (folder, required) in FRONTEND.items():
        subset = {k.removeprefix(folder + "/"): v for k, v in files.items() if k.startswith(folder + "/")}
        verify_runtime(plan, component, subset)
        tools.update(f"{folder}/{name}" for name in required)
    verify_runtime(plan, "xpkm-engine", {k.removeprefix(ENGINE + "/"): v for k, v in files.items()
                                         if k.startswith(ENGINE + "/")})
    for name, data in files.items():
        key = name.casefold()
        if name == "Home.md" or Path(name).name == "@INDEX.md":
            continue  # Always derive the destination's local views after installation.
        if key in {".stignore", ".gitignore"}:
            continue  # Device policy belongs to the destination, never the Demo.
        if ((key.startswith("@local/") and name != "@local/config.company-demo.yaml")
                or key.startswith(("@example/custom/", ".git/", ".obsidian/workspace."))):
            raise ValueError(f"Unexpected demo path: {name}")
        if name in tools or name.startswith(("setup/tools/xpkm/", "setup/installers/", "setup/skills/", "setup/agents/")):
            kind = "tool"
        elif name.startswith((".obsidian/", "@config/", "@local/", "@templates/")):
            kind = "seed"
        else:
            kind = "content"
        yield name, data, kind


def mapped_files(plan, asset, files, kit):
    component = asset.component
    if component in FRONTEND:
        folder, allowed = FRONTEND[component]
        verify_runtime(plan, component, files, asset.version)
        for name in sorted(allowed.intersection(files)):
            yield f"{folder}/{name}", files[name], "tool"
    elif component == "xpkm-engine":
        verify_runtime(plan, component, files, asset.version)
        for name, data in files.items():
            if engine_file(name):
                yield f"{ENGINE}/{name}", data, "tool"
    elif component == "xpkm-setup":
        yield from setup_files(plan, files, kit)
    elif component == DEMO:
        yield from demo_files(plan, files)
    else:
        raise ValueError("Unexpected release component")


def scaffold(plan, kit):
    # Generate defaults in isolation with the running kit, before installing any new code.
    from xpkm_core.ops import run_init
    with tempfile.TemporaryDirectory(prefix="xpkm-init-") as tmp:
        source = Path(tmp)
        for name in ("@local/config.yaml", "@config/config.yaml"):
            path = plan.target(plan.vault / name)
            if path.is_file():
                (source / name).parent.mkdir()
                (source / name).write_bytes(path.read_bytes())
        run_init(source)
        for file in sorted(source.rglob("*")):
            if not file.is_file():
                continue
            rel = file.relative_to(source)
            if kit.is_rel_path_blocked(rel.as_posix(), plan.blocked):
                continue
            target = plan.target(plan.vault / rel)
            # Keep empty domains created by the local run_init scaffold.
            if target.name == "@INDEX.md" and plan.target(target.with_name("INDEX.md")).exists():
                continue
            if not target.exists() and target not in plan.changes:
                plan.add(target, file.read_bytes(), kind="merged")


def install(args, kit):
    plans = []
    for vault, components in destinations(args, kit).items():
        if DEMO in components and any((parent / ".obsidian").exists() or (parent / "@config/config.yaml").exists()
                                      for parent in vault.parents):
            raise ValueError("xpkm-demo must be outside any existing Obsidian or XPKM vault")
        plan = kit.Plan(vault, False, False)
        state = plan.target(plan.base / "github-components.json")
        versions = json.loads(state.read_bytes()) if state.exists() else {}
        if not isinstance(versions, dict):
            raise ValueError(f"Invalid component state {state}")
        if DEMO in components:
            if vault.exists() and any(vault.iterdir()) and DEMO not in versions:
                raise ValueError("xpkm-demo requires an empty directory or a previously installed GitHub demo")
        plan.refresh = (args.init or DEMO in components or
                        (kit.is_vault(vault) and bool({"xpkm-engine", "xpkm-setup"}.intersection(components))))
        if plan.refresh or args.syncthing:
            kit.stage_ignores(plan, args.syncthing)
        plans.append((plan, components, state, versions))

    assets = github_assets.resolve([c for _, components, _, _ in plans for c in components])
    for plan, components, state, versions in plans:
        for component in components:
            asset = assets[component]
            version(asset.version)
            if component in versions:
                check_upgrade(component, versions[component], asset.version)
            print(f"[XPKM] {component} {asset.version} ({asset.tag}) -> {plan.vault}")
            files = github_assets.download(asset)
            for name, data, kind in mapped_files(plan, asset, files, kit):
                path = kit.checked(plan.vault, plan.vault / name, plan.blocked)
                if kind == "seed":
                    if not path.exists():
                        plan.add(path, data, kind="merged")
                    continue
                # Explicit migration applies only to legacy, untracked tool files.
                plan.add(path, data, kind=kind, adopt_untracked=args.overwrite_tools)
            if component in FRONTEND:
                kit.stage_frontend_mirror(plan, component, files, adopt_untracked=args.overwrite_tools)
            versions[component] = asset.version
        if args.init and DEMO not in components and not kit.is_vault(plan.vault):
            scaffold(plan, kit)
        if plan.refresh:
            print("  LOCAL navigation --apply + index --incremental --no-embed")
        plan.add(state, kit.encoded(versions), kind="merged")
        plan.add(plan.state, kit.encoded(plan.hashes), kind="merged")
        for path, (old, new) in plan.changes.items():
            print(f"  {'RETIRE' if new is None else 'ADD' if old is None else 'UPDATE'} {path}")
        for path in plan.conflicts:
            print(f"  CONFLICT {path}", file=sys.stderr)
        print(f"[XPKM] {len(plan.changes)} file change(s), {len(plan.conflicts)} conflict(s)")

    if any(plan.conflicts for plan, *_ in plans):
        raise ValueError("No changes applied. Review modified files. --overwrite-tools only adopts untracked code after backup.")
    if args.dry_run:
        return 0
    completed = []
    try:
        with kit.trusted_runtime([plan for plan, *_ in plans]) as runtime:
            for plan, *_ in plans:
                plan.apply()
                completed.append(plan)
                for path, (_, expected) in plan.changes.items():
                    target = plan.target(path)
                    if (target.read_bytes() if target.exists() else None) != expected:
                        raise ValueError(f"Verification failed after writing {path}")
            for plan in completed:
                if plan.refresh:
                    kit.refresh_local(plan.vault, runtime)
    except (Exception, KeyboardInterrupt):
        for plan in reversed(completed):
            plan.rollback(plan.changes)
        raise
    return 0
