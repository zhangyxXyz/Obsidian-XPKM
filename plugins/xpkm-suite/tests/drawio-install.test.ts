import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { zipSync } from "fflate";
import {
  archiveTarget, cacheRoot, DRAWIO_VERSION, DRAWIO_URL, installedWebapp, installWebapp,
} from "../src/drawio-install.ts";

async function fixture(t: TestContext) {
  const tmp = await mkdtemp(join(tmpdir(), "xpkm-webapp-"));
  t.after(async () => { await rm(tmp, { recursive: true, force: true }); });
  const root = join(tmp, ".xpkm", "drawio");
  const version = join(root, DRAWIO_VERSION);
  return { tmp, root, version, pointer: join(version, "current") };
}

test("all desktop vaults share a versioned cache in the user's home", () => {
  assert.equal(cacheRoot(), join(homedir(), ".xpkm", "drawio"));
  assert.equal(DRAWIO_URL, "https://codeload.github.com/jgraph/drawio/zip/refs/tags/v" + DRAWIO_VERSION);
});

test("install only accepts this release's web app and license files", () => {
  const prefix = "drawio-" + DRAWIO_VERSION + "/";
  const web = prefix + "src/main/webapp/";
  assert.equal(archiveTarget(web + "js/app.min.js"), "webapp/js/app.min.js");
  assert.equal(archiveTarget(web + "img/logo name.svg"), "webapp/img/logo name.svg");
  assert.equal(archiveTarget(prefix + "LICENSE"), "LICENSE");
  assert.equal(archiveTarget(prefix + "NOTICE"), "NOTICE");
  for (const p of [prefix + "readme.md", web + "images/", web.slice(0, -1) + "-old/index.html", "app/index.html"]) {
    assert.equal(archiveTarget(p), null);
  }
  for (const p of ["../escape", "img//missing", "/absolute", "x\\..\\outside", "D:/drive", ".git/config",
    "a/.. /b", "x.svg:ads", "AUX.js", "com1", "%2e%2e/out", "nul\0.js"]) {
    assert.throws(() => archiveTarget(web + p));
  }
});

test("reject unverified bytes before creating cache files or touching an existing install", async t => {
  const { tmp, root, version, pointer } = await fixture(t);
  const zip = zipSync({ ["drawio-" + DRAWIO_VERSION + "/src/main/webapp/index.html"]: new Uint8Array([1]) });
  assert.equal(await installedWebapp(root), null);
  await assert.rejects(installWebapp(zip, undefined, root), /校验失败/);
  assert.deepEqual(await readdir(tmp), []);
  await mkdir(version, { recursive: true });
  await writeFile(pointer, "previous-generation");
  await assert.rejects(installWebapp(zip, undefined, root), /校验失败/);
  assert.equal(await readFile(pointer, "utf8"), "previous-generation");
});

test("a current pointer and two plausible entry files cannot bypass the pinned tree digest", async t => {
  const { root, version, pointer, tmp } = await fixture(t);
  const site = join(version, "site-AbC123");
  const web = join(site, "webapp");
  await mkdir(join(web, "js"), { recursive: true });
  await writeFile(pointer, "site-AbC123");
  await writeFile(join(web, "index.html"), "<html>untrusted</html>");
  await writeFile(join(web, "js", "app.min.js"), "// untrusted");
  assert.equal(await installedWebapp(root), null);
  await writeFile(pointer, "../site-AbC123");
  assert.equal(await installedWebapp(root), null);
  await writeFile(pointer, "site-AbC123");
  await link(pointer, join(tmp, "hardlink"));
  assert.equal(await installedWebapp(root), null);
  await symlink(version, join(tmp, "linked"), process.platform === "win32" ? "junction" : "dir");
  assert.equal(await installedWebapp(join(tmp, "linked")), null);
});

// Optional release test: point XPKM_DRAWIO_ZIP at the pinned ZIP. No downloads
// or access to the user's actual cache, even during a repair.
const release = process.env.XPKM_DRAWIO_ZIP;
if (release) test("two first installs recover a stale lock and share one verified site", async t => {
  const { root, version } = await fixture(t);
  const lock = join(version, ".installing");
  await mkdir(lock, { recursive: true });
  await utimes(lock, 1, 1);
  const bytes = await readFile(release);
  const [a, b] = await Promise.all([installWebapp(bytes, undefined, root), installWebapp(bytes, undefined, root)]);
  assert.equal(a, b);
  assert.equal(await installedWebapp(root), a);
  assert.deepEqual((await readdir(version)).sort(), ["current", basename(dirname(a))]);
});

if (release) test("verify the official app, preserve a failed repair and atomically switch generations", async t => {
  const { root, pointer, version } = await fixture(t);
  const bytes = await readFile(release);
  let done = 0;
  const first = await installWebapp(bytes, (n, total) => {
    assert.equal(total, bytes.length);
    assert.ok(n > done && n <= total);
    done = n;
  }, root);
  assert.equal(done, bytes.length);
  assert.ok((await readFile(join(dirname(first), "LICENSE"))).length);
  assert.equal(await installedWebapp(root), first);
  assert.equal(await installWebapp(bytes, undefined, root), first);
  const index = join(first, "index.html");
  const original = await readFile(index);
  await writeFile(index, Buffer.alloc(original.length));
  assert.equal(await installedWebapp(root), null);
  const previous = await readFile(pointer, "utf8");
  const before = await readdir(version);
  await assert.rejects(installWebapp(bytes, () => { throw Error("stop"); }, root), /stop/);
  assert.equal(await readFile(pointer, "utf8"), previous);
  assert.deepEqual(await readdir(version), before);
  const next = await installWebapp(bytes, undefined, root);
  assert.notEqual(next, first);
  assert.deepEqual(await readFile(join(next, "index.html")), original);
  assert.equal(await installedWebapp(root), next);
});
