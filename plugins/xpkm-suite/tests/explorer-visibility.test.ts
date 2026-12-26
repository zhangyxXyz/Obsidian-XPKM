import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LocalConfigService } from "../src/services/local-config.ts";
import { explorerFilter, watchExplorer } from "../src/utils/explorer-visibility.ts";
import { dumpDOM } from "./browser-fixture.ts";

test("file explorer never merges local blocks into the manual list, including pending and failed reloads", async () => {
  let yaml = "vault:\n  blocked_paths: [infra/home-lab, WORK/ÉTÉ.md]";
  const cfg = new LocalConfigService({
    vault: { adapter: {
      async exists(p: string) { return p === "@local/config.yaml"; },
      async read() { return yaml; },
    } },
  } as unknown as ConstructorParameters<typeof LocalConfigService>[0]);
  const manual = Object.freeze(["/Work\\Archive/", 'abc"]{}']);
  const enabled = explorerFilter(cfg, manual);
  const disabled = explorerFilter(cfg, []);
  const snapshots: boolean[] = [];
  const stop = cfg.onChange(() => snapshots.push(disabled("infra/home-lab")));
  assert.equal(disabled("public"), true);
  await cfg.reload();
  for (const hide of [enabled, disabled]) {
    for (const path of ["Infra/Home-Lab", "infra/home-lab/note.md", "work/été.MD",
      "@raw/clips/infra/home-lab/x", "@attachments/work/été/img.png", "@local/backups/file"]) {
      assert.equal(hide(path), true, path);
    }
    for (const path of ["infra", "infra/home-lab-2", "work/été.md.bak", "work/été"]) {
      assert.equal(hide(path), false, path);
    }
  }
  assert.equal(enabled("work/archive/old.md"), true);
  assert.equal(enabled("work/archives"), false);
  assert.equal(enabled('abc"]{}'), true);
  assert.equal(disabled("work/archive/old.md"), false);
  assert.deepEqual(manual, ["/Work\\Archive/", 'abc"]{}']);
  yaml = "vault:\n  blocked_paths: [";
  await cfg.reload();
  assert.equal(cfg.isFailClosed(), true);
  assert.equal(disabled("public"), true);
  assert.equal(disabled("infra/home-lab"), true);
  yaml = "vault:\n  blocked_paths: [work]";
  await cfg.reload();
  assert.equal(disabled("infra/home-lab"), false);
  assert.equal(disabled("work/ok.md"), true);
  assert.deepEqual(snapshots, [true, true, true, true, true, false]);
  stop();
});

test("explorer hides inserted and renamed rows without interpolating paths into CSS; cleanup restores them", {
  skip: !process.env.XPKM_TEST_CHROME && "Set XPKM_TEST_CHROME",
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "explorer-visibility-"));
  t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 8, retryDelay: 250}));
  const file = join(dir, "index.html");
  await writeFile(file, `<!doctype html><meta charset=utf-8>
    <main><div class=nav-folder><div class=nav-folder-title data-path=secret>folder</div>
      <div class=nav-folder-children>children</div></div></main>
    <aside class=nav-file-title data-path=secret>outside</aside>
    <pre id=result></pre>
    <script>
    (async () => {
      const root = document.querySelector("main");
      const folder = root.firstElementChild;
      const hidden = el => getComputedStyle(el).display === "none";
      const strange = '"]{display:block!important}body{display:none}/*';
      const off = (${watchExplorer.toString()})(root, p => p === "secret" || p === strange);
      const checks = [hidden(folder), hidden(folder.lastElementChild), !hidden(document.querySelector("aside"))];
      const file = document.createElement("div");
      file.className = "nav-file";
      file.innerHTML = '<div class=nav-file-title>file</div>';
      file.firstElementChild.dataset.path = strange;
      root.appendChild(file);
      await Promise.resolve();
      checks.push(hidden(file), !document.head.textContent.includes(strange), !hidden(document.body));
      file.firstElementChild.dataset.path = "public";
      await Promise.resolve();
      checks.push(!hidden(file));
      off();
      file.firstElementChild.dataset.path = "secret";
      await Promise.resolve();
      checks.push(!hidden(folder), !hidden(file), !root.querySelector("[data-xpkm-tree-hidden]"));
      document.querySelector("#result").textContent = checks.join();
    })();
    </script>`);
  const html = await dumpDOM(join(dir, "profile"), pathToFileURL(file).href);
  assert.equal(html.match(/<pre id="result">([^<]+)<\/pre>/)?.[1], Array(10).fill(true).join());
});
