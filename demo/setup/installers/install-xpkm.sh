#!/usr/bin/env bash
# XPKM Cross-Platform Installer & Bootstrapper for macOS / Linux.
# Distributes `skills/xpkm/` to `~/.agents/skills/xpkm`, `agents/xpkm-*.toml` to `${CODEX_HOME:-~/.codex}/agents`,
# runs `xpkm.py init` & deploys `<vault>/setup/tools/xpkm/` (without `__pycache__`) FIRST, persists `~/.config/xpkm/root`,
# and supports optional `--install-obsidian` chaining for FnOS Mode A.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VAULT_ROOT="${XPKM_ROOT:-}"
INIT_VAULT=0
SKIP_PERSIST=0
INSTALL_OBSIDIAN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vault)
      VAULT_ROOT="$2"
      shift 2
      ;;
    --init)
      INIT_VAULT=1
      shift
      ;;
    --skip-persist)
      SKIP_PERSIST=1
      shift
      ;;
    --install-obsidian)
      INSTALL_OBSIDIAN=1
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--vault <path>] [--init] [--skip-persist] [--install-obsidian]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

SKILL_SRC="${SCRIPT_DIR}/skills/xpkm"
AGENTS_SRC="${SCRIPT_DIR}/agents"

if [[ ! -d "${SKILL_SRC}" ]]; then
  echo "[XPKM] Error: skills/xpkm not found at ${SKILL_SRC}" >&2
  exit 2
fi

resolve_source_tools_dir() {
  if [[ -f "${SCRIPT_DIR}/tools/xpkm/xpkm.py" && -d "${SCRIPT_DIR}/tools/xpkm/xpkm_core" ]]; then
    printf '%s\n' "${SCRIPT_DIR}/tools/xpkm"
    return 0
  fi
  local parent_dir
  parent_dir="$(dirname "${SCRIPT_DIR}")"
  if [[ -f "${parent_dir}/xpkm.py" && -d "${parent_dir}/xpkm_core" ]]; then
    printf '%s\n' "${parent_dir}"
    return 0
  fi
  return 1
}

deploy_xpkm_tools_clean() {
  local src_dir="$1"
  local dst_dir="$2"
  mkdir -p "${dst_dir}/xpkm_core"
  cp "${src_dir}/xpkm.py" "${dst_dir}/xpkm.py"
  if [[ -f "${src_dir}/mcp_server.py" ]]; then
    cp "${src_dir}/mcp_server.py" "${dst_dir}/mcp_server.py"
  fi
  for py_file in "${src_dir}/xpkm_core"/*.py; do
    [[ -f "${py_file}" ]] || continue
    cp "${py_file}" "${dst_dir}/xpkm_core/"
  done
  find "${dst_dir}" \( -name "__pycache__" -o -name "*.pyc" \) -exec rm -rf {} + 2>/dev/null || true
}

if [[ -z "${VAULT_ROOT}" ]]; then
  CANDIDATE_PARENT="$(dirname "${SCRIPT_DIR}")"
  if [[ -f "${CANDIDATE_PARENT}/INDEX.md" && -f "${CANDIDATE_PARENT}/@config/config.yaml" ]]; then
    VAULT_ROOT="${CANDIDATE_PARENT}"
  fi
fi

# 1. Install `xpkm` Skill
TARGET_SKILL_DIR="${HOME}/.agents/skills/xpkm"
mkdir -p "${TARGET_SKILL_DIR}"
cp -R "${SKILL_SRC}/." "${TARGET_SKILL_DIR}/"
echo "[XPKM] Installed skill -> ${TARGET_SKILL_DIR}"

# 2. Install `xpkm-*.toml` Agents
if [[ -d "${AGENTS_SRC}" ]]; then
  CODEX_BASE="${CODEX_HOME:-${HOME}/.codex}"
  TARGET_AGENTS_DIR="${CODEX_BASE}/agents"
  mkdir -p "${TARGET_AGENTS_DIR}"
  for toml_file in "${AGENTS_SRC}"/xpkm-*.toml; do
    [[ -f "${toml_file}" ]] || continue
    cp "${toml_file}" "${TARGET_AGENTS_DIR}/"
    echo "[XPKM] Installed agent -> ${TARGET_AGENTS_DIR}/$(basename "${toml_file}")"
  done
fi

# 3. Validate/Initialize Vault & Deploy `<vault>/setup/tools/xpkm/` FIRST, then persist `~/.config/xpkm/root`
if [[ -n "${VAULT_ROOT}" ]]; then
  SRC_TOOLS_DIR=""
  if SRC_TOOLS_DIR="$(resolve_source_tools_dir)"; then
    :
  else
    SRC_TOOLS_DIR=""
  fi

  if [[ "${INIT_VAULT}" -eq 1 ]]; then
    if [[ -z "${SRC_TOOLS_DIR}" ]] || ! command -v python3 >/dev/null 2>&1; then
      echo "[XPKM] Error: python3 or xpkm.py/xpkm_core not found for --init." >&2
      exit 4
    fi
    PYTHONDONTWRITEBYTECODE=1 python3 -B "${SRC_TOOLS_DIR}/xpkm.py" init --vault "${VAULT_ROOT}"
  elif [[ ! -d "${VAULT_ROOT}" ]]; then
    echo "[XPKM] Error: Vault root does not exist: ${VAULT_ROOT} (pass --init to create and initialize)" >&2
    exit 2
  fi

  RESOLVED_VAULT="$(cd "${VAULT_ROOT}" && pwd)"

  TARGET_TOOLS_DIR="${RESOLVED_VAULT}/setup/tools/xpkm"
  if [[ ! -f "${TARGET_TOOLS_DIR}/xpkm.py" && -n "${SRC_TOOLS_DIR}" ]]; then
    SRC_REAL="$(cd "${SRC_TOOLS_DIR}" && pwd)"
    mkdir -p "${TARGET_TOOLS_DIR}"
    DST_REAL="$(cd "${TARGET_TOOLS_DIR}" && pwd)"
    if [[ "${SRC_REAL}" != "${DST_REAL}" ]]; then
      deploy_xpkm_tools_clean "${SRC_TOOLS_DIR}" "${TARGET_TOOLS_DIR}"
      echo "[XPKM] Deployed CLI tools -> ${TARGET_TOOLS_DIR}"
    fi
  fi

  # Persist `~/.config/xpkm/root` ONLY AFTER Python / `xpkm init` & tool deployment succeed!
  if [[ "${SKIP_PERSIST}" -eq 0 ]]; then
    mkdir -p "${HOME}/.config/xpkm"
    printf '%s\n' "${RESOLVED_VAULT}" > "${HOME}/.config/xpkm/root"
    echo "[XPKM] Persisted ~/.config/xpkm/root = ${RESOLVED_VAULT}"
    echo "[XPKM] Optional shell export: export XPKM_ROOT=\"${RESOLVED_VAULT}\""
  fi

  if [[ "${INSTALL_OBSIDIAN}" -eq 1 ]]; then
    OBSIDIAN_SH="${RESOLVED_VAULT}/setup/obsidian/install-obsidian.sh"
    if [[ ! -f "${OBSIDIAN_SH}" ]]; then
      echo "[XPKM] Error: Obsidian installer not found at ${OBSIDIAN_SH}" >&2
      exit 2
    fi
    echo "[XPKM] Chaining Obsidian setup -> ${OBSIDIAN_SH}"
    bash "${OBSIDIAN_SH}" "${RESOLVED_VAULT}"
  fi
fi

cat <<'EOF'

==================================================================
 [IMPORTANT] fnOS Sync / Git & Obsidian Isolation Checklist:
   1. Mode A (Recommended): Exclude `@local/` AND `.obsidian/` in fnOS Selective Sync / `.gitignore`,
      then initialize local Obsidian config via: `bash <XPKM_ROOT>/setup/obsidian/install-obsidian.sh` (or `--install-obsidian`).
      Mode B (Synced .obsidian): Exclude `@local/` + ignore `workspace*.json` / `workspaces.json`.
   2. Configure device-specific `vault.blocked_paths` in `<XPKM_ROOT>/@local/config.yaml`.
   3. Run `python3 -B <XPKM_ROOT>/setup/tools/xpkm/xpkm.py doctor` & `index` to build local DB.
==================================================================
EOF
