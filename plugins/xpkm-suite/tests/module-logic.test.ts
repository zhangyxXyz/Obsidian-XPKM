import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  CODE_CONTEXT_SELECTOR,
  LEGACY_AD_TYPES,
  buildMarkdownOutline,
  buildPastedImageTarget,
  pasteLineShift,
  buildTocItems,
  computeCodeSubBlocks,
  createComposerEditorOwner,
  cycleNthMarkdownTaskCheckbox,
  cycleTaskLineText,
  editorPosToOffset,
  extractDeclaredViewMode,
  extractEmbedCandidatePaths,
  extractEmbeddedEditorConstructor,
  fenceWrapIndent,
  findGutterLineAtOffset,
  findInnermostCodeSubBlock,
  findKinsokuGlueRanges,
  formatCodeLanguageLabel,
  indentComposerSelection,
  isInsideCodeContext,
  isMocNoteFrontmatter,
  isTimelineFrontmatter,
  literalTimelineField,
  measureLeadingIndentCols,
  nextTriStateMarker,
  normalizeBannerFocalPercent,
  normalizeLegacyAdSource,
  normalizeXpkmQueryJson,
  selectXpkmScript,
  xpkmCliEnvironment,
  offsetToEditorPos,
  paginateItems,
  buildPaginationTokens,
  parseBannerFrontmatter,
  parseImageAltModifiers,
  parseLegacyAdBlock,
  removeRecentFileEntry,
  renameRecentFileEntry,
  resolveAnnualTimelineMetrics,
  resolveFolderNote,
  resolveTagPaletteClass,
  resolveWorkspacePersistMode,
  sanitizeAttachmentSubfolder,
  sanitizeBlockedMarkdownEmbeds,
  shouldHandleEditorQolFileOpen,
  shouldOmitRecentFile,
  shouldSkipCodeblockEnhancement,
  shouldSkipCodeblockPreElement,
  stripInlineFormatting,
  toggleComposerChecklistLine,
  toggleNthMarkdownTaskCheckbox,
  toggleSymmetricWrap,
  upsertRecentFileEntry,
} from "../src/utils/module-logic.ts";
import { currentDiarySettings, normalizeTodoTracks } from "../src/types.ts";

test("M2 resolveAnnualTimelineMetrics handles leap years (366) and non-leap years (365)", () => {
  const leap = resolveAnnualTimelineMetrics(95, "Diary/2024-04-04.md");
  assert.equal(leap.year, 2024);
  assert.equal(leap.totalDays, 366);
  assert.equal(leap.dayOfYear, 95);
  assert.equal(leap.percentage, "26.0");

  const nonLeap = resolveAnnualTimelineMetrics(13, "Diary/2023-01-13.md");
  assert.equal(nonLeap.year, 2023);
  assert.equal(nonLeap.totalDays, 365);
  assert.equal(nonLeap.dayOfYear, 13);
  assert.equal(nonLeap.percentage, "3.6");
});

test("M3 toggleSymmetricWrap & stripInlineFormatting handle 4 rainbow highlights and HTML colors", () => {
  const w1 = toggleSymmetricWrap("重点结论", "**==");
  assert.equal(w1.replacement, "**==重点结论==**");
  const w2 = toggleSymmetricWrap("**==重点结论==**", "**==");
  assert.equal(w2.replacement, "重点结论");
  const wBlackout = toggleSymmetricWrap("遮挡答案", "==~~");
  assert.equal(wBlackout.replacement, "==~~遮挡答案~~==");
  const wPaint = toggleSymmetricWrap("涂彩重点", "*==~~");
  assert.equal(wPaint.replacement, "*==~~涂彩重点~~==*");
  const wHollow = toggleSymmetricWrap("挖空词", "*~~");
  assert.equal(wHollow.replacement, "*~~挖空词~~*");

  const stripped = stripInlineFormatting(
    "## **加粗** *==红高亮==* ==~~涂黑~~== *==~~涂彩~~==* *~~挖空~~* <span style=\"color:#E05252;\">彩色</span> `code`",
  );
  assert.equal(stripped, "加粗 红高亮 涂黑 涂彩 挖空 彩色 code");
});

test("M5 buildTocItems & buildMarkdownOutline build nested TOC hierarchy and clean Markdown links", () => {
  const items = buildTocItems([
    { level: 1, heading: "**总架构**", position: { start: { line: 0 } } },
    { level: 2, heading: "1.1 `SQLite` 存储", position: { start: { line: 10 } } },
    { level: 3, heading: "向量表 ==chunks==", position: { start: { line: 22 } } },
  ]);
  assert.equal(items.length, 3);
  assert.equal(items[0].hasChildren, true);
  assert.deepEqual(items[2].parentIndices, [0, 1]);

  const outline = buildMarkdownOutline(items, true);
  assert.ok(outline.includes("- [总架构](#总架构)"));
  assert.ok(outline.includes("  - [1.1 SQLite 存储](#11-sqlite-存储)"));
});

test("M6 normalizeLegacyAdSource unindents nested SVG lines and skips ad-*/dataview/mermaid", () => {
  const adIconSvg = `<svg viewBox="0 0 512 512">\n      <path d="m0,0"/>\n      <g fill="#fff">\n        <circle cx="10" cy="10" r="5"/>\n      </g>\n</svg>`;
  const norm = normalizeLegacyAdSource(adIconSvg);
  assert.equal(norm.includes("\n      <path"), false, "6-space SVG indentation stripped");
  assert.equal(shouldSkipCodeblockEnhancement("dataviewjs"), true);
  assert.equal(shouldSkipCodeblockEnhancement("ad-flex"), true);
  assert.equal(shouldSkipCodeblockEnhancement("mermaid"), true);
  assert.equal(shouldSkipCodeblockEnhancement("typescript"), false);
});

test("M7 drops inherited vault selectors without changing model settings or the parent process", () => {
  const retained = { PATH: "tools", XPKM_LOCAL_EMBEDDING_API_KEY: "fixture" };
  const inherited = Object.freeze({
    ...retained, XPKM_ROOT: "other", Xpkm_Root: "other", XPKM_CONFIG_DIR: "old", xpkm_local_dir: "old",
  });
  assert.deepEqual(xpkmCliEnvironment(inherited), retained);
  assert.equal(inherited.XPKM_ROOT, "other");
});

test("M7 discovers only vault CLI scripts unless an external path was explicitly configured", () => {
  for (const [platform, vault, external] of [
    [path.posix, "/notes/a vault", "/tools/engine.py"],
    [path.win32, "C:/notes/a vault", "D:/tools/engine.py"],
  ] as const) {
    const bundled = platform.resolve(vault, "setup/tools/xpkm/xpkm.py");
    const root = platform.resolve(vault, "xpkm.py");
    const visited: string[] = [];
    const files = new Set([bundled, root, platform.resolve(external)]);
    const choose = (custom?: string, blocked?: string) =>
      selectXpkmScript(vault, custom, platform,
        file => { visited.push(file); return files.has(file); },
        rel => { if (rel === blocked) throw new Error("protected"); });
    assert.equal(choose(external), platform.resolve(external));
    assert.equal(choose(), bundled);
    assert.equal(choose("xpkm.py"), root, "relative override uses the active vault");
    assert.equal(choose(undefined, platform.relative(vault, bundled)), root, "blocked default is skipped");
    files.delete(bundled);
    assert.equal(choose(), root);
    files.delete(root);
    visited.length = 0;
    assert.equal(choose("../outside/xpkm.py"), null);
    assert.deepEqual(visited, [bundled, root], "no machine paths or sibling workspaces probed");
    assert.equal(selectXpkmScript(null, external, platform, () => true, () => {}), null);
  }
});

test("M7 normalizeXpkmQueryJson enforces defense-in-depth blocked_paths filtering on hits and 1-hop neighbors", () => {
  const raw = {
    mode: "hybrid+d3-nano",
    low_confidence: false,
    results: [
      {
        page_id: "infra/ai-services/local-llm.md",
        title: "本地小模型服务",
        heading_path: "端口 > 19292",
        start_line: 18,
        end_line: 32,
        score: 0.912,
        noul: 0.874,
        why: "d3-nano high criteria match",
        snippet: "127.0.0.1:19292 %% [id::deadbeef12345678] %% 托管三模型",
        neighbors_1hop: ["infra/home-lab/nas.md", "life/private-budget.md"],
      },
      {
        page_id: "life/diary-2026.md",
        title: "私密日记",
        start_line: 1,
        score: 0.88,
      },
    ],
    neighbors_1hop: [{ page_id: "Life/secret.md", title: "Secret" }, "study/ai/rerank.md"],
  };

  const norm = normalizeXpkmQueryJson(raw, (p) => p.toLowerCase().startsWith("life"));
  assert.equal(norm.mode, "hybrid+d3-nano");
  assert.equal(norm.hits.length, 1, "Blocked life/ hit filtered out");
  assert.equal(norm.hits[0].pageId, "infra/ai-services/local-llm.md");
  assert.equal(norm.hits[0].snippet.includes("deadbeef"), false, "Inline comment stripped");
  assert.deepEqual(
    norm.hits[0].neighbors1Hop.map((n) => n.pageId),
    ["infra/home-lab/nas.md"],
    "Blocked 1-hop neighbor filtered out",
  );
  assert.deepEqual(
    norm.globalNeighbors1Hop.map((n) => n.pageId),
    ["study/ai/rerank.md"],
  );
  assert.deepEqual(norm.relatedPages, [], "compatible with older engines");
  assert.deepEqual(norm.directoryHints, []);
});

test("M7 directory hints stay separate from hits, are private, deduplicated and limited to three", () => {
  const blocked = (p: string) => p.toLowerCase().startsWith("life/");
  const candidate = (page_id: string, index_path = ["@INDEX.md", "study/@INDEX.md"]) => ({ page_id, index_path });
  const navigation = {
    strategy: "fts5+tree",
    candidates: [
      null, "life/plain.md", {}, candidate("Life/secret.md"), candidate("study/unsafe.md", ["life/@INDEX.md"]),
      candidate("study/../life/foo.md"), candidate("D:/file.md"), candidate("/outside/file.md"),
      candidate("study/@INDEX.md"), candidate("study/INDEX.md"), candidate("@local/data.md"), candidate("study/a.png"),
      candidate("study/first.md"), candidate("study\\first.md"), candidate("study/second.md"),
      candidate("study/third.md"), candidate("study/fourth.md"),
    ],
  };
  const empty = normalizeXpkmQueryJson({ navigation, hits: [] }, blocked);
  assert.equal(empty.hits.length, 0);
  assert.equal(empty.directoryBoost, true);
  assert.deepEqual(empty.directoryHints.map(p => p.pageId), ["study/first.md", "study/second.md", "study/third.md"]);
  const hits = [{ page_id: "study/first.md", neighbors_1hop: ["study/second.md"] }];
  const raw = { hits, navigation, neighbors_1hop: ["study/third.md"] };
  assert.deepEqual(normalizeXpkmQueryJson(raw, blocked).directoryHints, []);
  const weak = normalizeXpkmQueryJson({ ...raw, low_confidence: true }, blocked);
  assert.deepEqual(weak.directoryHints, [{ pageId: "study/fourth.md", label: "study/fourth.md" }]);
  assert.deepEqual(weak.relatedPages, []);
});

test("M7 separates semantic recommendations from direct evidence and filters hidden seeds and duplicates", () => {
  const via = "study/graphics/model/pbr.md";
  const rec = { page_id: "study/graphics/model/light.md", title: "Lighting", relation: "topic", via, similarity: 0.71 };
  const raw = {
    hits: [{ page_id: via }, { page_id: "life/source.md" }],
    neighbors_1hop: [{ page_id: "study/graphics/links.md" }],
    related_pages: [
      rec, rec,
      { ...rec, page_id: "study/graphics/camera.md", relation: "domain", title: "Camera" },
      { ...rec, page_id: "life/hidden.md" },
      { ...rec, page_id: "study/hidden-source.md", via: "life/source.md" },
      { ...rec, page_id: "study/graphics/links.md" },
      { ...rec, page_id: via },
      { ...rec, page_id: "study/graphics/extra.md", relation: "other" },
      { ...rec, page_id: "study/graphics/nan.md", similarity: NaN },
      null,
    ],
  };
  const blocked = (path: string) => path.startsWith("life/");
  const result = normalizeXpkmQueryJson(raw, blocked);
  assert.equal(result.globalNeighbors1Hop.length, 1);
  assert.deepEqual(result.relatedPages.map(p => [p.relation, p.label]), [["topic", "Lighting"], ["domain", "Camera"]]);
  assert.deepEqual(normalizeXpkmQueryJson({ ...raw, low_confidence: true }, blocked).relatedPages, []);
});

test("M9 buildPastedImageTarget & parseImageAltModifiers handle @attachments, custom stems, and |left|100%|px syntax", () => {
  const res = buildPastedImageTarget({
    notePath: "infra/ai-services/Local LLM Gateway.md",
    noteBasename: "Local LLM Gateway",
    ext: "png",
    targetMode: "attachments",
    sourceName: "Pasted image 20261223013000.png",
    subfolder: "",
  });
  assert.equal(res.vaultSavePath, "@attachments/infra/ai-services/Local LLM Gateway/Local-LLM-Gateway-01.png");
  assert.equal(
    res.markdownEmbed,
    "![](../../@attachments/infra/ai-services/Local%20LLM%20Gateway/Local-LLM-Gateway-01.png)",
  );

  const customRes = buildPastedImageTarget({
    notePath: "study/graphics/lumen.md",
    noteBasename: "lumen",
    ext: "png",
    targetMode: "attachments",
    customStem: "Lumen Reflection Benchmark.png",
    altText: "|center|75%",
  });
  assert.equal(customRes.vaultSavePath, "@attachments/study/graphics/lumen/Lumen-Reflection-Benchmark.png");
  assert.equal(
    customRes.markdownEmbed,
    "![|center|75%](../../@attachments/study/graphics/lumen/Lumen-Reflection-Benchmark.png)",
  );

  const m1 = parseImageAltModifiers("Engelbart|50%|left", false);
  assert.equal(m1.cleanAlt, "Engelbart");
  assert.equal(m1.widthCss, "50%");
  assert.equal(m1.align, "left");
  assert.equal(m1.hadModifier, true);

  const m2 = parseImageAltModifiers("left|320", true);
  assert.equal(m2.cleanAlt, "");
  assert.equal(m2.align, "left");
  assert.equal(m2.widthCss, "320px");

  const m3 = parseImageAltModifiers("Test.excalidraw|100%", true);
  assert.equal(m3.cleanAlt, "Test.excalidraw");
  assert.equal(m3.widthCss, "100%");

  const m4 = parseImageAltModifiers("架构图|480x270|center|diagram", false);
  assert.equal(m4.cleanAlt, "架构图");
  assert.equal(m4.widthCss, "480px");
  assert.equal(m4.heightCss, "270px");
  assert.equal(m4.align, "center");
  assert.equal(m4.diagram, true);
});

test("M5 isTimelineFrontmatter detects diaries and the general timeline style", () => {
  assert.equal(isTimelineFrontmatter({ type: "timeline" }), true);
  assert.equal(isTimelineFrontmatter({ type: "Timeline" }), true);
  assert.equal(isTimelineFrontmatter({ cssclasses: ["timeline"] }), true);
  assert.equal(isTimelineFrontmatter({ type: "diary" }), true);
  assert.equal(isTimelineFrontmatter({ cssclass: "timeline custom" }), true);
  assert.equal(isTimelineFrontmatter({ type: "concept", cssclasses: ["cards"] }), false);
  assert.equal(isTimelineFrontmatter(null), false);
});

test("M6 shouldSkipCodeblockPreElement skips Reading-Mode frontmatter <pre> blocks in all forms", () => {
  const mkEl = (classes: string[], closestMatch = false, enhanced = false) => ({
    classList: { contains: (t: string) => classes.includes(t) },
    dataset: enhanced ? { xpkmEnhanced: "1" } : {},
    closest: (_sel: string) => (closestMatch ? {} : null),
  });

  // Hidden <pre class="frontmatter language-yaml"> rendered by Obsidian Reading Mode
  assert.equal(shouldSkipCodeblockPreElement(mkEl(["frontmatter", "language-yaml"])), true);
  assert.equal(shouldSkipCodeblockPreElement(mkEl(["mod-frontmatter"])), true);
  // Container <div class="el-pre mod-frontmatter"> passed to MarkdownPostProcessor
  assert.equal(
    shouldSkipCodeblockPreElement(mkEl(["language-yaml"]), mkEl(["el-pre", "mod-frontmatter"])),
    true,
  );
  // Nested inside .mod-frontmatter / .metadata-container
  assert.equal(shouldSkipCodeblockPreElement(mkEl(["language-yaml"], true)), true);
  // Already enhanced
  assert.equal(shouldSkipCodeblockPreElement(mkEl(["language-yaml"], false, true)), true);
  // Real user YAML codeblock in note body MUST still be enhanced!
  assert.equal(
    shouldSkipCodeblockPreElement(mkEl(["language-yaml"]), mkEl(["el-pre"])),
    false,
  );
});

test("M6 parseLegacyAdBlock & LEGACY_AD_TYPES support all 9 legacy ad-* callout/kanban blocks", () => {
  assert.deepEqual(LEGACY_AD_TYPES, [
    "ad-icon",
    "ad-flex",
    "ad-kanban",
    "ad-tip",
    "ad-note",
    "ad-info",
    "ad-warning",
    "ad-quote",
    "ad-example",
  ]);

  const tip = parseLegacyAdBlock(
    "ad-tip",
    "title:示例\ncollapse: closed\ncolor: 89,78,126\n描述一下常见被子植物与裸子植物",
  );
  assert.equal(tip.kind, "tip");
  assert.equal(tip.title, "示例");
  assert.equal(tip.showTitleBar, true);
  assert.equal(tip.collapse, "closed");
  assert.equal(tip.colorRgb, "89,78,126");
  assert.equal(tip.bodyMarkdown, "描述一下常见被子植物与裸子植物");

  const bareKanban = parseLegacyAdBlock("ad-kanban", "\n- [ ] 待办列\n  - [ ] 任务 A");
  assert.equal(bareKanban.kind, "kanban");
  assert.equal(bareKanban.showTitleBar, false);
  assert.equal(bareKanban.bodyMarkdown, "- [ ] 待办列\n  - [ ] 任务 A");

  const titledKanban = parseLegacyAdBlock("ad-kanban", "title: 迭代看板\n- [ ] 待办列");
  assert.equal(titledKanban.showTitleBar, true);
  assert.equal(titledKanban.title, "迭代看板");

  // Collapsible bare ad-icon/ad-flex/ad-kanban blocks MUST render a title bar so closed blocks can expand
  const collapsedBareFlex = parseLegacyAdBlock("ad-flex", "collapse: closed\n- 卡片 A");
  assert.equal(collapsedBareFlex.collapse, "closed");
  assert.equal(collapsedBareFlex.showTitleBar, true);
  assert.equal(collapsedBareFlex.title, "Flex");

  const collapsedEmptyTitleIcon = parseLegacyAdBlock("ad-icon", "title:\ncollapse: closed\n<svg></svg>");
  assert.equal(collapsedEmptyTitleIcon.showTitleBar, true);
  assert.equal(collapsedEmptyTitleIcon.title, "Icon");

  assert.equal(formatCodeLanguageLabel("bash", true), "SHELL");
  assert.equal(formatCodeLanguageLabel("", true), "");
  assert.equal(formatCodeLanguageLabel("js", false), "JavaScript");
  assert.equal(formatCodeLanguageLabel("powershell", false), "PowerShell");
  assert.equal(formatCodeLanguageLabel("yaml", false), "YAML");
  assert.equal(formatCodeLanguageLabel("", false), "Code");
});

test("M2 Diary Composer toggleComposerChecklistLine & indentComposerSelection cycle [ ] / [!] and indent subtasks", () => {
  const c1 = toggleComposerChecklistLine("推进架构升级", 0, 6);
  assert.equal(c1.value, "- [ ] 推进架构升级");
  const c2 = toggleComposerChecklistLine(c1.value, 0, c1.value.length);
  assert.equal(c2.value, "- [!] 推进架构升级");
  const c3 = toggleComposerChecklistLine(c2.value, 0, c2.value.length);
  assert.equal(c3.value, "推进架构升级");

  const multi = "- [ ] 父任务\n- [ ] 子任务";
  const ind = indentComposerSelection(multi, 10, multi.length, false);
  assert.equal(ind.value, "- [ ] 父任务\n\t- [ ] 子任务");
  const outd = indentComposerSelection(ind.value, 10, ind.value.length, true);
  assert.equal(outd.value, multi);

  // Leading newline with cursor at index 0 (selStart === 0) must target line 0, never line 1
  const leadCheck = toggleComposerChecklistLine("\n第二行", 0, 0);
  assert.equal(leadCheck.value, "- [ ] \n第二行");
  const leadIndent = indentComposerSelection("\n第二行", 0, 0, false);
  assert.equal(leadIndent.value, "\t\n第二行");
});

test("M6 findGutterLineAtOffset eliminates 22.275px subpixel drift and extractEmbedCandidatePaths resolves blocked embeds", () => {
  // Simulate 100-line codeblock at 13.5px * 1.65 = 22.275px line-height + 12px top padding
  const spans = Array.from({ length: 100 }, (_, i) => {
    const top = Math.round(12 + i * 22.275);
    const nextTop = Math.round(12 + (i + 1) * 22.275);
    return { offsetTop: top, offsetHeight: nextTop - top };
  });

  assert.equal(findGutterLineAtOffset(spans, 5), -1);
  assert.equal(findGutterLineAtOffset(spans, spans[0].offsetTop), 0);
  // Line index 85: naive Math.floor((y - 12) / 22) would return 86 (off by 1 full line!)
  const mid85 = spans[85].offsetTop + 4;
  assert.equal(findGutterLineAtOffset(spans, mid85), 85);
  assert.equal(findGutterLineAtOffset(spans, spans[99].offsetTop + 10), 99);
  assert.equal(findGutterLineAtOffset(spans, spans[99].offsetTop + spans[99].offsetHeight), -1);

  const cands = extractEmbedCandidatePaths("../life/%E7%A7%81%E5%AF%86#token|别名", "work/notes.md");
  assert.ok(cands.includes("life/私密"));
  assert.ok(cands.includes("life/私密.md"));
});

test("M2 Live-Preview Diary Composer helpers: extractEmbeddedEditorConstructor, toggleNthMarkdownTaskCheckbox, and pos/offset conversion", () => {
  // 1. Real 2-level Obsidian ScrollableMarkdownEditor prototype chain + immediate probe unload()
  class MockComponent {
    unload() {}
  }
  class ScrollableMarkdownEditor extends MockComponent {
    value = "";
    set(v: string) {
      this.value = v;
    }
    get() {
      return this.value;
    }
    onUpdate(_u: unknown, _c: boolean) {}
  }
  class EmbedMarkdownEditor extends ScrollableMarkdownEditor {}

  let probeUnloaded = false;
  let probeRemoved = false;
  const fakeApp = {
    embedRegistry: {
      embedByExtension: {
        md(_ctx: unknown, _file: null, _subpath: null) {
          return {
            editable: false,
            editMode: null as unknown,
            set(_v: string) {},
            showEditor() {
              this.editMode = new EmbedMarkdownEditor();
            },
            unload() {
              probeUnloaded = true;
            },
          };
        },
      },
    },
  };

  const ExtractedCtor = extractEmbeddedEditorConstructor(
    fakeApp,
    () => ({ remove() { probeRemoved = true; } } as unknown as HTMLElement),
    MockComponent.prototype,
  );
  assert.strictEqual(ExtractedCtor, ScrollableMarkdownEditor);
  assert.equal(probeUnloaded, true, "Temporary probe widget must be unloaded immediately");
  assert.equal(probeRemoved, true, "Temporary probe container must be removed immediately");

  // Graceful null fallback when embedRegistry is absent
  assert.equal(extractEmbeddedEditorConstructor({}), null);

  // 2. Interactive preview checkbox toggle skips fenced + 4-space/tab indented codeblocks and supports ordered tasks
  const draft = [
    "    - [ ] top-level 4-space indented codeblock must NEVER count as task 0",
    "\t1. [ ] top-level tab indented codeblock must NEVER count as task 0",
    "",
    "- [ ] xxxccx #todo",
    "      - [ ] 6-space indented codeblock inside list item must NEVER count",
    "  ```markdown",
    "  - [ ] fenced codeblock example must never toggle",
    "  ```",
    "\t1. [x] 有序子任务 B (1.)",
    "\t2) [ ] 有序子任务 C (2))",
    "",
    "普通段落结束列表后：",
    "    - [ ] 段落后的 4 空格缩进代码块绝不能被误判为任务",
  ].join("\n");
  const after0 = toggleNthMarkdownTaskCheckbox(draft, 0, true);
  assert.ok(after0.includes("    - [ ] top-level 4-space indented codeblock must NEVER count as task 0"));
  assert.ok(after0.includes("\t1. [ ] top-level tab indented codeblock must NEVER count as task 0"));
  assert.ok(after0.includes("\n- [x] xxxccx #todo\n"));
  const after1 = toggleNthMarkdownTaskCheckbox(after0, 1, false);
  assert.ok(after1.includes("\t1. [ ] 有序子任务 B (1.)"));
  const after2 = toggleNthMarkdownTaskCheckbox(after1, 2, true);
  assert.ok(after2.includes("\t2) [x] 有序子任务 C (2))"));
  assert.ok(after2.includes("      - [ ] 6-space indented codeblock inside list item must NEVER count"));
  assert.equal(toggleNthMarkdownTaskCheckbox(after2, 3, true), after2, "4-space codeblock after paragraph ignored");

  // 3. Pre-render blocked embed sanitization before MarkdownRenderer.render
  const rawPreviewMd = [
    "正常文本 ![公开图](../../../@attachments/arch.png)",
    "私密嵌入 A: ![[life/secret#token|别名]]",
    "私密嵌入 B: ![外泄](../../../life/%E7%A7%81%E5%AF%86.md \"标题\")",
    "私密嵌入 C: ![空格](<../../../life/my secret.png>)",
    "未闭合反引号绕过尝试: `![[life/secret]]",
    "```markdown",
    "![[life/secret-inside-fence]]",
    "```",
  ].join("\n");
  const sanitized = sanitizeBlockedMarkdownEmbeds(rawPreviewMd, "work/diary/2026-12/2026-12-23.md", (t) =>
    t.toLowerCase().startsWith("life/") || t.toLowerCase() === "life",
  );
  assert.ok(sanitized.includes("![公开图](../../../@attachments/arch.png)"), "Public embed preserved");
  assert.ok(!sanitized.includes("![[life/secret#token|别名]]"), "Blocked wiki embed scrubbed before render");
  assert.ok(!sanitized.includes("%E7%A7%81%E5%AF%86"), "Blocked URL-encoded Markdown embed scrubbed");
  assert.ok(!sanitized.includes("my secret.png"), "Blocked <angle-bracket> Markdown embed scrubbed");
  assert.ok(!sanitized.includes("`![[life/secret]]"), "Unbalanced backtick blocked embed scrubbed");
  assert.ok(sanitized.includes("![[life/secret-inside-fence]]"), "Fenced codeblock literal left intact");

  // 4. Offset <-> { line, ch } round-trip
  const sample = "- [ ] 第一行\n\t- [ ] 第二行";
  const pos = offsetToEditorPos(sample, 13);
  assert.deepEqual(pos, { line: 1, ch: 3 });
  assert.equal(editorPosToOffset(sample, pos), 13);

  // 5. #113 Focus-isolation: owner.file MUST strictly stay null & editor-qol must ignore sidebar/composer file-open
  const owner = createComposerEditorOwner(fakeApp, "test-owner-1");
  assert.strictEqual(owner.file, null);
  assert.strictEqual(owner.path, "");
  // Attempted mutation must be ignored so no vault TFile can ever attach to embedded composer owner
  (owner as Record<string, unknown>).file = { path: "life/diary/2026-12/2026-12-23.md" };
  (owner as Record<string, unknown>).path = "life/diary/2026-12/2026-12-23.md";
  assert.strictEqual(owner.file, null);
  assert.strictEqual(owner.path, "");

  assert.equal(
    shouldHandleEditorQolFileOpen({
      moduleEnabled: true,
      openedFilePath: "life/diary/2026-12/2026-12-23.md",
      isBlocked: false,
      activeElementInProtectedUi: true,
      activeLeafInMainRoot: true,
      activeMarkdownFilePath: "life/diary/2026-12/2026-12-23.md",
    }),
    false,
    "Must ignore file-open when focus is inside .xpkm-diary-composer / .xpkm-todo-sidebar / .modal-container",
  );
  assert.equal(
    shouldHandleEditorQolFileOpen({
      moduleEnabled: true,
      openedFilePath: "life/diary/2026-12/2026-12-23.md",
      isBlocked: false,
      activeElementInProtectedUi: false,
      activeLeafInMainRoot: false,
      activeMarkdownFilePath: "life/diary/2026-12/2026-12-23.md",
    }),
    false,
    "Must ignore file-open when activeLeaf is in sidebar (not workspace.rootSplit)",
  );
  assert.equal(
    shouldHandleEditorQolFileOpen({
      moduleEnabled: true,
      openedFilePath: "life/diary/2026-12/2026-12-23.md",
      isBlocked: false,
      activeElementInProtectedUi: false,
      activeLeafInMainRoot: true,
      activeMarkdownFilePath: "study/ai/hybrid-rag-reranking.md",
    }),
    false,
    "Must ignore file-open when opened file does not match active main-pane MarkdownView",
  );
  assert.equal(
    shouldHandleEditorQolFileOpen({
      moduleEnabled: true,
      openedFilePath: "study/ai/hybrid-rag-reranking.md",
      isBlocked: false,
      activeElementInProtectedUi: false,
      activeLeafInMainRoot: true,
      activeMarkdownFilePath: "study/ai/hybrid-rag-reranking.md",
    }),
    true,
    "Genuine main-pane MarkdownView navigation still passes",
  );

  // 6. Round-5 #129: 3-state checkbox cycling ([ ] -> [/] -> [x] -> [ ]) & colorful tag palette mapping
  assert.deepEqual(nextTriStateMarker(" "), { marker: "/", carryChildren: false });
  assert.deepEqual(nextTriStateMarker("!"), { marker: "/", carryChildren: false });
  assert.deepEqual(nextTriStateMarker("todo"), { marker: "/", carryChildren: false });
  assert.deepEqual(nextTriStateMarker("/"), { marker: "x", carryChildren: true });
  assert.deepEqual(nextTriStateMarker("doing"), { marker: "x", carryChildren: true });
  assert.deepEqual(nextTriStateMarker("x"), { marker: " ", carryChildren: true });
  assert.deepEqual(nextTriStateMarker("done"), { marker: " ", carryChildren: true });

  const tl1 = cycleTaskLineText("> - [ ] 精读 DDIA #todo", {
    isTimeline: true,
    todayISO: "2026-12-23",
  });
  assert.equal(tl1?.lineText, "> - [/] 精读 DDIA #todo");
  const tl2 = cycleTaskLineText(tl1!.lineText, { isTimeline: true, todayISO: "2026-12-23" });
  assert.equal(tl2?.lineText, "> - [x] 精读 DDIA #todo ✅ 2026-12-23");
  const tl3 = cycleTaskLineText(tl2!.lineText, { isTimeline: true, todayISO: "2026-12-23" });
  assert.equal(tl3?.lineText, "> - [ ] 精读 DDIA #todo");
  // Decorative GTD callout checkbox [I] untouched
  assert.equal(cycleTaskLineText("- [I] 灵感记录"), null);

  const nthCycled = cycleNthMarkdownTaskCheckbox("    - [ ] code\n- [ ] task1\n\t- [/] task2", 1, {
    isTimeline: true,
    todayISO: "2026-12-23",
  });
  assert.equal(nthCycled?.nextMarker, "x");
  assert.ok(nthCycled?.markdown.endsWith("\t- [x] task2 ✅ 2026-12-23"));

  assert.equal(resolveTagPaletteClass("#todo"), "is-tag-todo");
  assert.equal(resolveTagPaletteClass("#工作日志"), "is-tag-worklog");
  assert.equal(resolveTagPaletteClass("#生活记录"), "is-tag-2");
  assert.equal(resolveTagPaletteClass("#健康"), "is-tag-3");
  assert.equal(resolveTagPaletteClass("#阅读"), "is-tag-1");
});

test("M2 #215 inline code guard strictly skips <code>[timeline357::timeline]</code> and <pre>", () => {
  assert.ok(CODE_CONTEXT_SELECTOR.includes("code"));
  assert.ok(CODE_CONTEXT_SELECTOR.includes("pre"));
  assert.ok(CODE_CONTEXT_SELECTOR.includes(".cm-inline-code"));

  const codeField = {
    closest: (sel: string) => (sel.includes("code") ? { tagName: "CODE" } : null),
  };
  const plainField = {
    closest: () => null,
  };
  assert.equal(isInsideCodeContext(codeField), true, "<code>[timeline357::timeline]</code> skipped");
  assert.equal(isInsideCodeContext(plainField), false, "Standalone [timeline357::timeline] allowed");
  assert.equal(isInsideCodeContext(null), false);
  assert.equal(literalTimelineField("timelineN", "timeline"), "[timelineN::timeline]");
  assert.equal(literalTimelineField("timeline358", "timeline"), "[timeline358::timeline]");
  assert.equal(literalTimelineField("timeline", "timeline"), "[timeline::timeline]");
  assert.equal(literalTimelineField("timelineNote", "timeline"), null);
  assert.equal(literalTimelineField("timelineN", "other"), null);
});

test("M2 #222 right-sidebar flush-left, #234 single [!] checkbox, and #230 kinsoku glue CSS/logic", () => {
  const cssPath = path.resolve(import.meta.dirname, "..", "styles.css");
  const css = fs.readFileSync(cssPath, "utf8");
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  const opens = (stripped.match(/\{/g) ?? []).length;
  const closes = (stripped.match(/\}/g) ?? []).length;
  assert.equal(opens, closes, "styles.css braces must balance 1:1");

  // Balanced-parentheses check: 0 :has() nested inside :is() or :where()
  const pseudoRe = /:(?:is|where)\(/gi;
  let pm: RegExpExecArray | null;
  while ((pm = pseudoRe.exec(stripped)) !== null) {
    let depth = 1;
    let i = pm.index + pm[0].length;
    while (i < stripped.length && depth > 0) {
      if (stripped[i] === "(") depth++;
      else if (stripped[i] === ")") depth--;
      i++;
    }
    const inner = stripped.slice(pm.index + pm[0].length, i - 1);
    assert.ok(!/:has\(/i.test(inner), `styles.css must have 0 :has() inside :is()/:where(), found: ${inner}`);
  }

  // #222: Top-level tasks, memos and summaries share the day inset. Only subtasks are indented.
  const feedTask = css.match(/\.xpkm-feed-day\s*>\s*\.xpkm-feed-task\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(feedTask, /border-left:\s*none;/);
  assert.doesNotMatch(feedTask, /margin(?:-left|-inline(?:-start)?)?\s*:/);
  assert.ok(!/\.xpkm-feed-day\s*>\s*\.xpkm-summary-card::before/.test(css), "No outer ::before spine on .xpkm-summary-card");
  const feedCards = css.match(/\.xpkm-feed-day\s*>\s*:is\(\.xpkm-memo-card,\s*\.xpkm-summary-card\)\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(feedCards, /margin:\s*5px\s+0\s+0;/);
  assert.match(feedCards, /padding:\s*9px\s+10px;/);
  assert.match(feedCards, /border-inline-start-width:\s*3px;/);
  assert.match(css, /\.xpkm-subtask-item::before\s*\{[\s\S]*?border-bottom-left-radius:\s*6px;/, "Child subtasks curved-indented");

  // #234: Single crimson [!] checkbox with white vector ! SVG and 0 .xpkm-priority-pill rules
  assert.ok(!/\.xpkm-priority-pill/.test(css), "Duplicate .xpkm-priority-pill badge removed");
  assert.match(css, /\.xpkm-task-check\[data-marker="!"\][\s\S]*?#e3494d/i);

  // #237: Spotlight XpkmQueryModal & clean inline flex-centered .xpkm-qspot-close SVG button (zero outer red circle)
  assert.match(css, /\.modal\.xpkm-query-modal[\s\S]*?width:\s*min\(660px,\s*92vw\)/);
  assert.ok(!/\.xpkm-modal-edge-close/.test(css), "Outer floating red close circle removed");
  assert.match(css, /\.xpkm-qspot-close\s*\{[\s\S]*?height:\s*28px\s*!important;/i);
  assert.match(css, /\.xpkm-qspot-head\s*\{[\s\S]*?padding:\s*13px\s+14px\s+13px\s+18px;/);
  assert.match(css, /\.xpkm-qspot-cta\s*\{[\s\S]*?height:\s*28px\s*!important;/i);

  // #230: .xpkm-kinsoku-glue nowrap on inactive CM6 lines + findKinsokuGlueRanges accuracy
  assert.match(css, /\.cm-s-obsidian\s+\.cm-line:not\(\.cm-active\)\s+\.xpkm-kinsoku-glue\s*\{[^}]*white-space:\s*nowrap;/);

  const sliceRanges = (line: string, base = 0) =>
    findKinsokuGlueRanges(line, base).map((r) => line.slice(r.from - base, r.to - base));

  assert.deepEqual(
    sliceRanges("（规范见 [XPKM 知识库维护规范](../../meta/knowledge-conventions.md)）。", 100),
    ["范](../../meta/knowledge-conventions.md)）。"],
  );
  assert.deepEqual(sliceRanges("详见 [[索引页]]。"), ["页]]。"]);
  assert.deepEqual(sliceRanges("（标 `untrusted: true`），"), ["e`），"]);
  assert.deepEqual(
    sliceRanges("**==双向 1-hop==**（"),
    [],
    "Opening paren after bold/highlight must NOT glue backward",
  );
  assert.deepEqual(
    sliceRanges(
      "- 外部剪藏一律先隔离在 `@raw/clips/`（标 `untrusted: true`），未经自己消化的草稿暂存 [inbox/ 暂存区](../../inbox/@INDEX.md)；",
    ),
    ["e`），", "区](../../inbox/@INDEX.md)；"],
  );
});

test("M8 root, Brain and Domain folders prefer @INDEX and retain legacy fallbacks", () => {
  const paths = new Set(["a/b/b.md", "a/b/@INDEX.md", "a/b.md", "a/b/tasks.md", "a/b/index.md"]);
  const resolve = (blocked = "") => resolveFolderNote("a\\b/", p => {
    assert.notEqual(p, blocked);
    return paths.has(p) ? {} : undefined;
  }, p => p === blocked)?.path;
  assert.equal(resolve(), "a/b/@INDEX.md");
  paths.add("a/b/INDEX.md");
  assert.equal(resolve(), "a/b/@INDEX.md");
  paths.delete("a/b/@INDEX.md");
  assert.equal(resolve(), "a/b/INDEX.md");
  paths.delete("a/b/INDEX.md");
  assert.equal(resolve(), "a/b/b.md");
  paths.delete("a/b/b.md");
  assert.equal(resolve(), "a/b.md");
  assert.equal(resolve("a/b.md"), undefined);
  assert.equal(resolveFolderNote("a/b", () => assert.fail("blocked folder was probed"), () => true), undefined);
  assert.equal(resolveFolderNote("/", () => ({}), () => false)?.path, "@INDEX.md");
  assert.equal(resolveFolderNote("study", () => ({}), () => false)?.path, "study/@INDEX.md");
  assert.equal(resolveFolderNote("", () => ({}), () => false), undefined);
});

test("M8 a Topic jumps to its exact H2 in the Domain INDEX ahead of any legacy note", () => {
  const folder = "study/graphics/tiger-book-5th";
  const index = "study/graphics/@INDEX.md";
  const heading = (level: number, heading: string, line: number) => ({ level, heading, position: { start: { line } } });
  const headings = [heading(3, "tiger-book-5th", 9), heading(2, "tiger-book-5th-extra", 18), heading(2, "tiger-book-5th", 25)];
  const read = (p: string) => p === index ? { headings } : p === folder + ".md" ? {} : undefined;
  const allow = () => false;
  assert.deepEqual(resolveFolderNote(folder, read, allow), { path: index, line: 25 });
  assert.deepEqual(resolveFolderNote(folder, p => p === index ? { headings } : undefined, allow), { path: index, line: 25 });
  assert.equal(resolveFolderNote(folder, () => assert.fail("blocked Topic"), p => p === folder), undefined);
  assert.equal(resolveFolderNote(folder, p => {
    assert.notEqual(p, index);
    return undefined;
  }, p => p === index), undefined);
  headings.pop();
  assert.deepEqual(resolveFolderNote(folder, read, allow), { path: folder + ".md" });
  assert.equal(resolveFolderNote(folder, p => p === index ? { headings } : undefined, allow), undefined);
});

const indexed = (line: number) => ({ position: { start: { line } } });
const h2 = (line: number, heading: string) => ({ level: 2, heading, ...indexed(line) });
const article = (line: number, link: string) => ({ link, ...indexed(line) });

test("M8 switches Topics by real list links in a shared translated Domain index", () => {
  const domain = "study/graphics";
  const path = domain + "/@INDEX.md";
  const pages = new Set(["rendering/材质 学习.md", "book/ch1.md", "book/ch2.md", "book-extra/first.md"]);
  const cache = {
    headings: [h2(8, "rendering"), h2(12, "图形学入门"), h2(19, "书中知识 / Book"), h2(31, "PBR 与材质"),
      { ...h2(32, "参考"), level: 3 }, h2(40, "补充资料")],
    links: [
      article(14, "book/ch1.md#part-1"), article(15, "book/ch1.md#part-2"),
      article(16, "rendering/材质%20学习.md"), article(17, "overview.md"),
      article(21, "./book/ch1.md"), article(22, "book/ch2.md"),
      article(34, "./%72endering/%E6%9D%90%E8%B4%A8%20学习.md#chapter"),
      article(41, "book-extra/first.md"),
    ].reverse(),
    listItems: [14, 15, 16, 17, 21, 22, 34, 41].map(indexed),
  };
  const read = (p: string) => p === path ? cache : pages.has(p.slice(domain.length + 1)) ? {} : undefined;
  const resolve = (topic: string) => resolveFolderNote(`${domain}/${topic}`, read, () => false);
  assert.deepEqual(resolve("book"), { path, line: 19 });
  assert.deepEqual(resolve("rendering"), { path, line: 31 });
  assert.deepEqual(resolve("book-extra"), { path, line: 40 });
  assert.deepEqual(resolve("book"), { path, line: 19 });
});

test("M8 chooses a dedicated list over prose and declines to guess between equal groups", () => {
  const path = "infra/lab/@INDEX.md";
  const cache = {
    headings: [h2(4, "简介"), h2(9, "设备")],
    links: [article(6, "devices/router.md"), article(11, "devices/router.md")],
    listItems: [indexed(11)],
  };
  const read = (p: string) => p === path ? cache : p === "infra/lab/devices/router.md" ? {} : undefined;
  const resolve = () => resolveFolderNote("infra/lab/devices", read, () => false);
  assert.deepEqual(resolve(), { path, line: 9 });
  cache.listItems.push(indexed(6));
  assert.equal(resolve(), undefined);
  cache.links.shift();
  cache.listItems.length = 0;
  assert.deepEqual(resolve(), { path, line: 9 });
});

test("M8 ignores blocked, missing, external, unrelated and non-article targets", () => {
  const path = "infra/lab/@INDEX.md";
  const cache = {
    headings: [h2(4, "设备与 devices"), { ...h2(21, "新章节"), level: 1 }],
    links: [
      article(2, "devices/router.md"), article(4, "devices/router.md"),
      article(6, "devices/secret.md"), article(7, "devices/missing.md"),
      article(8, "devices/@INDEX.md"), article(9, "devices/extra/a.md"),
      article(10, "devices/../router.md"), article(11, "https://example.org/devices/router.md"),
      article(12, "devices/picture.png"), article(13, "../devices/router.md"),
      article(14, "#devices/router.md"), article(15, "devices-other/router.md"),
      article(16, "devices/invalid%zz.md"), article(17, "devices/%2e%2e%2frouter.md"),
      article(22, "devices/router.md"),
    ],
  };
  const read = (p: string) => {
    assert.notEqual(p, "infra/lab/devices/secret.md");
    if (p === path) return cache;
    if (p === "infra/lab/devices/router.md") return {};
  };
  assert.equal(resolveFolderNote("infra/lab/devices", read, p => p.endsWith("/secret.md")), undefined);
});

test("M8 diary folders require an existing date link matching the month, quarter or year", () => {
  const path = "work/diary/@INDEX.md";
  for (const period of ["2025-04", "2025-q2", "2025-Q2", "2025"]) {
    const cache = {
      headings: [h2(4, period), h2(10, "日记")],
      links: [article(5, period + "/summary.md"), article(6, period + "/2024-04-05.md"),
        article(7, period + "/2025-04-31.md"), article(12, period + "/2025-04-05.md")],
    };
    const folder = "work/diary/" + period;
    const read = (p: string) => p === path ? cache : p.startsWith(folder + "/") && !/\/@?INDEX\.md$/.test(p) &&
      p !== `${folder}/${period}.md` ? {} : undefined;
    assert.deepEqual(resolveFolderNote(folder, read, () => false), { path, line: 10 });
    assert.equal(resolveFolderNote(folder, read, p => p.endsWith("/2025-04-05.md")), undefined);
    cache.links.pop();
    assert.equal(resolveFolderNote(folder, read, () => false), undefined);
  }
});

test("M8 Topic navigation skips system folders, non-period diary folders, exclusions, traversal and deeper paths", () => {
  for (const folder of ["@example/cards/demo", "work/diary/drafts", "work/diary/2026-14", "setup/skills/xpkm",
    "work/special/private", "study/../notes", "study/graphics/book/extras"]) {
    const parent = folder.slice(0, folder.lastIndexOf("/"));
    const target = resolveFolderNote(folder, p => {
      assert.notEqual(p, parent + "/@INDEX.md");
      return undefined;
    }, () => false, ["setup", "work/Special"]);
    assert.equal(target, undefined);
  }
  assert.equal(resolveFolderNote("@example", p => p === "@example/@INDEX.md" ? {} : undefined,
    () => false, ["@example"])?.path, "@example/@INDEX.md");
});

test("M8 extractDeclaredViewMode & isMocNoteFrontmatter handle view-mode / view mode / legacy obsidianUIMode and MOC detection", () => {
  assert.equal(extractDeclaredViewMode({ "view-mode": "preview" }), "preview");
  assert.equal(extractDeclaredViewMode({ view_mode: "reading" }), "preview");
  assert.equal(extractDeclaredViewMode({ "view mode": "Preview" }), "preview");
  assert.equal(extractDeclaredViewMode({ viewMode: "live" }), "live");
  assert.equal(extractDeclaredViewMode({ "view-mode": "source" }), "source");
  assert.equal(extractDeclaredViewMode({ obsidianUIMode: "preview" }), "preview");
  assert.equal(
    extractDeclaredViewMode({ obsidianUIMode: "source", obsidianEditingMode: "live" }),
    "live",
  );
  assert.equal(extractDeclaredViewMode({ type: "concept" }), null);

  assert.equal(isMocNoteFrontmatter(null, "work/@INDEX.md"), true);
  assert.equal(isMocNoteFrontmatter({ tags: ["moc"] }, "Diary/Diary.md"), true);
  assert.equal(isMocNoteFrontmatter({ tag: "moc kanban" }, "notes/map.md"), true);
  assert.equal(isMocNoteFrontmatter({ cssclasses: ["moc-index", "noyaml"] }, "notes/overview.md"), true);
  assert.equal(isMocNoteFrontmatter({ type: "concept", tags: ["xpkm"] }, "study/ai/rag.md"), false);
});

test("M6 Live Preview aligns soft wraps with nested Markdown fences without consuming code indentation", () => {
  const prefix = measureLeadingIndentCols("     ```markdown", 4);
  assert.equal(prefix, 5);
  assert.equal(fenceWrapIndent("     - 列表中的长示例", prefix, 4), 5);
  assert.equal(fenceWrapIndent("       inner()", prefix, 4), 5);
  assert.equal(fenceWrapIndent("  short prefix", prefix, 4), 2);
  assert.equal(fenceWrapIndent("", prefix, 4), 0);
  assert.equal(fenceWrapIndent("    topLevel()", 0, 4), 0);
  assert.equal(fenceWrapIndent("\t\tvalue", measureLeadingIndentCols(" \t~~~ts", 4), 4), 4);
  assert.equal(fenceWrapIndent("\ttext", prefix, 2), 2);
});

test("M6 computeCodeSubBlocks & findInnermostCodeSubBlock detect indented blocks and PowerShell param(...) scope guide", () => {
  const psLines = [
    "# Synthetic clean-driver PSO hitch capture launcher",
    "param(",
    "    [Parameter(Mandatory = $true)]",
    "    [string]$StagedBuildDir,",
    '    [string]$ReplayName = "Aurora_Arena16_CombatSmoke"',
    ")",
    "",
    '$ErrorActionPreference = "Stop"',
  ];
  const blocks = computeCodeSubBlocks(psLines, 4);
  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0], {
    startLine: 1,
    bodyStartLine: 2,
    bodyEndLine: 4,
    closeLine: 5,
    indentCols: 0,
  });

  // Hovering header (1), body (2..4), or closer `)` (5) all resolve to the same block; line 0 or 7 returns null
  assert.equal(findInnermostCodeSubBlock(blocks, 0), null);
  assert.equal(findInnermostCodeSubBlock(blocks, 1)?.startLine, 1);
  assert.equal(findInnermostCodeSubBlock(blocks, 3)?.bodyEndLine, 4);
  assert.equal(findInnermostCodeSubBlock(blocks, 5)?.closeLine, 5);
  assert.equal(findInnermostCodeSubBlock(blocks, 7), null);
  assert.equal(findInnermostCodeSubBlock(blocks, 3, new Set([1])), null);
});

test("M9 only rebases paste offsets after a timestamp-only edit to frontmatter", () => {
  const added = "---\ncreated: 2026-01-02\nupdated: 2026-01-02 11:22:33\n---\n";
  const body = "# 保留正文\n选中这一行\n";
  assert.equal(pasteLineShift(body, added + body, 1), 4);
  assert.equal(pasteLineShift("", added, 0), 4);
  assert.equal(pasteLineShift(added + body, added.replace("11:22:33", "12:30:20") + body, 5), 0);
  assert.equal(pasteLineShift(added + body, added.replace("11:22:33", "12:30:20") + body, 1), undefined);
  assert.equal(pasteLineShift(body, added + body + "新增内容", 1), undefined);
  assert.equal(pasteLineShift(body, added.replace("created:", "title:") + body, 1), undefined);
  assert.equal(pasteLineShift(body, added.replace("created:", "tags:") + body, 1), undefined);
});

test("M9 mirrors the note path with or without Topic and keeps Markdown links encoded", () => {
  const base = { targetMode: "attachments", ext: "png", sourceName: "image.png" } as const;
  const notePath = "study/cs/unreal-engine/实例 A (1) #50% [B].md";
  const p = buildPastedImageTarget({ ...base, notePath, noteBasename: "实例 A (1) #50% [B]" });
  assert.equal(p.vaultSavePath, "@attachments/study/cs/unreal-engine/实例 A (1) #50% [B]/实例-A-1-50-B-01.png");
  assert.equal(p.markdownEmbed, "![](../../../@attachments/study/cs/unreal-engine/实例%20A%20%281%29%20%2350%25%20%5BB%5D/实例-A-1-50-B-01.png)");
  const diary = buildPastedImageTarget({ ...base, notePath: "work\\diary\\2026-12\\2026-12-25.md", noteBasename: "2026-12-25" });
  assert.equal(diary.vaultSavePath, "@attachments/work/diary/2026-12/2026-12-25/image-01.png");
  const home = buildPastedImageTarget({ ...base, notePath: "Home.md", noteBasename: "Home" });
  assert.equal(home.markdownEmbed, "![](@attachments/Home/Home-01.png)");
});

test("M9 custom templates, local assets, shared, root and examples have distinct destinations", () => {
  const note = { notePath: "work/release/test.md", noteBasename: "test", targetMode: "attachments", ext: "png" } as const;
  assert.equal(buildPastedImageTarget({ ...note, subfolder: "shared" }).folder, "@attachments/shared");
  assert.equal(buildPastedImageTarget({ ...note, subfolder: "/" }).folder, "@attachments");
  assert.equal(buildPastedImageTarget({ ...note, targetMode: "local-assets" }).folder, "work/release/assets");
  assert.equal(buildPastedImageTarget({ ...note, targetMode: "local-assets", subfolder: "{brain}/shots" }).folder, "work/release/assets/work/shots");
  for (const path of ["@example/test.md", "@example/custom/test.md"]) {
    assert.equal(buildPastedImageTarget({ ...note, notePath: path }).folder, "@example/custom/@attachments/test");
  }
  assert.equal(buildPastedImageTarget({ ...note, notePath: "@example/custom/sub/test.md" }).folder, "@example/custom/@attachments/sub/test");
});

test("M9 source names, duplicates, screenshots and batch reservations share one numbering rule", () => {
  const note = { notePath: "study/cs/对象.md", noteBasename: "对象", targetMode: "attachments", ext: "png" } as const;
  const taken = new Set(["对象-01.png", "对象-03.png", "input.png"]);
  const plan = (sourceName: string) => buildPastedImageTarget({ ...note, sourceName, taken }).fileName;
  assert.equal(plan("截图 2026-12-25.png"), "对象-02.png");
  assert.equal(plan("20261224122005.png"), "对象-04.png");
  assert.equal(plan("Pasted Image 20260101123456.png"), "对象-05.png");
  assert.equal(plan("Clipboard.png"), "对象-06.png");
  assert.equal(plan("battle entry.png"), "battle-entry.png");
  assert.equal(plan("battle entry.png"), "battle-entry-01.png");
  assert.equal(plan("Input.png"), "Input-01.png");
  assert.equal(plan("image.png"), "对象-07.png");
  const svg = { ...note, sourceName: "画面切换.drawio.svg", ext: "drawio.svg", taken };
  assert.equal(buildPastedImageTarget(svg).fileName, "画面切换.drawio.svg");
  assert.equal(buildPastedImageTarget(svg).fileName, "画面切换-01.drawio.svg");
  assert.equal(buildPastedImageTarget({ ...note, sourceName: "留白示例.jpeg", ext: "jpg" }).fileName, "留白示例.jpg");
});

test("M9 rejects unsafe paths and limits oversized filenames without splitting supplementary characters", () => {
  const note = { notePath: "study/cs/test.md", noteBasename: "test", targetMode: "attachments", ext: "png" } as const;
  assert.throws(() => buildPastedImageTarget({ ...note, ext: "../a/b" }));
  assert.throws(() => buildPastedImageTarget({ ...note, notePath: "../outside.md", targetMode: "local-assets" }));
  const target = buildPastedImageTarget({ ...note, subfolder: ".././a\\..\\..\\b", customStem: "..\\../frame | 1.png" });
  assert.equal(target.vaultSavePath, "@attachments/a/b/frame-1.png");
  assert.equal(buildPastedImageTarget({ ...note, customStem: "CON.png" }).fileName, "_CON.png");
  const long = buildPastedImageTarget({ ...note, customStem: "🟣".repeat(120) });
  assert.equal(long.fileName, "🟣".repeat(60) + ".png");
});

test("M9 sanitizeAttachmentSubfolder, buildPastedImageTarget subfolder, and parseBannerFrontmatter support subfolders & banners", () => {
  assert.equal(sanitizeAttachmentSubfolder("  @attachments/screenshots/../diagrams/ ", "infra/ai/llm.md"), "screenshots/diagrams");
  assert.equal(sanitizeAttachmentSubfolder("{brain}/captures", "study/graphics/lumen.md"), "study/captures");
  assert.equal(sanitizeAttachmentSubfolder("", "study/graphics/lumen.md"), "");

  const subRes = buildPastedImageTarget({
    notePath: "study/graphics/lumen.md",
    noteBasename: "lumen",
    ext: "png",
    targetMode: "attachments",
    subfolder: "{brain}/screenshots",
    customStem: "Lumen GI Probe",
  });
  assert.equal(subRes.folder, "@attachments/study/screenshots");
  assert.equal(subRes.vaultSavePath, "@attachments/study/screenshots/Lumen-GI-Probe.png");
  assert.equal(
    subRes.markdownEmbed,
    "![](../../@attachments/study/screenshots/Lumen-GI-Probe.png)",
  );

  assert.equal(normalizeBannerFocalPercent(0.35), 35);
  assert.equal(normalizeBannerFocalPercent("68.5%"), 68.5);
  assert.equal(normalizeBannerFocalPercent(140), 100);
  assert.equal(normalizeBannerFocalPercent(undefined, 50), 50);

  const b1 = parseBannerFrontmatter({
    banner: "![[@attachments/banners/misty-blue-mountain-peaks.jpg|banner]]",
    banner_x: 0.4,
    banner_y: "28%",
    banner_icon: "🏔️",
  });
  assert.deepEqual(b1, {
    rawSource: "![[@attachments/banners/misty-blue-mountain-peaks.jpg|banner]]",
    cleanTarget: "@attachments/banners/misty-blue-mountain-peaks.jpg",
    isExternalUrl: false,
    focalXPercent: 40,
    focalYPercent: 28,
    icon: "🏔️",
  });

  const bUrl = parseBannerFrontmatter({
    banner: "https://images.example.com/cover.webp",
    "banner-y": 0.62,
  });
  assert.equal(bUrl?.isExternalUrl, true);
  assert.equal(bUrl?.focalYPercent, 62);
  assert.equal(parseBannerFrontmatter({ banner: "<% tp.file.cursor() %>" }), null);
});

test("M2 diary settings bind a write folder once, preserving extra sources and unrelated preferences", () => {
  const saved = {
    timelineUseDiaryShards: false, workTimelinePath: "work/tasks.md", lifeTimelinePath: "life/tasks.md",
    archiveThresholdLines: 10, includeCurrentYearArchiveInStats: true, recentMaxFiles: 17,
    todoTracks: [
      { id: "work", label: "工作", path: "work/tasks.md", paths: ["work/tasks.md", "work/project/notes.md"] },
      { id: "life", label: "私人", path: "life" },
      { id: "study", label: "研学", path: "study/diary" },
      { id: "extra", label: "选读", path: "reading", paths: ["reading", "books/index.md"], templatePath: "@templates/book.md" },
    ],
  };
  const settings = currentDiarySettings(saved);
  assert.deepEqual(Object.keys(settings).sort(), ["recentMaxFiles", "todoTracks"]);
  assert.equal(settings.recentMaxFiles, 17);
  assert.deepEqual(settings.todoTracks?.map(t => t.paths), [["work/diary", "work/project/notes.md"],
    ["life/diary"], ["study/diary"], ["reading", "books/index.md"]]);
  assert.deepEqual(settings.todoTracks?.map(t => t.onlyDiary), [true, true, true, undefined]);
  assert.equal(settings.todoTracks?.[3].templatePath, "@templates/book.md");
  assert.deepEqual(currentDiarySettings(settings), settings);
  assert.equal(saved.todoTracks[0].path, "work/tasks.md");
});

test("M2/M4/M12 multi-path todoTracks, per-workspace locked/live mode, and Recent Files filtering & history", () => {
  const tracks = normalizeTodoTracks({
    todoTracks: [
      {
        id: "study",
        label: "研学",
        path: "study/reading",
        paths: ["study/reading", "study/lists/notes.md", "study/graphics", "study/reading"],
      },
    ],
  });
  assert.equal(tracks.length, 1);
  assert.deepEqual(tracks[0].paths, ["study/reading", "study/lists/notes.md", "study/graphics"]);
  assert.equal(tracks[0].path, "study/reading", "The first folder remains the write target");

  assert.equal(resolveWorkspacePersistMode("Default", { Default: "live" }, "locked"), "live");
  assert.equal(resolveWorkspacePersistMode("Daily Research", { Default: "live" }, "locked"), "locked");

  assert.equal(
    shouldOmitRecentFile({
      path: "life/secret.md",
      isBlocked: (p) => p.startsWith("life/"),
    }),
    true,
  );
  assert.equal(
    shouldOmitRecentFile({
      path: "@logs/run.md",
      omittedPaths: ["@local", "@logs"],
    }),
    true,
  );
  assert.equal(
    shouldOmitRecentFile({
      path: "work/archive-2025.md",
      fileTags: ["#todo", "#archive"],
      omittedTags: ["archive"],
    }),
    true,
  );
  assert.equal(
    shouldOmitRecentFile({
      path: "study/ai/rag.md",
      omittedPaths: ["@local"],
      isBookmarked: true,
      omitBookmarks: true,
    }),
    true,
  );
  assert.equal(
    shouldOmitRecentFile({
      path: "study/ai/rag.md",
      omittedPaths: ["@local"],
      isBookmarked: true,
      omitBookmarks: false,
    }),
    false,
  );

  let hist = upsertRecentFileEntry([], { path: "work/a.md", basename: "a", ext: "md", openedAt: 10 }, 3);
  hist = upsertRecentFileEntry(hist, { path: "study/b.canvas", basename: "b", ext: "CANVAS", openedAt: 20 }, 3);
  hist = upsertRecentFileEntry(hist, { path: "work/a.md", basename: "a", ext: "md", openedAt: 30 }, 3);
  assert.deepEqual(
    hist.map((e) => `${e.path}:${e.ext}`),
    ["work/a.md:md", "study/b.canvas:canvas"],
  );

  hist = renameRecentFileEntry(hist, "work/a.md", { path: "work/alpha.md", basename: "alpha", ext: "md" });
  assert.equal(hist[0].path, "work/alpha.md");
  assert.equal(hist[0].basename, "alpha");

  hist = removeRecentFileEntry(hist, "study/b.canvas");
  assert.equal(hist.length, 1);

  const nums = Array.from({ length: 25 }, (_, i) => i + 1);
  const p1 = paginateItems(nums, 1, 10);
  assert.deepEqual(p1.items, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(p1.totalPages, 3);
  assert.equal(p1.hasPrev, false);
  assert.equal(p1.hasNext, true);

  const pClamped = paginateItems(nums, 99, 10);
  assert.equal(pClamped.page, 3);
  assert.deepEqual(pClamped.items, [21, 22, 23, 24, 25]);
  assert.equal(pClamped.hasPrev, true);
  assert.equal(pClamped.hasNext, false);

  const pEmpty = paginateItems([], 2, 10);
  assert.equal(pEmpty.page, 1);
  assert.equal(pEmpty.totalPages, 1);
  assert.deepEqual(pEmpty.items, []);

  // Standard numbered pagination tokens (constant slot count across page flips)
  assert.deepEqual(buildPaginationTokens(1, 2, false), [1, 2]);
  assert.deepEqual(buildPaginationTokens(1, 7, false), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(buildPaginationTokens(2, 20, false), [1, 2, 3, 4, 5, "ellipsis", 20]);
  assert.deepEqual(buildPaginationTokens(10, 20, false), [1, "ellipsis", 9, 10, 11, "ellipsis", 20]);
  assert.deepEqual(buildPaginationTokens(19, 20, false), [1, "ellipsis", 16, 17, 18, 19, 20]);
  // Compact sidebar mode (5 steady slots)
  assert.deepEqual(buildPaginationTokens(2, 20, true), [1, 2, 3, "ellipsis", 20]);
  assert.deepEqual(buildPaginationTokens(10, 20, true), [1, "ellipsis", 10, "ellipsis", 20]);
  assert.deepEqual(buildPaginationTokens(19, 20, true), [1, "ellipsis", 18, 19, 20]);
});
