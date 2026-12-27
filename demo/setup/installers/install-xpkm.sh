#!/usr/bin/env bash
# Run from a checkout or a vault. Use --help for the shared option list.
# Preview selected GitHub components: --github --components xpkm,xpkm-suite --vault ../MyVault --dry-run
# Preview a legacy vault upgrade: --vault ../MyVault --skip-user --overwrite-tools --dry-run
# For model setup use --interactive or --non-interactive --model-mode offline.
# Opt in to @example with --with-examples. --without-examples skips one update.
# Default: one shared xpkm skill. Add --with-agents and/or --with-openspec as needed.
# Use --skip-rules to leave global instructions untouched.
set -euo pipefail
script_dir="$(cd "$(dirname "$0")" && pwd)"
for interpreter in python3 python; do
  if command -v "$interpreter" >/dev/null 2>&1 &&
     "$interpreter" -B -c 'import sys; sys.exit(sys.version_info < (3, 10))'; then
    exec "$interpreter" -B "$script_dir/install_xpkm.py" "$@"
  fi
done
echo "XPKM needs Python 3.10+ on PATH." >&2
exit 4
