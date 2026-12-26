import { Modal, Platform, setIcon } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import type { XpkmModule } from "../types.ts";
import { assertVaultRealpathBoundary } from "../services/font-loader.ts";
import { normalizeXpkmQueryJson, selectXpkmScript } from "../utils/module-logic.ts";
import { runLocalQuickSearch } from "./home-dashboard.ts";
import { div, el, halt, mkBtn, mountOuterCornerModalClose, on, openGuardedModal, qs, qsa, span, stripNativeModalClose, toast, setTip } from "../utils/ui.ts";

declare const __XPKM_ENGINE_DIGEST__: string;
declare const __XPKM_INDEX_BOOTSTRAP__: string;

interface CliExecOutcome {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function getVaultBasePath(host: XpkmSuiteHost): string | null {
  if (!Platform.isDesktopApp) return null;
  // Strictly bind CLI execution to the open Obsidian vault so CLI and UI enforce identical @local/config.yaml!
  const adapter = host.app.vault.adapter as unknown as { getBasePath?: () => string };
  return typeof adapter.getBasePath === "function" ? adapter.getBasePath() : null;
}

function resolveXpkmScriptPath(host: XpkmSuiteHost): string | null {
  const vaultBase = getVaultBasePath(host);
  if (!vaultBase || !host.cfg.isReady() || host.fc()) return null;
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");

  return selectXpkmScript(
    vaultBase,
    host.st.getState().cliOverrides.xpkmScriptPath,
    path,
    (file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true,
    (rel) => assertVaultRealpathBoundary(vaultBase, rel, (p) => host.cfg.isPathBlocked(p)),
  );
}

function sanitizeDiagnosticReport(
  host: XpkmSuiteHost,
  cmd: "lint" | "doctor" | "index",
  rawStdout: string,
): string {
  try {
    const parsed = JSON.parse(rawStdout) as Record<string, unknown>;
    if (cmd === "lint" && Array.isArray(parsed.issues)) {
      const safeIssues = parsed.issues.filter((iss) => {
        if (!iss || typeof iss !== "object") return false;
        const pid = String((iss as Record<string, unknown>).page_id ?? "");
        const msg = String((iss as Record<string, unknown>).message ?? "");
        return (
          (!pid || !host.blk(pid)) &&
          !host.ref(msg)
        );
      });
      return JSON.stringify(
        { mode: parsed.mode, scanned_pages: parsed.scanned_pages, summary: parsed.summary, issues: safeIssues },
        null,
        2,
      );
    }
    if (cmd === "doctor") {
      const safeChecks = Array.isArray(parsed.checks)
        ? parsed.checks.map((c) => {
            if (!c || typeof c !== "object") return c;
            const obj = c as Record<string, unknown>;
            const chkName = String(obj.check ?? "");
            const detail = String(obj.detail ?? "");
            if (chkName.includes("blocked") || host.ref(detail)) {
              return {
                check: chkName,
                status: obj.status,
                detail: `[redacted: ${host.cfg.getBlockedPaths().length} active rules]`,
              };
            }
            return { check: chkName, status: obj.status, detail };
          })
        : [];
      return JSON.stringify({ ok: parsed.ok, summary: parsed.summary, checks: safeChecks }, null, 2);
    }
    if (cmd === "index") {
      return JSON.stringify(
        {
          total_pages: parsed.total_pages,
          added_pages: parsed.added_pages,
          updated_pages: parsed.updated_pages,
          deleted_pages: parsed.deleted_pages,
          total_chunks: parsed.total_chunks,
          embedded_chunks: parsed.embedded_chunks,
          pending_vectors: parsed.pending_vectors,
          elapsed_ms: parsed.elapsed_ms,
        },
        null,
        2,
      );
    }
  } catch {
    // Fallback for non-JSON output
  }
  return host.ref(rawStdout)
    ? "[Diagnostic output redacted by blocked_paths policy]"
    : rawStdout.trim();
}

const FC_BANNER = "⚠️ 隐私配置处于保守阻断模式 (Fail-Closed)，已暂停检索。";
const PH_QUICK = "搜索标题、路径或 #标签…";
const PH_ADV = "输入关键词或问题，回车深度检索…";

class XpkmQueryModal extends Modal {
  #h: XpkmSuiteHost;
  #b: XpkmBridgeModule;
  #q: string;
  #m: "quick" | "advanced";
  #ac: AbortController | null = null;
  #up: (() => void) | null = null;
  #s = 0;

  constructor(
    host: XpkmSuiteHost,
    bridge: XpkmBridgeModule,
    initialQuery = "",
    initialMode: "quick" | "advanced" = "quick",
  ) {
    super(host.app);
    this.#h = host;
    this.#b = bridge;
    this.#q = initialQuery;
    this.#m = initialMode;
  }

  onOpen(): void {
    const host = this.#h;
    const canCli = host.canCli();
    const { contentEl, modalEl } = this;
    modalEl.addClass("xpkm-query-modal-shell", "xpkm-query-modal");
    contentEl.empty();
    contentEl.addClass("xpkm-suite", "xpkm-query-modal", "xpkm-query-root");
    mountOuterCornerModalClose(this);
    stripNativeModalClose(this);

    const headBar = div(contentEl, "xpkm-qspot-head");
    setIcon(span(headBar, "xpkm-qspot-icon"), "search");
    const input = el(headBar, "input", "xpkm-qspot-input xpkm-search-input", undefined, {
      type: "text",
      spellcheck: "false",
    });
    input.value = this.#q;

    const pill = div(headBar, "xpkm-qmode-pill");
    const btnQuick = mkBtn(pill, "xpkm-qmode-btn is-quick", "快搜", () => setMode("quick", true));
    const btnAdv = mkBtn(pill, "xpkm-qmode-btn is-adv", "高级", () => setMode("advanced", true));
    if (!canCli) pill.remove();
    mkBtn(headBar, "xpkm-qspot-cta", canCli ? "搜索 ↵" : "搜索", () => {
      if (this.#m === "advanced") void runAdv();
      else if (canCli && input.value.trim() && openFns[selIdx]) openFns[selIdx]();
      else void renderLocalOrRecent("quick");
    });
    span(headBar, "xpkm-qspot-sep");
    const closeBtn = el(headBar, "button", "xpkm-qspot-close", undefined, {
      type: "button",
      "aria-label": "关闭 (Esc)",
    });
    setIcon(closeBtn, "x");
    setTip(closeBtn, "关闭 (Esc)");
    on(closeBtn, "mousedown", halt);
    on(closeBtn, "click", (ev: MouseEvent) => {
      halt(ev, true);
      this.close();
    });

    const metaRow = div(contentEl, "xpkm-query-meta");
    const metaLbl = span(metaRow, "xpkm-query-meta-lbl");
    const metaTags = div(metaRow, "xpkm-query-meta-tags");
    if (canCli) for (const eng of ["FTS5", "Vector", "d3-nano"]) {
      span(metaTags, "xpkm-engine-chip", eng);
    }

    const resultsEl = div(contentEl, "xpkm-query-results");

    const footer = div(contentEl, "prompt-instructions xpkm-ws-instructions xpkm-query-footer");
    for (const [k, d] of [
      ["↑↓", "选择"],
      ["↵", "打开/搜索"],
      ["Tab", "切换模式"],
      ["Esc", "关闭"],
    ] as const) {
      if (!canCli && k === "Tab") continue;
      const inst = div(footer, "prompt-instruction");
      el(inst, "kbd", "prompt-instruction-command", k);
      span(inst, "", d);
    }

    let selIdx = 0;
    let openFns: (() => void)[] = [];
    let lastAdvQ: string | null = null;
    let qTimer: ReturnType<typeof setTimeout> | null = null;

    const syncSelection = () => {
      qsa(resultsEl, ".xpkm-qhit-card").forEach((c, idx) => {
        const active = idx === selIdx;
        c.toggleClass("is-selected", active);
        if (active) c.scrollIntoView({ block: "nearest" });
      });
    };

    const filterNbs = <T extends { pageId: string; label: string }>(arr: T[]) =>
      arr.filter((nb) => !host.blk(nb.pageId) && !host.ref(nb.label));

    const mkHitCard = (idx: number, act: () => void) => {
      const card = div(resultsEl, "xpkm-qhit-card");
      card.setAttr("tabindex", "0");
      openFns.push(act);
      on(card, "mousemove", () => {
        if (selIdx !== idx) {
          selIdx = idx;
          syncSelection();
        }
      });
      on(card, "click", act);
      return card;
    };

    const openGuarded = (pageId: string, policyVer: number, line0?: number) => {
      if (policyVer !== host.cfg.getPolicyVersion() || host.blk(pageId)) {
        toast("🔒 隐私策略已变更或目标受保护，已取消打开");
        return;
      }
      void host.go(pageId, line0);
      this.close();
    };

    const renderLocalOrRecent = async (forMode: "quick" | "advanced") => {
      this.#ac?.abort();
      const seq = ++this.#s;
      await host.cfg.whenIdle();
      if (seq !== this.#s) return;

      if (!host.cfg.isReady() || host.fc()) {
        metaLbl.setText("");
        resultsEl.empty();
        openFns = [];
        div(resultsEl, "xpkm-alert-banner is-danger", FC_BANNER);
        return;
      }

      const policyVer = host.cfg.getPolicyVersion();
      const q = forMode === "quick" ? input.value.trim() : "";
      const hits = await runLocalQuickSearch(host, q, true);
      if (seq !== this.#s || this.#m !== forMode) return;
      if (forMode === "advanced" && input.value.trim()) return;

      metaLbl.setText(q ? `快速匹配 ${hits.length} 篇笔记` : "最近更新笔记");
      resultsEl.empty();
      openFns = [];
      selIdx = 0;

      if (hits.length === 0) {
        div(
          resultsEl,
          "xpkm-empty-card",
          !q ? "暂无可展示的可见笔记" : canCli ? "未匹配到标题/摘要，按 Tab 切换高级检索" : "未找到匹配的本地笔记",
        );
        return;
      }

      hits.forEach((h, idx) => {
        const card = mkHitCard(idx, () => openGuarded(h.relPath, policyVer));
        const head = div(card, "xpkm-qhit-head");
        span(div(head, "xpkm-qhit-title-wrap"), "xpkm-qhit-title", h.title);
        span(head, "xpkm-qhit-loc", h.relPath);
        if (h.snippet && h.snippet !== h.relPath) div(card, "xpkm-qhit-snippet", h.snippet);
      });
      syncSelection();
    };

    const runAdv = async () => {
      const q = input.value.trim();
      openFns = [];
      selIdx = 0;
      if (!q) {
        lastAdvQ = null;
        await renderLocalOrRecent("advanced");
        return;
      }
      await host.cfg.whenIdle();
      if (!host.cfg.isReady() || host.fc()) {
        metaLbl.setText("");
        resultsEl.empty();
        div(resultsEl, "xpkm-alert-banner is-danger", FC_BANNER);
        return;
      }
      if (!host.canCli()) {
        setMode("quick", true);
        return;
      }

      this.#ac?.abort();
      const ctrl = new AbortController();
      this.#ac = ctrl;
      const seq = ++this.#s;
      const policyVer = host.cfg.getPolicyVersion();

      metaLbl.setText("⏳ 正在深度检索…");
      resultsEl.empty();

      const res = await this.#b.exec(["query", "--json", "--", q], ctrl.signal);
      if (ctrl.signal.aborted || seq !== this.#s || policyVer !== host.cfg.getPolicyVersion()) {
        return;
      }
      lastAdvQ = q;

      const errMessages: Record<number, [string, string]> = {
        3: ["is-danger", "🔒 查询命中本机 blocked_paths 隐私阻断策略，已拒绝访问。"],
        2: ["is-amber", "⚙️ XPKM CLI 入口或配置未就绪（Exit 2）。"],
        4: ["is-amber", "⏳ 索引锁繁忙或推理服务暂不可用（Exit 4），请稍后重试。"],
      };
      if (res.exitCode !== 0) {
        metaLbl.setText("检索异常");
        const [cls, txt] = errMessages[res.exitCode] ?? [
          "is-amber",
          `⚠️ 深度检索未完成（Exit ${res.exitCode}），请运行「XPKM 体检」排查。`,
        ];
        div(resultsEl, `xpkm-alert-banner ${cls}`, txt);
        return;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(res.stdout);
      } catch {
        metaLbl.setText("解析异常");
        div(resultsEl, "xpkm-alert-banner is-amber", "⚠️ 无法解析 CLI JSON 输出。");
        return;
      }

      const normalized = normalizeXpkmQueryJson(parsedJson, (p) => host.blk(p));
      const safeHits = normalized.hits.filter(
        (h) =>
          !host.blk(h.pageId) &&
          !host.ref(h.title) &&
          !host.ref(h.section),
      );
      metaLbl.setText(`深度检索 · ${safeHits.length} 条 (${normalized.directoryBoost ? "fts5+tree" : normalized.mode})`);

      if (normalized.lowConfidence) {
        const banner = div(resultsEl, "xpkm-alert-banner is-amber");
        el(banner, "strong", undefined, "⚠️ 低置信度门控提示 (low_confidence)");
        span(banner, "", "未命中高置信度直接证据，建议浏览各域 @INDEX.md。");
      }
      if (normalized.staleWarning) {
        div(resultsEl, "xpkm-alert-banner is-subtle", "ℹ️ 采用实时兜底快照 (stale_warning)");
      }
      for (const warn of normalized.warnings) {
        if (!host.ref(warn)) {
          div(resultsEl, "xpkm-alert-banner is-subtle", `⚠️ ${warn}`);
        }
      }
      const showPages = (label: string, pages: { pageId: string; label: string; similarity?: number }[]) => {
        const safePages = filterNbs(pages);
        if (!safePages.length) return;
        const globalBox = div(resultsEl, "xpkm-global-neighbors");
        span(globalBox, "xpkm-nb-lbl", label);
        for (const page of safePages) {
          const tip = page.similarity === undefined ? page.pageId :
            `${page.pageId} · 查询相似度 ${page.similarity.toFixed(3)}`;
          mkBtn(globalBox, "xpkm-nb-chip", page.label, () => openGuarded(page.pageId, policyVer), tip);
        }
      };
      if (!safeHits.length) div(resultsEl, "xpkm-empty-card", "未检索到匹配的可见知识块");
      showPages("目录线索 · 请核对原文", normalized.directoryHints);
      if (!safeHits.length) return;

      safeHits.forEach((hit, idx) => {
        const card = mkHitCard(idx, () => openGuarded(hit.pageId, policyVer, Math.max(0, hit.startLine - 1)));
        const head = div(card, "xpkm-qhit-head");
        const titleWrap = div(head, "xpkm-qhit-title-wrap");
        span(titleWrap, "xpkm-qhit-title", hit.title);
        if (hit.section) span(titleWrap, "xpkm-qhit-section", `› ${hit.section}`);
        if (hit.score !== null) span(head, "xpkm-score-pill", `score ${hit.score.toFixed(3)}`);

        span(
          div(card, "xpkm-qhit-loc"),
          "",
          `${hit.pageId} : L${hit.startLine}${hit.endLine > hit.startLine ? `–${hit.endLine}` : ""}`,
        );
        if (hit.why && !host.ref(hit.why)) {
          div(card, "xpkm-qhit-why", `Why: ${hit.why}`);
        }
        if (hit.snippet && !host.ref(hit.snippet)) {
          div(card, "xpkm-qhit-snippet", hit.snippet);
        }

        const safeNbs = filterNbs(hit.neighbors1Hop);
        if (safeNbs.length > 0) {
          const nbRow = div(card, "xpkm-qhit-neighbors");
          span(nbRow, "xpkm-nb-lbl", "1-hop 关联：");
          for (const nb of safeNbs) {
            mkBtn(nbRow, "xpkm-nb-chip", nb.label, (ev) => {
              ev.stopPropagation();
              openGuarded(nb.pageId, policyVer);
            }, nb.pageId);
          }
        }
      });
      syncSelection();

      showPages("双向链接", normalized.globalNeighbors1Hop);
      const visibleSeeds = new Set(safeHits.map(hit => hit.pageId));
      const related = normalized.relatedPages.filter(p => visibleSeeds.has(p.via));
      showPages("同专题推荐", related.filter(p => p.relation === "topic"));
      showPages("同领域推荐", related.filter(p => p.relation === "domain"));
    };

    const setMode = (next: "quick" | "advanced", runNow: boolean) => {
      this.#m = next;
      const isAdv = next === "advanced";
      contentEl.toggleClass("is-adv", isAdv);
      btnQuick.toggleClass("is-active", !isAdv);
      btnAdv.toggleClass("is-active", isAdv);
      metaTags.style.display = isAdv ? "" : "none";
      input.placeholder = isAdv ? PH_ADV : PH_QUICK;
      if (!runNow) return;
      if (!isAdv) void renderLocalOrRecent("quick");
      else void runAdv();
    };

    this.#up = host.cfg.onChange(() => {
      this.#ac?.abort();
      this.#s++;
      openFns = [];
      lastAdvQ = null;
      metaLbl.setText("");
      resultsEl.empty();
      div(resultsEl, "xpkm-alert-banner is-amber", "🔒 隐私阻断策略已更新，请重新发起检索。");
    });

    on(input, "input", () => {
      if (this.#m === "quick") {
        if (qTimer) clearTimeout(qTimer);
        qTimer = setTimeout(() => void renderLocalOrRecent("quick"), 35);
      } else {
        lastAdvQ = null;
        if (!input.value.trim()) void renderLocalOrRecent("advanced");
      }
    });

    on(input, "keydown", (ev: KeyboardEvent) => {
      if (ev.isComposing) return;
      if (canCli && ev.key === "Tab") {
        halt(ev);
        setMode(this.#m === "quick" ? "advanced" : "quick", true);
      } else if (canCli && (ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        halt(ev);
        setMode("advanced", true);
      } else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        if (openFns.length > 0) {
          halt(ev);
          selIdx = (selIdx + (ev.key === "ArrowDown" ? 1 : openFns.length - 1)) % openFns.length;
          syncSelection();
        }
      } else if (ev.key === "Enter") {
        halt(ev);
        const curQ = input.value.trim();
        if (this.#m === "quick" || !curQ) {
          openFns[selIdx]?.();
        } else if (lastAdvQ === curQ && openFns.length > 0) {
          openFns[selIdx]?.();
        } else {
          void runAdv();
        }
      }
    });

    setMode(canCli ? this.#m : "quick", true);
    setTimeout(() => {
      input.focus();
      if (this.#q) input.setSelectionRange(this.#q.length, this.#q.length);
    }, 15);
  }

  onClose(): void {
    this.#up?.();
    this.#up = null;
    this.#ac?.abort();
    this.#ac = null;
  }
}

class XpkmDiagnosticModal extends Modal {
  #h: XpkmSuiteHost;
  #t: string;
  #c: number;
  #o: string;
  #u: (() => void) | null = null;

  constructor(host: XpkmSuiteHost, titleText: string, exitCode: number, outputText: string) {
    super(host.app);
    this.#h = host;
    this.#t = titleText;
    this.#c = exitCode;
    this.#o = outputText;
  }

  onOpen(): void {
    this.#u = this.#h.cfg.onChange(() => this.close());
    const contentEl = openGuardedModal(this, this.#t);
    span(
      div(contentEl, "xpkm-query-header"),
      `xpkm-badge ${this.#c === 0 ? "is-clean" : "is-shield"}`,
      this.#c === 0 ? "PASS (Exit 0)" : `Exit ${this.#c}`,
    );
    el(contentEl, "pre", "xpkm-diag-pre", this.#o || "(无输出)");
    mkBtn(div(contentEl, "xpkm-modal-actions"), "mod-cta", "关闭", () => this.close());
  }

  onClose(): void {
    this.#u?.();
    this.#u = null;
  }
}

export class XpkmBridgeModule implements XpkmModule {
  readonly id = "xpkm-bridge" as const;
  readonly name = "M7 · XPKM 搜索面板与本地 CLI 桥接";
  readonly description = "双模搜索面板（快搜 + 高级搜索）、体检与隐私盾牌。";
  readonly desktopOnly = true;

  #h: XpkmSuiteHost;
  #sEl: HTMLElement | null = null;
  #cl: (() => void)[] = [];

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  load(): void {
    if (!Platform.isDesktopApp) return;
    const host = this.#h;

    const sEl = host.pl.addStatusBarItem();
    this.#sEl = sEl;
    sEl.addClass("xpkm-suite", "xpkm-statusbar-shield", "mod-clickable");
    setTip(sEl, "点击重新校验本机隐私阻断配置");
    on(sEl, "click", async () => {
      const st = await host.reCfg(true);
      toast(
        st.failClosed
          ? "⚠️ 隐私配置处于保守阻断模式 (Fail-Closed)"
          : st.blockedPaths.length > 0
            ? `🔒 已生效 ${st.blockedPaths.length} 项 blocked_paths 阻断前缀`
            : "🛡️ 当前未配置 blocked_paths 阻断项",
      );
    });

    const unsubCfg = host.cfg.onChange(() => this.#sb());
    const unsubRef = host.sub(() => this.#sb());

    this.#cl.push(() => {
      unsubCfg();
      unsubRef();
    });
    this.#sb();
  }

  unload(): void {
    this.#sEl?.remove();
    this.#sEl = null;
    for (const fn of this.#cl.splice(0)) fn();
  }

  ok(): boolean {
    return Boolean(
      Platform.isDesktopApp &&
        this.#h.on("xpkm-bridge") &&
        resolveXpkmScriptPath(this.#h),
    );
  }

  open(initialQuery = "", initialMode: "quick" | "advanced" = "quick"): void {
    new XpkmQueryModal(this.#h, this, initialQuery, initialMode).open();
  }

  async run(cmd: "lint" | "doctor" | "index"): Promise<void> {
    const host = this.#h;
    if (!Platform.isDesktopApp || !host.on("xpkm-bridge")) return;
    if (!host.cfg.isReady() || host.fc()) {
      toast("⚠️ 隐私配置处于保守阻断模式 (Fail-Closed)");
      return;
    }

    const meta: Record<"lint" | "doctor" | "index", [string, string[]]> = {
      lint: ["🩺 XPKM 确定性体检 (lint --check)", ["lint", "--check", "--json"]],
      doctor: ["🩺 XPKM 全链路自检 (doctor)", ["doctor", "--json"]],
      index: ["⚡ XPKM 增量索引刷新 (index --incremental)", ["index", "--incremental", "--json"]],
    };
    const [label, args] = meta[cmd];
    toast(`⏳ 正在执行 ${label}...`);
    const res = await this.exec(args);
    new XpkmDiagnosticModal(
      host,
      label,
      res.exitCode,
      sanitizeDiagnosticReport(host, cmd, res.stdout || ""),
    ).open();
  }

  async indexLocal(signal: AbortSignal): Promise<void> {
    const h = this.#h;
    if (!Platform.isDesktopApp || !h.on("xpkm-bridge") || signal.aborted) return;
    await h.cfg.whenIdle();
    const base = getVaultBasePath(h);
    if (!base || !h.cfg.isReady() || h.fc() || signal.aborted ||
        h.blk("setup/tools/xpkm/xpkm.py") || h.blk("@local/wiki.db")) return;
    const path = require("node:path") as typeof import("node:path");
    const fs = require("node:fs") as typeof import("node:fs");
    if (!fs.existsSync(path.join(base, "setup/tools/xpkm/xpkm.py"))) return;

    // Resolve an absolute interpreter before launching. The Windows process
    // search order otherwise allows a synced python.exe in the vault to win.
    const requested = h.st.getState().cliOverrides.pythonPath?.trim() || (Platform.isWin ? "python" : "python3");
    const binary = Platform.isWin && !/\.exe$/i.test(requested) ? requested + ".exe" : requested;
    const locations = path.isAbsolute(binary) ? [binary] :
      (process.env.PATH ?? "").split(path.delimiter).filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, binary));
    const python = locations.find(file => {
      try {
        if (process.platform === "win32" && /\\WindowsApps\\/i.test(file)) return false;
        if (!fs.statSync(file, {throwIfNoEntry: false})?.isFile()) return false;
        const rel = path.relative(fs.realpathSync(base), fs.realpathSync(file));
        return path.isAbsolute(rel) || rel.startsWith(".." + path.sep);
      } catch { return false; }
    });
    if (!python || signal.aborted) return;
    const cp = require("node:child_process") as typeof import("node:child_process");
    const crypto = require("node:crypto") as typeof import("node:crypto");
    const policy = crypto.createHash("sha256").update(
      [...new Set(h.cfg.getBlockedPaths().map(p => p.toLowerCase()))].sort().join("\n"),
    ).digest("hex");
    const env: NodeJS.ProcessEnv = { ...process.env, XPKM_ROOT: base };
    delete env.XPKM_CONFIG_DIR;
    delete env.XPKM_LOCAL_DIR;
    await new Promise<void>((resolve, reject) => cp.execFile(python,
      ["-I", "-S", "-B", "-X", "utf8", "-c", __XPKM_INDEX_BOOTSTRAP__, __XPKM_ENGINE_DIGEST__, base, policy],
      { env, signal, cwd: path.dirname(python), windowsHide: true, timeout: 600_000, maxBuffer: 8 * 1024 * 1024 },
      error => error && !signal.aborted ? reject(error) : resolve()));
  }

  async exec(subArgs: string[], signal?: AbortSignal): Promise<CliExecOutcome> {
    const host = this.#h;
    if (!Platform.isDesktopApp) return { exitCode: 2, stdout: "", stderr: "Desktop only" };
    await host.cfg.whenIdle();
    if (!host.cfg.isReady() || host.fc()) {
      return { exitCode: 3, stdout: "", stderr: "Fail-closed privacy policy active" };
    }

    const scriptPath = resolveXpkmScriptPath(host);
    const vaultBase = getVaultBasePath(host);
    if (!scriptPath || !vaultBase) {
      return { exitCode: 2, stdout: "", stderr: "xpkm.py or local vault path not found" };
    }

    const cp = require("node:child_process") as typeof import("node:child_process");
    const path = require("node:path") as typeof import("node:path");
    const pythonBin =
      host.st.getState().cliOverrides.pythonPath?.trim() ||
      (Platform.isWin ? "python" : "python3");

    const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
    delete cleanEnv.XPKM_CONFIG_DIR;
    delete cleanEnv.XPKM_LOCAL_DIR;
    cleanEnv.XPKM_ROOT = vaultBase;
    cleanEnv.PYTHONIOENCODING = "utf-8";
    cleanEnv.PYTHONUTF8 = "1";
    // The engine lives inside the synced vault. Do not create machine-specific
    // __pycache__ files next to the managed Python sources on every refresh.
    cleanEnv.PYTHONDONTWRITEBYTECODE = "1";

    const runOnce = (cliArgs: string[]): Promise<CliExecOutcome> =>
      new Promise((resolve) => {
        cp.execFile(
          pythonBin,
          [scriptPath, ...cliArgs],
          {
            cwd: vaultBase,
            windowsHide: true,
            timeout: subArgs[0] === "index" ? 600_000 : 65_000,
            maxBuffer: 8 * 1024 * 1024,
            signal,
            env: cleanEnv,
          },
          (err, stdout, stderr) => {
            if (!err) {
              resolve({ exitCode: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
              return;
            }
            const code =
              typeof (err as { code?: unknown }).code === "number"
                ? (err as { code: number }).code
                : 2;
            resolve({
              exitCode: code,
              stdout: String(stdout ?? ""),
              stderr: String(stderr ?? err.message ?? ""),
            });
          },
        );
      });

    const primary = await runOnce([
      "--vault",
      vaultBase,
      "--config-dir",
      path.join(vaultBase, "@config"),
      "--local-dir",
      path.join(vaultBase, "@local"),
      ...subArgs,
    ]);
    return primary.exitCode === 2 &&
      /unrecognized arguments:\s*--(?:vault|config-dir|local-dir)/i.test(primary.stderr)
      ? await runOnce(subArgs)
      : primary;
  }

  #sb(): void {
    const sEl = this.#sEl;
    if (sEl) {
      const st = this.#h.cfg.getState();
      sEl.empty();
      const ic = span(sEl, "xpkm-sb-icon");
      if (st.failClosed) {
        setIcon(ic, "alert-triangle");
        span(sEl, "", "Fail-Closed 隐私阻断");
        sEl.addClass("is-danger");
      } else if (st.blockedPaths.length > 0) {
        sEl.removeClass("is-danger");
        setIcon(ic, "shield-alert");
        span(sEl, "", `阻断: ${st.blockedPaths.length}`);
      } else {
        sEl.removeClass("is-danger");
        setIcon(ic, "shield-check");
        span(sEl, "", "全域");
      }
    }
  }
}
