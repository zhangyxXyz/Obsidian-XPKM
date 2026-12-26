import test from "node:test";
import assert from "node:assert/strict";
import {
  computeEncodedRelativeLink,
  getDayOfYear,
  getDaysInYear,
  getISOWeekInfo,
  isArchivedNote,
  isLeapYear,
  isSystemNonNotePath,
  slugifyHeading,
  stripHeadingMarkdown,
  stripObsidianNoise,
} from "../src/utils/markdown.ts";

test("M10 preserves archived timestamps and still tracks edits to working notes and diaries", () => {
  assert.equal(isArchivedNote({ status: "archived" }), true);
  assert.equal(isArchivedNote({ status: " Archived " }), true);
  for (const fm of [{}, { status: "current" }, { status: "stale" }, { type: "diary" }, { type: "timeline" }]) {
    assert.equal(isArchivedNote(fm), false);
  }
});

test("M10 leaves installed guides, skills, template sources and navigation unchanged", () => {
  for (const path of [
    "setup/getting-started.md", "setup/usage.md", "setup/troubleshooting.md",
    "setup/model-access.md", "setup/obsidian-cli.md", "setup/workspace-tools.md", "setup/nas-retrieval.md", "setup/knowledge-architecture.md",
    "setup\\skills\\xpkm\\SKILL.md", "setup/obsidian/templates/diary.md",
    "setup/tools/xpkm/README.md", "@templates/diary.md", "_raw/text.md",
    "@example/02-media-images-and-codeview.md", "@example/sample-cards/card.md", "@example/custom/my-example.md",
    "Home.md", "@INDEX.md", "work/diary/2026-12/@INDEX.md",
  ]) assert.equal(isSystemNonNotePath(path), true, path);
  for (const path of ["setup/personal-guide.md", "work/project/usage.md", "life/diary/2026-12/2026-12-23.md"]) {
    assert.equal(isSystemNonNotePath(path), false, path);
  }
});

test("stripObsidianNoise strips %% ... %% inline metadata and [timelineN::timeline] markers", () => {
  const raw =
    "> [!thino] 2025/12/23 22:32:26 %% [id::6f6fcdcda798b63f] [thinoType::JOURNAL] %% [timeline95::timeline] 正文内容";
  const cleaned = stripObsidianNoise(raw);
  assert.equal(cleaned.includes("6f6fcdcda798b63f"), false);
  assert.equal(cleaned.includes("timeline95"), false);
  assert.equal(cleaned.includes("正文内容"), true);
});

test("computeEncodedRelativeLink calculates depth-accurate URL-encoded relative links", () => {
  assert.equal(
    computeEncodedRelativeLink(
      "study/graphics/ue-rendering/nanite.md",
      "@attachments/20261223-120000-nanite (1).png",
    ),
    "../../../@attachments/20261223-120000-nanite%20%281%29.png",
  );
  assert.equal(
    computeEncodedRelativeLink("Home.md", "@attachments/arch.png"),
    "@attachments/arch.png",
  );
  assert.equal(
    computeEncodedRelativeLink("infra/ai-services/llm.md", "infra/home-lab/nas.md"),
    "../home-lab/nas.md",
  );
  assert.equal(
    computeEncodedRelativeLink("Work/Notes/a.md", "work/Notes/b.md"),
    "../../work/Notes/b.md",
    "Case-sensitive directory segments preserved on Linux/FnOS",
  );
  assert.equal(getISOWeekInfo(new Date(2025, 0, 2)).code, "2025-W01");
  assert.equal(getISOWeekInfo(new Date(2025, 11, 29)).code, "2026-W01");
});

test("stripHeadingMarkdown, slugifyHeading, and leap-year annual progress helpers work accurately", () => {
  assert.equal(
    stripHeadingMarkdown("1.2 **混合精排** 与 `d3-nano` [架构](arch.md) ==重点=="),
    "1.2 混合精排 与 d3-nano 架构 重点",
  );
  assert.equal(slugifyHeading("Section 1: 本地 LLM 服务"), "section-1-本地-llm-服务");

  assert.equal(isLeapYear(2024), true);
  assert.equal(getDaysInYear(2024), 366);
  assert.equal(isLeapYear(2025), false);
  assert.equal(getDaysInYear(2025), 365);
  assert.equal(getDayOfYear(new Date(2023, 0, 13)), 13);
});
