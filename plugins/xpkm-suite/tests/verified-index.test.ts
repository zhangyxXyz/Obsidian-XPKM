import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, existsSync, readFileSync, mkdirSync, writeFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const python = process.platform === "win32" ? "python" : "python3";
const bootstrap = readFileSync(new URL("../src/services/verified-index.py", import.meta.url), "utf8");
const engine = fileURLToPath(new URL("../../../engine/xpkm/", import.meta.url));

test("idle search runs the verified offline engine in isolation and rejects altered synced modules", t => {
  if (!existsSync(engine) || spawnSync(python, ["-V"]).error) return t.skip("Engine sources and Python required");
  const vault = realpathSync.native(mkdtempSync(join(tmpdir(), "xpkm-auto-index-")));
  t.after(() => rmSync(vault, { recursive: true, force: true }));
  const tools = join(vault, "setup/tools/xpkm");
  mkdirSync(join(tools, "xpkm_core"), {recursive: true});
  mkdirSync(join(vault, "@config"));
  mkdirSync(join(vault, "study"));
  writeFileSync(join(vault, "@config/config.yaml"), "schema_version: 1\nvault:\n  layout_mode: strict\n");
  writeFileSync(join(vault, "study/notes.md"), "# 本机测试\n");
  const core = readdirSync(join(engine, "xpkm_core")).filter(f => f.endsWith(".py")).sort();
  const hash = createHash("sha256");
  const receipt: Record<string,string> = {};
  for (const name of ["xpkm.py", ...core.map(f => "xpkm_core/" + f)]) {
    const text = readFileSync(join(engine, name), "utf8").replace(/\r\n/g, "\n");
    hash.update(name + "\0").update(text).update("\0");
    const actual = text.replace(/\n/g, "\r\n");
    writeFileSync(join(tools, name), actual);
    receipt[join(tools, name)] = createHash("sha256").update(actual).digest("hex");
  }
  const digest = hash.digest("hex");
  const run = (expected: string, blocked = "") => spawnSync(python,
    ["-I", "-S", "-B", "-X", "utf8", "-c", bootstrap, expected, vault, createHash("sha256").update(blocked).digest("hex")],
    {cwd: vault, env: {...process.env, PYTHONPATH: tools}, encoding: "utf8", windowsHide: true});
  // Neither the working directory nor an extra module next to xpkm.py
  // should be consulted while resolving imports.
  writeFileSync(join(vault, "json.py"), "raise RuntimeError('untrusted module')\n");
  writeFileSync(join(tools,"sqlite3.py"), "raise RuntimeError('untrusted module')\n");
  assert.equal(run(digest, "study").status, 3);
  assert.equal(existsSync(join(vault, "@local/wiki.db")), false);
  const result = run(digest);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.total_pages, 1);
  assert.equal(report.embedded_chunks, 0);
  assert.ok(existsSync(join(vault, "@local/wiki.db")));
  assert.equal(existsSync(join(tools, "xpkm_core/__pycache__")), false);
  mkdirSync(join(vault, "@local/backups"), {recursive:true});
  writeFileSync(join(vault, "@local/backups/install-state.json"), JSON.stringify(receipt));
  assert.equal(run("different-plugin-version").status, 0);
  writeFileSync(join(vault, "@local/config.yaml"), "vault:\n  blocked_paths: [study]\n");
  const reduced = run(digest, "study");
  assert.equal(reduced.status, 0, reduced.stderr + reduced.stdout);
  assert.equal(JSON.parse(reduced.stdout).total_pages, 0);
  writeFileSync(join(tools, "xpkm_core/ops.py"), "# altered\n", {flag:"a"});
  assert.equal(run(digest, "study").status, 2);
});
