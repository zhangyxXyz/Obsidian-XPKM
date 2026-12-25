import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dumpDOM } from "./browser-fixture.ts";
import { bindSummaryEditor } from "../src/utils/summary-editor.ts";

test("Home task columns grow and shrink together only while side by side", {
  skip: !process.env.XPKM_TEST_CHROME && "Set XPKM_TEST_CHROME",
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "home-board-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }));
  const file = join(dir, "index.html");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${css}</style>
    <div class="view-content xpkm-suite xpkm-home">
      <div class="xpkm-home-body"><section class="xpkm-section"><div class="xpkm-kanban"></div></section></div>
    </div>
    <pre id="result"></pre>
    <script>
    const home = document.querySelector(".xpkm-home"), board = home.querySelector(".xpkm-kanban");
    board.innerHTML = ["todo", "doing", "done"].map(key =>
      '<div class="xpkm-kanban-col is-' + key + '"><div class="xpkm-kanban-col-head">Title</div>' +
      '<div class="xpkm-kanban-list"></div></div>').join("");
    const cols = Array.from(board.children);
    function measure(width, counts) {
      home.style.width = width + "px";
      if (counts) cols.forEach((col, i) => {
        col.lastElementChild.innerHTML = '<div class="xpkm-task-card" style="height:100px">Task</div>'
          .repeat(counts[i]) || '<div class="xpkm-kanban-empty">Empty</div>';
      });
      return {
        heights: cols.map(col => col.offsetHeight),
        scroll: cols.map(col => col.lastElementChild.scrollHeight > col.lastElementChild.clientHeight),
        rows: new Set(cols.map(col => col.offsetTop)).size
      };
    }
    document.querySelector("#result").textContent = JSON.stringify([
      measure(1060, [0,0,0]), measure(1060, [1,0,0]), measure(661, [1,2,0]),
      measure(1060, [1,0,8]), measure(660), measure(390), measure(1060, [1,0,0])
    ]);
    </script>`);
  const html = await dumpDOM(join(dir, "profile"), pathToFileURL(file).href);
  const [empty, one, two, full, narrow, phone, after] =
    JSON.parse(html.match(/<pre id="result">([^<]+)<\/pre>/)?.[1] || "null");
  for (const view of [empty, one, two, full]) {
    assert.equal(view.rows, 1);
    assert.equal(new Set(view.heights).size, 1);
  }
  assert.equal(empty.heights[0], 144);
  assert.ok(144 < one.heights[0] && one.heights[0] < two.heights[0] && two.heights[0] < 360);
  assert.equal(full.heights[0], 360);
  assert.deepEqual(full.scroll, [false, false, true]);
  for (const view of [narrow, phone]) {
    assert.equal(view.rows, 3);
    assert.ok(view.heights[1] < view.heights[0] && view.heights[0] < view.heights[2]);
    assert.equal(view.heights[2], 420);
    assert.deepEqual(view.scroll, [false, false, true]);
  }
  assert.deepEqual(after, one);
});

test("Home summary scrolls only the text and resizes on input, deletion and draft refresh", {
  skip: !process.env.XPKM_TEST_CHROME && "Set XPKM_TEST_CHROME",
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "home-summary-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }));
  const file = join(dir, "index.html");
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${css}</style>
    <div class="view-content xpkm-suite xpkm-home"><div class="xpkm-home-body">
      <section class="xpkm-section"><div class="xpkm-summary-card">
        <div class="xpkm-summary-head">今日总结 <button class="xpkm-micro-btn">编辑</button></div>
        <div class="xpkm-summary-preview"></div>
        <textarea rows="1" class="xpkm-summary-textarea"></textarea>
        <div class="xpkm-summary-actions"><button class="xpkm-micro-btn">↻ 按今日任务刷新草稿</button>
          <button class="xpkm-micro-btn">保存总结</button></div>
      </div></section>
    </div></div>
    <pre id="result"></pre>
    <script>
    ${bindSummaryEditor.toString()}
    const home = document.querySelector(".xpkm-home"), card = document.querySelector(".xpkm-summary-card");
    const preview = card.children[1], text = "复核记录\\n".repeat(40) + "x".repeat(180);
    const check = (condition, label) => { if (!condition) throw new Error(label + " @ " + home.style.width) };
    function scroll(box, limit) {
      const head = card.firstElementChild.offsetTop, bar = card.lastElementChild.offsetTop;
      box.scrollTop = 10000;
      check(box.offsetHeight === limit && box.scrollTop > 0, "scroll limit " + box.offsetHeight);
      check(head === card.firstElementChild.offsetTop && bar === card.lastElementChild.offsetTop, "controls");
      check(card.scrollWidth <= card.clientWidth && box.scrollWidth <= box.clientWidth, "horizontal overflow");
    }
    const result = document.querySelector("pre");
    try {
      for (const fallback of [false, true]) {
        if (fallback) {
          CSS.supports = () => false;
          document.querySelector("textarea").style.fieldSizing = "fixed";
        }
        const area = document.querySelector("textarea").cloneNode(false);
        document.querySelector("textarea").replaceWith(area);
        const setDraft = bindSummaryEditor(area);
        for (const w of [1060, 661, 660, 390, 320, 1060]) {
          home.style.width = w + "px";
          document.body.className = w <= 660 ? "is-mobile" : "";
          const limit = w <= 660 ? 200 : 240;
          preview.innerHTML = '<div class="xpkm-summary-line">一条</div>';
          check(preview.offsetHeight < 50, "short preview");
          check(limit % preview.offsetHeight === 0, "complete lines at default size");
          preview.innerHTML = text.split("\\n").map(l => '<div class="xpkm-summary-line">' + l + '</div>').join("");
          scroll(preview, limit);
          setDraft("短文");
          const short = area.offsetHeight;
          area.value = "一\\n二\\n三\\n四";
          area.dispatchEvent(new Event("input"));
          check(short < area.offsetHeight && area.offsetHeight < limit, "grow");
          area.value = text;
          area.dispatchEvent(new Event("input"));
          scroll(area, limit);
          area.value = "一";
          area.dispatchEvent(new Event("input"));
          check(area.offsetHeight === short, "shrink");
          setDraft(text);
          scroll(area, limit);
          setDraft("新草稿");
          check(area.offsetHeight === short && !area.scrollTop, "draft refresh");
        }
      }
      result.textContent = "pass";
    } catch (e) { result.textContent = e.message; }
    </script>`);
  const html = await dumpDOM(join(dir, "profile"), pathToFileURL(file).href);
  assert.equal(html.match(/<pre id="result">([^<]*)<\/pre>/)?.[1], "pass");
});
