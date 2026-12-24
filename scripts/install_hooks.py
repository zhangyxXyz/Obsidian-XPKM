#!/usr/bin/env python3
"""Install Git post-merge and post-checkout hooks to auto-assemble demo/ on pull."""

from __future__ import annotations

import argparse
import stat
from pathlib import Path

from versions import repo_root

HOOK_MARKER = "# obsidian-xpkm-auto-assemble"
HOOK_BODY = f"""#!/bin/sh
{HOOK_MARKER}
if [ "${{XPKM_SKIP_AUTO_ASSEMBLE:-0}}" = "1" ]; then
  exit 0
fi

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null)"
if [ -z "$REPO_ROOT" ] || [ ! -f "$REPO_ROOT/scripts/assemble_demo.py" ]; then
  exit 0
fi

PYTHON_BIN="python3"
if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  PYTHON_BIN="python"
fi

if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "[Obsidian-XPKM] Warning: python not found; skipping automatic demo/ assembly." >&2
  exit 0
fi

echo "[Obsidian-XPKM] Auto-assembling latest theme, plugin & engine builds into demo/..."
"$PYTHON_BIN" "$REPO_ROOT/scripts/assemble_demo.py" --skip-install || {{
  echo "[Obsidian-XPKM] Auto-assembly failed (run 'python scripts/assemble_demo.py' manually)." >&2
  exit 0
}}
"""


def install_hooks(root: Path, force: bool = False) -> list[Path]:
    hooks_dir = root / ".git" / "hooks"
    if not hooks_dir.is_dir():
        raise FileNotFoundError(f"Git hooks directory not found: {hooks_dir}")
    installed: list[Path] = []
    for name in ("post-merge", "post-checkout"):
        hook_path = hooks_dir / name
        if hook_path.exists() and not force:
            existing = hook_path.read_text(encoding="utf-8", errors="ignore")
            if HOOK_MARKER not in existing:
                raise FileExistsError(f"Refusing to overwrite custom hook {hook_path} (use --force)")
        hook_path.write_text(HOOK_BODY, encoding="utf-8", newline="\n")
        try:
            mode = hook_path.stat().st_mode
            hook_path.chmod(mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        except OSError:
            pass
        installed.append(hook_path)
    return installed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="Overwrite existing hooks")
    args = parser.parse_args()
    paths = install_hooks(repo_root(), force=args.force)
    for p in paths:
        print(f"Installed hook: {p}")


if __name__ == "__main__":
    main()
