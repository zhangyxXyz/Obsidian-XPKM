import assert from "node:assert/strict";
import test from "node:test";
import { dumpDOM } from "./browser-fixture.ts";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DOMParser } from "@xmldom/xmldom";
import { serveDrawio } from "../src/drawio-server.ts";
import { editorAddress } from "../src/drawio-session.ts";
import { starterSvg } from "../src/drawio-core.ts";
import { readDrawing, decodeExport } from "../src/drawio-format.ts";
import { installWebapp } from "../src/drawio-install.ts";

const { XPKM_DRAWIO_ZIP, XPKM_TEST_CHROME } = process.env;

test("offline Chromium: SVG embeds track live Obsidian theme changes independently of Draw.io overrides", {
  skip: !XPKM_TEST_CHROME ? "Set XPKM_TEST_CHROME" : false,
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "svg-theme-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }));
  const file = join(dir, "index.html");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  await writeFile(join(dir, "legacy.svg"), starterSvg());
  await writeFile(join(dir, "chart.drawio.svg"), starterSvg());
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${css}</style>
    <pre id="result"></pre>
    <div class="markdown-preview-view"><img src="legacy.svg?123"></div>
    <div class="markdown-source-view"><img src="legacy.svg#view"></div>
    <div class="canvas-node"><img src="legacy.svg"></div>
    <div class="xpkm-gallery"><img src="legacy.svg?123"></div>
    <span class="image-embed" src="legacy.SVG"><img></span>
    <div class="markdown-preview-view">
      <img src="chart.drawio.svg?123"><img src="chart.drawio.svg" alt="固定浅色">
      <img src="chart.drawio.svg" alt="固定深色"><img src="photo.png">
    </div>
    <script>
    function schemes(theme, drawio) {
      document.body.className = "theme-" + theme;
      document.body.dataset.xpkmDrawio = drawio;
      return Array.from(document.images, img => getComputedStyle(img).colorScheme);
    }
    document.querySelector("pre").textContent = JSON.stringify([
      schemes("dark", "light"), schemes("light", "dark"), schemes("dark", "auto")
    ]);
    </script>`);
  const output = await dumpDOM(join(dir, "profile"), pathToFileURL(file).href);
  assert.deepEqual(JSON.parse(output.match(/<pre id="result">([^<]+)<\/pre>/)?.[1] || "null"), [
    [...Array(5).fill("dark"), "light", "light", "dark", "normal"],
    [...Array(5).fill("light"), "dark", "light", "dark", "normal"],
    [...Array(5).fill("dark"), "dark", "light", "dark", "normal"],
  ]);
});

test("offline Chromium: the official web app loads and returns a re-editable SVG in both palettes", {
  skip: !XPKM_DRAWIO_ZIP || !XPKM_TEST_CHROME ? "Set XPKM_DRAWIO_ZIP and XPKM_TEST_CHROME" : false,
  timeout: 120000,
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "drawio-client-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }));
  Object.assign(globalThis, { DOMParser });
  const root = await installWebapp(await readFile(XPKM_DRAWIO_ZIP!), undefined, dir);
  const server = await serveDrawio(root);
  t.after(() => server.close());
  const xml = readDrawing(starterSvg()).replace("输入", "本机保存");
  const parent = createServer((req, res) => {
    if (!/^\/(dark|light)$/.test(req.url || "")) return res.writeHead(404).end();
    const addr = editorAddress(server.baseUrl, req.url === "/dark");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><pre id="result"></pre>
      <iframe sandbox="allow-scripts allow-same-origin" width="1000" height="650"></iframe>
      <script>
      const frame = document.querySelector("iframe"), log = document.querySelector("pre");
      const origin = new URL(${JSON.stringify(addr)}).origin;
      const send = data => frame.contentWindow.postMessage(JSON.stringify(data), origin);
      window.onmessage = e => {
        if (e.origin !== origin || e.source !== frame.contentWindow) return;
        const m = JSON.parse(e.data);
        log.textContent += m.event + " ";
        if (m.error) log.textContent += m.error;
        if (m.event === "init") send({action:"load", xml:${JSON.stringify(xml)}, autosave:1});
        if (m.event === "load") send({action:"export", format:"xmlsvg", border:12, theme:"auto", embedImages:true, requestId:42});
        if (m.event === "export" && m.message.requestId === 42) log.textContent = m.data;
      };
      frame.src=${JSON.stringify(addr)};
      </script>`);
  });
  await new Promise<void>(resolve => parent.listen(0, "127.0.0.1", resolve));
  t.after(() => { parent.close(); parent.closeAllConnections(); });
  const addr = parent.address();
  assert.ok(addr && typeof addr !== "string");
  for (const palette of ["dark", "light"]) {
    const output = await dumpDOM(join(dir, palette), `http://127.0.0.1:${addr.port}/${palette}`);
    const data = output.match(/<pre id="result">([^<]*)<\/pre>/)?.[1] || "";
    assert.ok(data.startsWith("data:image/svg+xml"), "Browser protocol: " + data.slice(0, 180));
    const svg = decodeExport(data, xml);
    assert.match(svg, /本机保存/);
    assert.match(svg, /light-dark\(/);
    assert.match(svg, /color-scheme:\s*light dark/);
    assert.ok(readDrawing(svg).includes("mxfile"));
  }
});
