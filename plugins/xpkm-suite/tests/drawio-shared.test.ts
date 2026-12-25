import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { shareDrawio } from "../src/drawio-shared.ts";

async function fixture(t: TestContext) {
  const version = await mkdtemp(join(tmpdir(), "xpkm-drawio-share-"));
  const root = join(version, "site-ABC123", "webapp");
  await mkdir(join(root, "js"), { recursive: true });
  await writeFile(join(root, "index.html"), "editor");
  await writeFile(join(root, "js/app.min.js"), "ok");
  const clients: Awaited<ReturnType<typeof shareDrawio>>[] = [];
  async function open(lost = () => {}) {
    const client = await shareDrawio(root, lost);
    clients.push(client);
    return client;
  }
  t.after(async () => {
    for (const client of clients) client.close();
    await rm(version, { recursive: true, force: true });
  });
  return { open, version, root };
}

async function closed(url: string) {
  for (let i = 0; i < 50; i++) {
    await delay(20);
    try { await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(500) }); }
    catch { return; }
  }
  assert.fail("HTTP server did not shut down");
}

test("one listener serves concurrent editors until the last lease closes", async t => {
  const { open, version } = await fixture(t);
  let lost = 0;
  const clients = await Promise.all(Array.from({ length: 10 }, () => open(() => lost++)));
  const urls = clients.map(c => new URL(c.baseUrl));
  assert.equal(new Set(urls.map(u => u.origin)).size, 1);
  assert.equal(new Set(urls.map(u => u.pathname)).size, 10);
  assert.deepEqual(await readdir(join(version, "site-ABC123")), ["webapp"]);
  clients[0].close();
  await delay(50);
  assert.equal((await fetch(urls[0])).status, 404);
  assert.equal(await (await fetch(urls[1])).text(), "editor");
  clients.slice(1).forEach(client => client.close());
  await closed(urls[1].href);
  assert.equal(lost, 0);
  const restarted = await open();
  assert.equal(await (await fetch(restarted.baseUrl)).text(), "editor");
});

test("closing and immediately reopening never reuses a token or emits a loss", async t => {
  const { open } = await fixture(t);
  let lost = 0;
  const issued = new Set<string>();
  let last = "";
  for (let i = 0; i < 6; i++) {
    const client = await open(() => lost++);
    last = client.baseUrl;
    issued.add(new URL(last).pathname);
    client.close();
    client.close();
  }
  await closed(last);
  assert.equal(issued.size, 6);
  assert.equal(lost, 0);
});

test("another renderer uses the same port and can recover after its owner dies", { timeout: 15000 }, async t => {
  const { root, open } = await fixture(t);
  const entry = new URL("../src/drawio-shared.ts", import.meta.url).href;
  const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e",
    `import {shareDrawio} from ` + JSON.stringify(entry) + `;
    const owner = await shareDrawio(process.argv[1], () => {});
    console.log(new URL(owner.baseUrl).origin);`, root], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => { if (!child.killed) child.kill(); });
  const [line] = await once(child.stdout, "data");
  let lost = 0;
  const client = await open(() => lost++);
  assert.equal(new URL(client.baseUrl).origin, line.toString().trim());
  assert.equal(await (await fetch(client.baseUrl)).text(), "editor");
  const exited = once(child, "exit");
  child.kill();
  await exited;
  for (let i = 0; !lost && i < 50; i++) await delay(20);
  assert.equal(lost, 1);
  const next = await open();
  assert.equal(await (await fetch(next.baseUrl)).text(), "editor");
});

test("a pipe impersonator cannot substitute a different editor URL", async t => {
  const { open, version } = await fixture(t);
  const first = await open();
  first.close();
  await closed(first.baseUrl);
  const key = await readFile(join(version, ".session-key"));
  const id = createHmac("sha256", key).update("endpoint-v1").digest("hex").slice(0, 32);
  const name = "xpkm-drawio-" + id;
  const pipe = process.platform === "win32" ? "\\\\.\\pipe\\" + name : "/tmp/" + name + ".sock";
  const fake = createServer(s => {
    s.write("a".repeat(48) + "\n");
    s.once("data", chunk => {
      assert.match(chunk.toString(), /^[a-f0-9]{48} [a-f0-9]{64}\n$/);
      s.write(first.baseUrl + " " + "0".repeat(64) + "\n");
    });
  });
  t.after(() => { fake.close(); });
  fake.listen(pipe);
  await once(fake, "listening");
  await assert.rejects(open(), /认证失败/);
});
