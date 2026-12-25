import test from "node:test";
import assert from "node:assert/strict";
import { drawingAt, drawingDirectory, drawingEmbed, drawingPath, fixedPaper, starterSvg } from "../src/drawio-core.ts";
import { editorAddress, editorMessage, SaveSession } from "../src/drawio-session.ts";

test("drawing names cannot escape the attachment folder", () => {
  for (const name of ["", ".", "..", "/file", "../file", "a\\b", "test:123", "NUL", "com1.drawio", "n.svg", "a#b", "<x>", "a".repeat(81)]) {
    assert.equal(drawingPath(name), null);
  }
  assert.equal(drawingPath(" 例子 A.drawio.svg "), "@attachments/drawio/例子 A.drawio.svg");
});

test("custom directories stay in the vault, width survives a round trip", () => {
  for (const dir of ["/tmp", "x/../y", "x/./y", ".obsidian", "@local", "x//y", "C:\\Users", "images/COM1", "images/../"]) {
    assert.equal(drawingDirectory(dir), null);
  }
  assert.equal(drawingDirectory(""), "@attachments/drawio");
  const path = drawingPath("例子", "图表\\项目 A/")!;
  assert.equal(path, "图表/项目 A/例子.drawio.svg");
  const link = drawingEmbed("work/doc.md", path, 640);
  assert.equal(link, "![Draw.io|640](../图表/项目%20A/例子.drawio.svg)");
  assert.equal(drawingAt(link, 12), "../" + path);
});

test("relative embeds are reversible at the cursor, including spaces and parenthesis", () => {
  const link = drawingEmbed("work/red/chat/page.md", "@attachments/drawio/图 (1).drawio.svg");
  assert.equal(link, "![Draw.io](../../../@attachments/drawio/图%20%281%29.drawio.svg)");
  assert.equal(drawingAt("abc " + link, 2), null);
  assert.equal(drawingAt("abc " + link, 12), "../../../@attachments/drawio/图 (1).drawio.svg");
  assert.equal(drawingAt(link + " ![[other.drawio.svg|500]]", link.length + 3), "other.drawio.svg");
  assert.equal(drawingAt("![](https://elsewhere.invalid/a.drawio.svg)", 3), null);
  assert.equal(drawingAt("![](bad%zz.drawio.svg)", 4), null);
});

test("starter SVG has a portable uncompressed graph, a matching preview and no executable content", () => {
  const svg = starterSvg();
  const xml = svg.match(/ content="([^"]+)"/)![1].replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">");
  assert.match(xml, /^<mxfile><diagram .+<mxGraphModel>.+<\/mxGraphModel><\/diagram><\/mxfile>$/);
  assert.equal(xml.match(/vertex="1"/g)?.length, 2);
  assert.match(xml, /edge="1" parent="1" source="a" target="b"/);
  for (const name of ["输入", "输出"]) {
    assert.ok(xml.includes('value="' + name + '"'));
    assert.ok(svg.includes(">" + name + "</text>"));
  }
  assert.match(svg, /prefers-color-scheme:dark/);
  assert.doesNotMatch(svg, /<script|foreignObject|href=|url\(|onload=/i);
});

test("messages must come from the exact frame and the session's loopback origin", () => {
  const origin = "http://127.0.0.1:49165";
  const frame = {} as Window;
  const event = { origin, source: frame, data: '{"event":"save"}' };
  assert.equal(editorMessage(event, frame, origin)?.event, "save");
  assert.equal(editorMessage(event, {} as Window, origin), undefined);
  assert.equal(editorMessage(event, frame, origin + "1"), undefined);
  assert.equal(editorMessage({ ...event, data: "bad" }, frame, origin), undefined);
  assert.throws(() => editorAddress("https://example.org/", false));
  for (const dark of [false, true]) {
    const url = new URL(editorAddress(origin + "/token/", dark));
    assert.equal(url.searchParams.get("offline"), "1");
    assert.equal(url.searchParams.get("dark"), dark ? "1" : "0");
  }
});

test("saving the previous revision never discards subsequent edits or accepts stale exports", () => {
  const session = new SaveSession();
  const req = session.begin("graph", true)!;
  assert.equal(session.begin("again"), undefined);
  assert.equal(session.accept(req.requestId)?.xml, "graph");
  session.revision++;
  assert.equal(session.finish(true), false);
  assert.ok(session.dirty);
  session.begin("second");
  assert.equal(session.accept(req.requestId), undefined);
  session.finish(false);
  assert.ok(session.dirty);
  session.begin("third", true);
  assert.equal(session.finish(true), true);
  assert.equal(session.dirty, false);
});

test("classic re-exports get white paper while adaptive SVG previews keep their palette", () => {
  assert.equal(fixedPaper(starterSvg()), false);
  assert.equal(fixedPaper('<svg content="&lt;mxfile>light-dark(a,b)"><text fill="black">标题</text></svg>'), true);
  assert.equal(fixedPaper('<svg style="background: transparent;"><text style="fill:light-dark(#000,#fff)">标题</text></svg>'), false);
  assert.equal(fixedPaper('<svg><path stroke="#456"/></svg>'), true);
});
