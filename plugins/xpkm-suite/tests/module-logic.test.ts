import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  CODE_CONTEXT_SELECTOR,
  LEGACY_AD_TYPES,
  buildMarkdownOutline,
  buildPastedImageTarget,
  buildTocItems,
  computeCodeSubBlocks,
  createComposerEditorOwner,
  cycleNthMarkdownTaskCheckbox,
  cycleTaskLineText,
  editorPosToOffset,
  extractDeclaredViewMode,
  extractEmbedCandidatePaths,
  extractEmbeddedEditorConstructor,
  findGutterLineAtOffset,
  findInnermostCodeSubBlock,
  findKinsokuGlueRanges,
  formatCodeLanguageLabel,
  indentComposerSelection,
  isInsideCodeContext,
  isMocNoteFrontmatter,
  isTimelineFrontmatter,
  nextTriStateMarker,
  normalizeBannerFocalPercent,
  normalizeLegacyAdSource,
  normalizeXpkmQueryJson,
  offsetToEditorPos,
  paginateItems,
  buildPaginationTokens,
  parseBannerFrontmatter,
  parseImageAltModifiers,
  parseLegacyAdBlock,
  removeRecentFileEntry,
  renameRecentFileEntry,
  resolveAnnualTimelineMetrics,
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
import { normalizeTodoTracks } from "../src/types.ts";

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
});

test("M9 buildPastedImageTarget & parseImageAltModifiers handle @attachments, custom stems, and |left|100%|px syntax", () => {
  const res = buildPastedImageTarget({
    notePath: "infra/ai-services/Local LLM Gateway.md",
    noteBasename: "Local LLM Gateway",
    ext: "png",
    targetMode: "attachments",
    timestampCompact: "20261223-013000",
  });
  assert.equal(res.vaultSavePath, "@attachments/Local-LLM-Gateway-20261223-013000.png");
  assert.equal(
    res.markdownEmbed,
    "![](../../@attachments/Local-LLM-Gateway-20261223-013000.png)",
  );

  const customRes = buildPastedImageTarget({
    notePath: "study/graphics/lumen.md",
    noteBasename: "lumen",
    ext: "png",
    targetMode: "attachments",
    timestampCompact: "20261223-013000",
    customStem: "Lumen Reflection Benchmark.png",
    altText: "|center|75%",
  });
  assert.equal(customRes.vaultSavePath, "@attachments/Lumen-Reflection-Benchmark.png");
  assert.equal(
    customRes.markdownEmbed,
    "![|center|75%](../../@attachments/Lumen-Reflection-Benchmark.png)",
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

test("M5 isTimelineFrontmatter detects type: timeline and cssclasses: timeline / thino-timeline", () => {
  assert.equal(isTimelineFrontmatter({ type: "timeline" }), true);
  assert.equal(isTimelineFrontmatter({ type: "Timeline" }), true);
  assert.equal(isTimelineFrontmatter({ cssclasses: ["timeline"] }), true);
  assert.equal(isTimelineFrontmatter({ cssclasses: ["wide-page", "thino-timeline"] }), true);
  assert.equal(isTimelineFrontmatter({ cssclass: "thino-timeline custom" }), true);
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

test("M2 Thino Composer toggleComposerChecklistLine & indentComposerSelection cycle [ ] / [!] and indent subtasks", () => {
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

test("M2 Live-Preview Thino Composer helpers: extractEmbeddedEditorConstructor, toggleNthMarkdownTaskCheckbox, and pos/offset conversion", () => {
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
    "正常文本 ![公开图](../_attachments/arch.png)",
    "私密嵌入 A: ![[life/secret#token|别名]]",
    "私密嵌入 B: ![外泄](../life/%E7%A7%81%E5%AF%86.md \"标题\")",
    "私密嵌入 C: ![空格](<../life/my secret.png>)",
    "未闭合反引号绕过尝试: `![[life/secret]]",
    "```markdown",
    "![[life/secret-inside-fence]]",
    "```",
  ].join("\n");
  const sanitized = sanitizeBlockedMarkdownEmbeds(rawPreviewMd, "work/todo-timeline.md", (t) =>
    t.toLowerCase().startsWith("life/") || t.toLowerCase() === "life",
  );
  assert.ok(sanitized.includes("![公开图](../_attachments/arch.png)"), "Public embed preserved");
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
  (owner as Record<string, unknown>).file = { path: "life/todo-timeline.md" };
  (owner as Record<string, unknown>).path = "life/todo-timeline.md";
  assert.strictEqual(owner.file, null);
  assert.strictEqual(owner.path, "");

  assert.equal(
    shouldHandleEditorQolFileOpen({
      moduleEnabled: true,
      openedFilePath: "life/todo-timeline.md",
      isBlocked: false,
      activeElementInProtectedUi: true,
      activeLeafInMainRoot: true,
      activeMarkdownFilePath: "life/todo-timeline.md",
    }),
    false,
    "Must ignore file-open when focus is inside .xpkm-thino-composer / .xpkm-todo-sidebar / .modal-container",
  );
  assert.equal(
    shouldHandleEditorQolFileOpen({
      moduleEnabled: true,
      openedFilePath: "life/todo-timeline.md",
      isBlocked: false,
      activeElementInProtectedUi: false,
      activeLeafInMainRoot: false,
      activeMarkdownFilePath: "life/todo-timeline.md",
    }),
    false,
    "Must ignore file-open when activeLeaf is in sidebar (not workspace.rootSplit)",
  );
  assert.equal(
    shouldHandleEditorQolFileOpen({
      moduleEnabled: true,
      openedFilePath: "life/todo-timeline.md",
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

  // #222: No outer left spine on .xpkm-feed-task / .xpkm-summary-card, tasks & summary tucked inside date capsule, subtasks curved-indented
  assert.match(css, /\.xpkm-feed-day\s*>\s*\.xpkm-feed-task\s*\{[\s\S]*?border-left:\s*none;/);
  assert.ok(!/\.xpkm-feed-day\s*>\s*\.xpkm-summary-card::before/.test(css), "No outer ::before spine on .xpkm-summary-card");
  assert.match(css, /\.xpkm-feed-day\s*>\s*\.xpkm-summary-card\s*\{[^}]*margin:\s*5px\s+0\s+0\s+6px;/);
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
      "- 外部剪藏一律先隔离在 `@raw/clips/`（标 `untrusted: true`），未经自己消化的草稿暂存 [inbox/ 暂存区](../../inbox/INDEX.md)；",
    ),
    ["e`），", "区](../../inbox/INDEX.md)；"],
  );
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

  assert.equal(isMocNoteFrontmatter(null, "work/INDEX.md"), true);
  assert.equal(isMocNoteFrontmatter({ tags: ["moc"] }, "Diary/Diary.md"), true);
  assert.equal(isMocNoteFrontmatter({ tag: "moc kanban" }, "notes/map.md"), true);
  assert.equal(isMocNoteFrontmatter({ cssclasses: ["moc-index", "noyaml"] }, "notes/overview.md"), true);
  assert.equal(isMocNoteFrontmatter({ type: "concept", tags: ["xpkm"] }, "study/ai/rag.md"), false);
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
    timestampCompact: "20261223-203000",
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

test("M2/M4/M12 multi-path todoTracks, per-workspace locked/live mode, and Recent Files filtering & history", () => {
  const tracks = normalizeTodoTracks({
    todoTracks: [
      {
        id: "study",
        label: "研学",
        path: "study/reading",
        paths: ["study/reading", "study/todo-timeline.md", "study/graphics", "study/reading"],
      },
    ],
  });
  assert.equal(tracks.length, 1);
  assert.deepEqual(tracks[0].paths, ["study/reading", "study/todo-timeline.md", "study/graphics"]);
  assert.equal(tracks[0].path, "study/todo-timeline.md", "First .md path chosen as primary write target");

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
