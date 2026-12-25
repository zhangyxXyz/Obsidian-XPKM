import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { get } from "node:http";
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { serveDrawio } from "../src/drawio-server.ts";

async function fixture(t: TestContext) {
  const tmp = await mkdtemp(join(tmpdir(), "xpkm-drawio-"));
  const root = join(tmp, "webapp");
  await mkdir(join(root, "js"), { recursive: true });
  await writeFile(join(root, "index.html"), "<p>editor</p>");
  await writeFile(join(root, "js/app.min.js"), "/* app */");
  await writeFile(join(root, "test icon.svg"), "<svg/>");
  await writeFile(join(root, "private.md"), "private");
  await writeFile(join(root, ".hidden.txt"), "hidden");
  await writeFile(join(tmp, "outside.txt"), "outside");
  const server = await serveDrawio(root);
  t.after(async () => {
    server.close();
    await rm(tmp, { recursive: true, force: true });
  });
  return { ...server, tmp, root };
}

test("Draw.io serves local, non-cached resources from a new token per session", async t => {
  const { baseUrl, root, close } = await fixture(t);
  const url = new URL(baseUrl);
  assert.equal(url.hostname, "127.0.0.1");
  assert.ok(url.port);
  assert.match(url.pathname, /^\/[a-f0-9]{48}\/$/);
  const second = await serveDrawio(root);
  try {
    assert.notEqual(url.pathname, new URL(second.baseUrl).pathname);
    assert.equal((await fetch(url.origin + new URL(second.baseUrl).pathname)).status, 404);
  } finally { second.close(); }
  const page = await fetch(baseUrl + "?embed=1&proto=json");
  assert.equal(await page.text(), "<p>editor</p>");
  const csp = page.headers.get("content-security-policy")!;
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /worker-src blob:/);
  assert.match(csp, /frame-src 'none'/);
  assert.doesNotMatch(csp, /https?:|\*/);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.equal(page.headers.get("access-control-allow-origin"), null);
  assert.equal(page.headers.get("set-cookie"), null);
  const script = await fetch(baseUrl + "js/app.min.js?v=1", { headers: { origin: url.origin } });
  assert.match(script.headers.get("content-type")!, /javascript/);
  assert.equal(await script.text(), "/* app */");
  const icon = await fetch(baseUrl + "test%20icon.svg", { method: "HEAD" });
  assert.equal(icon.headers.get("content-type"), "image/svg+xml");
  assert.equal(icon.headers.get("content-length"), "6");
  assert.equal(await icon.text(), "");
  close();
  await assert.rejects(fetch(baseUrl));
});

test("Draw.io sessions share the port and release only their own URL", async t => {
  const server = await fixture(t);
  const first = server.addSession();
  const second = server.addSession();
  const urls = [server, first, second].map(s => new URL(s.baseUrl));
  assert.equal(new Set(urls.map(u => u.origin)).size, 1);
  assert.equal(new Set(urls.map(u => u.pathname)).size, 3);
  for (const url of urls) {
    assert.match(url.pathname, /^\/[a-f0-9]{48}\/$/);
    assert.equal(await (await fetch(url)).text(), "<p>editor</p>");
    const upper = url.pathname.toUpperCase();
    if (upper !== url.pathname) assert.equal((await fetch(url.origin + upper)).status, 404);
    assert.equal((await fetch(url.href.slice(0, -1) + "extra/")).status, 404);
  }
  first.close();
  first.close();
  assert.equal((await fetch(first.baseUrl + "js/app.min.js")).status, 404);
  assert.equal(await (await fetch(server.baseUrl)).text(), "<p>editor</p>");
  assert.equal(await (await fetch(second.baseUrl + "js/app.min.js")).text(), "/* app */");
  const third = server.addSession();
  assert.notEqual(first.baseUrl, third.baseUrl);
  assert.equal((await fetch(first.baseUrl)).status, 404);
  assert.equal((await fetch(third.baseUrl)).status, 200);
  server.close();
  assert.throws(() => server.addSession());
  await assert.rejects(fetch(second.baseUrl));
  await assert.rejects(fetch(third.baseUrl));
  second.close();
});

test("Draw.io rejects non-local requests and non-asset paths", async t => {
  const { baseUrl } = await fixture(t);
  const url = new URL(baseUrl);
  const otherHost = await new Promise<number | undefined>((resolve, reject) => {
    get(baseUrl, { headers: { host: "other.invalid" } }, res => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject);
  });
  assert.equal(otherHost, 404);
  assert.equal((await fetch(url.origin + "/index.html")).status, 404);
  for (const method of ["OPTIONS", "POST", "PUT", "DELETE"]) {
    assert.equal((await fetch(baseUrl, { method })).status, 404);
  }
  for (const [key, value] of [["origin", "https://other.invalid"], ["authorization", "Basic x"], ["service-worker", "script"]]) {
    assert.equal((await fetch(baseUrl, { headers: { [key]: value } })).status, 404);
  }
  for (const path of ["private.md", ".hidden.txt", "js/", "%2e%2e%2foutside.txt",
    "%2e%2e%5coutside.txt", "%252e%252e%252foutside.txt", "bad%xx.svg", "index.html:stream.js", "NUL.txt"]) {
    const reply = await fetch(baseUrl + path);
    assert.equal(reply.status, 404, path);
    assert.equal(await reply.text(), "");
  }
});

test("Draw.io rejects junctions and hard links, including invalid web roots", async t => {
  const { baseUrl, root, tmp } = await fixture(t);
  await symlink(tmp, join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
  await link(join(tmp, "outside.txt"), join(root, "linked.txt"));
  for (const path of ["linked/outside.txt", "linked.txt"]) {
    assert.equal((await fetch(baseUrl + path)).status, 404);
  }
  await assert.rejects(serveDrawio(join(root, "linked")));
  await assert.rejects(serveDrawio(tmp));
  await assert.rejects(serveDrawio("."));
});
