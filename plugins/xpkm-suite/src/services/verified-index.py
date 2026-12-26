"""Embedded in main.js at build time. Only execute the exact verified bytes."""
import hashlib
import json
import runpy
import stat
import sys
import tempfile
from pathlib import Path

expected, vault = sys.argv[1], Path(sys.argv[2]).resolve()


def validate(path):
    path.relative_to(vault)
    node = path
    while node != vault:
        info = node.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            sys.exit(2)
        node = node.parent
    return path


engine = validate(vault / "setup/tools/xpkm")
core = validate(engine / "xpkm_core")
files = [engine / "xpkm.py", *sorted(core.glob("*.py"), key=lambda p: p.name)]
sources = {}
digest = hashlib.sha256()
for f in files:
    if not validate(f).is_file() or f.stat().st_size > 4 * 1024 * 1024:
        sys.exit(2)
    rel = f.relative_to(engine).as_posix()
    raw = sources[rel] = f.read_bytes()
    digest.update(rel.encode() + b"\0" + raw.replace(b"\r\n", b"\n") + b"\0")

if digest.hexdigest() != expected:
    receipt = json.loads(validate(vault / "@local/backups/install-state.json").read_text(encoding="utf-8"))
    for name, raw in sources.items():
        if receipt.get(str(engine / name)) != hashlib.sha256(raw).hexdigest():
            sys.exit(2)

# Never import modules from the vault or a synced __pycache__. Python -I -S
# also omits the working directory, PYTHONPATH and third-party site hooks.
with tempfile.TemporaryDirectory(prefix="xpkm-index-") as folder:
    root = Path(folder)
    (root / "xpkm_core").mkdir()
    for name, raw in sources.items():
        (root / name).write_bytes(raw)
    sys.path.append(folder)
    # A legacy _local file or a policy change during startup must never
    # leave the background job with a different view of private notes.
    from xpkm_core.config import load_xpkm_context

    ctx = load_xpkm_context(cli_vault=vault)
    policy = "\n".join(sorted({p.lower() for p in ctx.blocked_prefixes}))
    if not ctx.shared_config_exists or hashlib.sha256(policy.encode()).hexdigest() != sys.argv[3]:
        sys.exit(3)
    sys.argv = [str(root / "xpkm.py"), "--vault", str(vault), "index", "--incremental", "--no-embed", "--json"]
    runpy.run_path(sys.argv[0], run_name="__main__")
