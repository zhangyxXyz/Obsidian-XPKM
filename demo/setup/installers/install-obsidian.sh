#!/usr/bin/env bash
# ==============================================================================
# XPKM Obsidian Frontend Installer (macOS / Linux / Git Bash)
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VAULT_PATH=""
INSTALL_COMMUNITY=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vault|-v)
      if [[ $# -lt 2 || -z "${2:-}" || "${2:-}" == -* ]]; then
        echo "Error: --vault requires a non-empty directory path." >&2
        exit 2
      fi
      VAULT_PATH="$2"
      shift 2
      ;;
    --install-community)
      INSTALL_COMMUNITY=1
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--vault <vault-path>] [--install-community]"
      exit 0
      ;;
    *)
      if [[ -z "$VAULT_PATH" && "$1" != -* ]]; then
        VAULT_PATH="$1"
        shift
      else
        echo "Unknown argument: $1" >&2
        exit 2
      fi
      ;;
  esac
done

if [[ -z "$VAULT_PATH" ]]; then
  PARENT1="$(dirname "$SCRIPT_DIR")"
  PARENT2="$(dirname "$PARENT1")"
  if [[ "$(basename "$SCRIPT_DIR")" == "obsidian" && "$(basename "$PARENT1")" == "setup" ]]; then
    VAULT_PATH="$PARENT2"
  else
    echo "Error: Please pass --vault <path-to-obsidian-vault> (or run from <vault>/setup/obsidian/)." >&2
    exit 2
  fi
fi

# 1. Pre-flight check: Python 3 & built plugin artifacts BEFORE writing any files
PYTHON_BIN=""
if command -v python3 >/dev/null 2>&1; then
  PYTHON_BIN="python3"
elif command -v python >/dev/null 2>&1; then
  PYTHON_BIN="python"
else
  echo "Error: Python 3 is required to validate and merge .obsidian JSON configs." >&2
  exit 2
fi

ASSETS="$SCRIPT_DIR"
BASE_ROOT="$SCRIPT_DIR"
THEME_SRC="$ASSETS/themes/XPKM"
TEMPLATES_SRC="$SCRIPT_DIR/templates"
if [[ "$(basename "$SCRIPT_DIR")" == "installers" ]]; then
  BASE_ROOT="$(dirname "$SCRIPT_DIR")"
  ROOT="$(dirname "$BASE_ROOT")"
  if [[ -d "$BASE_ROOT/obsidian-base" ]]; then
    ASSETS="$ROOT"
    THEME_SRC="$ROOT/themes/xpkm"
    TEMPLATES_SRC="$BASE_ROOT/templates"
    if [[ ! -f "$ASSETS/plugins/xpkm-suite/main.js" ]]; then ASSETS="$ROOT/demo/.obsidian"; fi
  else
    ASSETS="$ROOT/.obsidian"
    THEME_SRC="$ASSETS/themes/XPKM"
    TEMPLATES_SRC="$ROOT/@templates"
  fi
fi
for f in manifest.json main.js styles.css; do
  SRC="$ASSETS/plugins/xpkm-suite/$f"
  if [[ ! -f "$SRC" ]]; then
    echo "Error: Missing built plugin artifact: $SRC (run 'npm run build' first)" >&2
    exit 1
  fi
done

mkdir -p "$VAULT_PATH"
VAULT_ROOT="$(cd "$VAULT_PATH" && pwd)"
OBS_DIR="$VAULT_ROOT/.obsidian"

# 2. Pre-validate any existing .obsidian JSON files so corrupt user configs are never silently overwritten
"$PYTHON_BIN" - "$OBS_DIR" <<'PY'
import json, os, sys
obs_dir = sys.argv[1]
checks = {
    "app.json": (dict,),
    "core-plugins.json": (dict, list),
    "appearance.json": (dict,),
    "templates.json": (dict,),
    "community-plugins.json": (list,),
}
for name, allowed_types in checks.items():
    p = os.path.join(obs_dir, name)
    if os.path.isfile(p):
        with open(p, "r", encoding="utf-8-sig") as fh:
            raw = fh.read().strip()
        if raw:
            data = json.loads(raw)
            if not isinstance(data, allowed_types):
                raise SystemExit(f"Invalid JSON top-level type in {p}")
            if isinstance(data, list) and not all(isinstance(x, str) and x.strip() for x in data):
                raise SystemExit(f"Expected non-empty string elements in JSON array {p}")
PY

echo "==> Initializing XPKM Obsidian frontend in: $VAULT_ROOT"

mkdir -p \
  "$OBS_DIR/themes/XPKM" \
  "$OBS_DIR/plugins/xpkm-suite" \
  "$VAULT_ROOT/@attachments" \
  "$VAULT_ROOT/@local"

# 3. Copy Theme `XPKM`
if [[ -d "$THEME_SRC" && ! "$THEME_SRC" -ef "$OBS_DIR/themes/XPKM" ]]; then
  for f in manifest.json theme.css screenshot.png; do
    if [[ -f "$THEME_SRC/$f" ]]; then
      cp -f "$THEME_SRC/$f" "$OBS_DIR/themes/XPKM/$f"
    fi
  done
  echo "  [+] Installed XPKM theme -> .obsidian/themes/XPKM/"
fi

# 4. Copy Plugin `xpkm-suite`
for f in manifest.json main.js styles.css; do
  if [[ ! "$ASSETS/plugins/xpkm-suite/$f" -ef "$OBS_DIR/plugins/xpkm-suite/$f" ]]; then
    cp -f "$ASSETS/plugins/xpkm-suite/$f" "$OBS_DIR/plugins/xpkm-suite/$f"
  fi
done
echo "  [+] Installed XPKM Suite plugin -> .obsidian/plugins/xpkm-suite/"

# 4.5 Copy bundled `.woff2` vault fonts (`obsidian-base/fonts/*.woff2` -> `.obsidian/fonts/`)
FONTS_SRC="$BASE_ROOT/obsidian-base/fonts"
if [[ ! -d "$FONTS_SRC" ]]; then FONTS_SRC="$ASSETS/fonts"; fi
if [[ -d "$FONTS_SRC" && ! "$FONTS_SRC" -ef "$OBS_DIR/fonts" ]]; then
  shopt -s nullglob
  WOFF2_FILES=("$FONTS_SRC/"*.woff2)
  shopt -u nullglob
  if [[ ${#WOFF2_FILES[@]} -gt 0 ]]; then
    mkdir -p "$OBS_DIR/fonts"
    for ff in "${WOFF2_FILES[@]}"; do
      cp -f "$ff" "$OBS_DIR/fonts/$(basename "$ff")"
    done
    echo "  [+] Installed ${#WOFF2_FILES[@]} bundled vault fonts -> .obsidian/fonts/"
  fi
fi

# 5. Optional download of the 2 clean community plugins
if [[ "$INSTALL_COMMUNITY" -eq 1 ]] && command -v curl >/dev/null 2>&1; then
  download_plugin() {
    local id="$1"
    local repo="$2"
    local dst="$OBS_DIR/plugins/$id"
    local stage="$OBS_DIR/plugins/.tmp-$id-$$"
    rm -rf "$stage"
    mkdir -p "$stage"
    echo "  [*] Fetching latest release for $id ($repo)..."
    local base="https://github.com/$repo/releases/latest/download"
    if curl -fsSL "$base/manifest.json" -o "$stage/manifest.json" && \
       curl -fsSL "$base/main.js" -o "$stage/main.js" && \
       [[ -s "$stage/manifest.json" && -s "$stage/main.js" ]]; then
      curl -fsSL "$base/styles.css" -o "$stage/styles.css" 2>/dev/null || rm -f "$stage/styles.css"
      mkdir -p "$dst"
      for af in manifest.json main.js styles.css; do
        if [[ -f "$stage/$af" ]]; then mv -f "$stage/$af" "$dst/$af"; fi
      done
      echo "  [+] Installed community plugin: $id"
    else
      echo "  [!] Warning: Could not download $id from GitHub; install via Obsidian UI if needed." >&2
    fi
    rm -rf "$stage"
  }
  download_plugin "obsidian-style-settings" "mgmeyers/obsidian-style-settings"
  download_plugin "dataview" "blacksmithgu/obsidian-dataview"
fi

# 6. Atomically merge & write mandatory JSON baselines
"$PYTHON_BIN" - "$BASE_ROOT" "$VAULT_ROOT" "$TEMPLATES_SRC" "$ASSETS" <<'PY'
import json, os, sys

script_dir, vault_root = sys.argv[1], sys.argv[2]
obs_dir = os.path.join(vault_root, ".obsidian")

def load_json(path, default):
    if os.path.isfile(path):
        with open(path, "r", encoding="utf-8-sig") as fh:
            raw = fh.read().strip()
        if raw:
            return json.loads(raw)
    return default

def save_json_atomic(path, data):
    tmp_path = path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    os.replace(tmp_path, path)

# app.json baseline
base_app = load_json(os.path.join(script_dir, "obsidian-base", "app.json"), {})
app_cfg = {**base_app, **load_json(os.path.join(obs_dir, "app.json"), {})}
app_cfg["useMarkdownLinks"] = True
app_cfg["newLinkFormat"] = "relative"
app_cfg["alwaysUpdateLinks"] = True
app_cfg["attachmentFolderPath"] = "@attachments"
app_cfg["showFrontmatter"] = False
app_cfg["showInlineTitle"] = False
app_cfg.setdefault("propertiesInDocument", "visible")
save_json_atomic(os.path.join(obs_dir, "app.json"), app_cfg)

# core-plugins.json baseline
mandatory_core = [
    "file-explorer", "global-search", "switcher", "graph", "backlink",
    "canvas", "outgoing-link", "tag-pane", "bases", "properties",
    "page-preview", "templates", "note-composer",
    "command-palette", "editor-status", "bookmarks", "outline",
    "word-count", "file-recovery", "workspaces"
]
existing_core = load_json(os.path.join(obs_dir, "core-plugins.json"), None)
if existing_core is None:
    existing_core = load_json(os.path.join(script_dir, "obsidian-base", "core-plugins.json"), {})

if isinstance(existing_core, list):
    merged_list = list(existing_core)
    for item in mandatory_core:
        if item not in merged_list:
            merged_list.append(item)
    save_json_atomic(os.path.join(obs_dir, "core-plugins.json"), merged_list)
else:
    core_map = dict(existing_core) if isinstance(existing_core, dict) else {}
    for item in mandatory_core:
        core_map[item] = True
    save_json_atomic(os.path.join(obs_dir, "core-plugins.json"), core_map)

# Copy standalone CSS snippets (`obsidian-base/snippets/*.css`) & configure `appearance.json`
import glob, shutil
snippets_src = os.path.join(script_dir, "obsidian-base", "snippets")
snippets_dst = os.path.join(obs_dir, "snippets")
if os.path.isdir(snippets_src):
    os.makedirs(snippets_dst, exist_ok=True)
    for sf in glob.glob(os.path.join(snippets_src, "*.css")):
        shutil.copy2(sf, os.path.join(snippets_dst, os.path.basename(sf)))
else:
    bundled = os.path.join(sys.argv[4], "snippets", "awesome-brain-manager.css")
    if os.path.isfile(bundled) and not os.path.samefile(sys.argv[4], obs_dir):
        os.makedirs(snippets_dst, exist_ok=True)
        shutil.copy2(bundled, snippets_dst)

appearance = load_json(os.path.join(obs_dir, "appearance.json"), {})
if os.path.isfile(os.path.join(obs_dir, "themes", "XPKM", "theme.css")):
    appearance["cssTheme"] = "XPKM"
appearance.setdefault("theme", "obsidian")
if os.path.isfile(os.path.join(snippets_dst, "awesome-brain-manager.css")):
    enabled_snips = list(appearance.get("enabledCssSnippets") or [])
    if "awesome-brain-manager" not in enabled_snips:
        enabled_snips.append("awesome-brain-manager")
    appearance["enabledCssSnippets"] = enabled_snips
save_json_atomic(os.path.join(obs_dir, "appearance.json"), appearance)

# Seed @templates/ & configure templates.json
import shutil
src_tpl_dir = sys.argv[3]
dst_tpl_dir = os.path.join(vault_root, "@templates")
if os.path.isdir(src_tpl_dir) and not os.path.exists(dst_tpl_dir):
    shutil.copytree(src_tpl_dir, dst_tpl_dir)
tpl_cfg = load_json(os.path.join(obs_dir, "templates.json"), {})
if os.path.isdir(dst_tpl_dir):
    tpl_cfg["folder"] = "@templates"
elif os.path.isdir(os.path.join(vault_root, "@template")):
    tpl_cfg["folder"] = "@template"
elif os.path.isdir(os.path.join(vault_root, "setup", "obsidian", "templates")):
    tpl_cfg["folder"] = "setup/obsidian/templates"
elif os.path.isdir(os.path.join(vault_root, "templates")):
    tpl_cfg["folder"] = "templates"
tpl_cfg["dateFormat"] = "YYYY-MM-DD"
tpl_cfg["timeFormat"] = "HH:mm:ss"
save_json_atomic(os.path.join(obs_dir, "templates.json"), tpl_cfg)

# Pre-seed dataview/data.json from obsidian-base if missing
base_dv = os.path.join(script_dir, "obsidian-base", "plugins", "dataview", "data.json")
dst_dv = os.path.join(obs_dir, "plugins", "dataview", "data.json")
if os.path.isfile(base_dv) and not os.path.isfile(dst_dv):
    os.makedirs(os.path.dirname(dst_dv), exist_ok=True)
    save_json_atomic(dst_dv, load_json(base_dv, {}))

# community-plugins.json
comm = list(load_json(os.path.join(obs_dir, "community-plugins.json"), []))
if "xpkm-suite" not in comm:
    comm.append("xpkm-suite")
for cid in ("obsidian-style-settings", "dataview"):
    if os.path.isfile(os.path.join(obs_dir, "plugins", cid, "main.js")) and cid not in comm:
        comm.append(cid)
save_json_atomic(os.path.join(obs_dir, "community-plugins.json"), comm)

fonts_dir = os.path.normcase(os.path.join(obs_dir, "fonts") + os.sep)
core_bytes = 0
font_bytes = 0
font_count = 0
conflicts = 0
for root, _dirs, files in os.walk(obs_dir):
    for fn in files:
        full = os.path.join(root, fn)
        sz = os.path.getsize(full)
        if "sync-conflict" in fn:
            conflicts += 1
        if os.path.normcase(full).startswith(fonts_dir):
            font_bytes += sz
            font_count += 1
        else:
            core_bytes += sz

print("  [+] Enforced app.json, core-plugins.json, appearance.json, and community-plugins.json")
print("")
print("==> XPKM Obsidian Setup Complete!")
print(f"    .obsidian core size  : {core_bytes / (1024 * 1024):.2f} MB (target < 2.50 MB)")
print(f"    .obsidian/fonts size : {font_bytes / (1024 * 1024):.2f} MB ({font_count} bundled .woff2 files)")
print(f"    sync-conflict files  : {conflicts}")
print(f"    enabled plugins      : {', '.join(comm)}")
PY
