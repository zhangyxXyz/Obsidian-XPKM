import { App, PluginSettingTab, Setting, TFile, TFolder, setIcon } from "obsidian";
import type { XpkmSuiteHost } from "./context.ts";
import {
  DEFAULT_BANNER_FOLDERS,
  DEFAULT_RECENT_OMITTED_PATHS,
  normalizeTodoTracks,
  type BannerDisplayStyle,
  type ModuleId,
  type TimelineSplitPeriod,
  type TocDockSide,
  type TodoTrackConfig,
  type ToolbarPosition,
  type WorkspaceBgPreset,
  type WorkspacePersistMode,
  type XpkmModule,
} from "./types.ts";
import { computeDiaryRootDir } from "./services/timeline-store.ts";
import { manageDrawio } from "./drawio-client.ts";
import { DRAWIO_VERSION } from "./drawio-install.ts";
import { drawingDirectory, drawingFolder } from "./drawio-core.ts";
import { normalizeVaultPath } from "./utils/markdown.ts";
import type { LocalInferenceConfigSnapshot } from "./services/local-config.ts";
import { desktopRuntime, div, el, mkBtn, on, setTip, span, toast } from "./utils/ui.ts";

type SettingGroupKey = "all" | "appearance" | "timeline" | "media" | "drawio" | "editor" | "system";

const SETTING_GROUPS: readonly [SettingGroupKey, string][] = [
  ["all", "全部"],
  ["appearance", "外观与目录"],
  ["timeline", "主页与时间轴"],
  ["media", "附件与媒体"],
  ["drawio", "Draw.io"],
  ["editor", "阅读与写作"],
  ["system", "检索与工作区"],
];

export class XpkmSuiteSettingTab extends PluginSettingTab {
  #h: XpkmSuiteHost;
  #gm: () => XpkmModule[];
  #openSections = new Set<string>();
  #activeGroup: SettingGroupKey = "all";
  #filterQuery = "";
  #cachedInferenceSnap: LocalInferenceConfigSnapshot | null = null;

  constructor(app: App, host: XpkmSuiteHost, getModules: () => XpkmModule[]) {
    super(app, host.pl);
    this.#h = host;
    this.#gm = getModules;
  }

  #getScrollHost(): HTMLElement {
    return this.containerEl.closest<HTMLElement>(".vertical-tab-content") ?? this.containerEl;
  }

  #rerenderPreservingScroll(): void {
    const scroller = this.#getScrollHost();
    const savedTop = scroller.scrollTop;
    const savedLeft = scroller.scrollLeft;
    this.#renderSettingsContent(true);
    scroller.scrollTop = savedTop;
    scroller.scrollLeft = savedLeft;
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (scroller.isConnected) {
          scroller.scrollTop = savedTop;
          scroller.scrollLeft = savedLeft;
        }
      });
    }
  }

  #collectVaultSuggestions(includeFiles: boolean): { path: string; isFile: boolean }[] {
    const map = new Map<string, boolean>();
    for (const sys of ["@local", "@config", "@logs", "@raw", "@attachments", "@attachments/banners"]) {
      map.set(sys, false);
    }
    for (const af of this.app.vault.getAllLoadedFiles()) {
      const norm = normalizeVaultPath(af.path).replace(/^\/+|\/+$/g, "");
      if (!norm || this.#h.blk(norm)) continue;
      if (af instanceof TFolder) {
        map.set(norm, false);
      } else if (includeFiles && af instanceof TFile) {
        map.set(norm, true);
      }
    }
    return [...map.entries()]
      .map(([path, isFile]) => ({ path, isFile }))
      .sort((a, b) => Number(a.isFile) - Number(b.isFile) || a.path.localeCompare(b.path));
  }

  #attachVaultPathSuggest(
    inputEl: HTMLInputElement,
    includeFiles: boolean,
    onPicked?: (pickedPath: string) => void,
  ): void {
    let popEl: HTMLDivElement | null = null;
    let activeIdx = 0;
    let currentItems: { path: string; isFile: boolean }[] = [];
    let blurTimer: ReturnType<typeof setTimeout> | null = null;

    const closePop = () => {
      if (blurTimer) {
        clearTimeout(blurTimer);
        blurTimer = null;
      }
      popEl?.remove();
      popEl = null;
      currentItems = [];
    };

    const pickItem = (val: string) => {
      inputEl.value = val;
      closePop();
      if (onPicked) onPicked(val);
      else inputEl.dispatchEvent(new Event("change"));
    };

    const positionPop = () => {
      if (!popEl || !inputEl.isConnected) {
        closePop();
        return;
      }
      const rect = inputEl.getBoundingClientRect();
      const width = Math.max(260, Math.min(rect.width, window.innerWidth - 24));
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      popEl.style.width = `${width}px`;
      popEl.style.left = `${left}px`;
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      if (spaceBelow < 160 && rect.top > 200) {
        popEl.style.top = "auto";
        popEl.style.bottom = `${window.innerHeight - rect.top + 4}px`;
        popEl.style.maxHeight = `${Math.min(232, rect.top - 16)}px`;
      } else {
        popEl.style.bottom = "auto";
        popEl.style.top = `${rect.bottom + 4}px`;
        popEl.style.maxHeight = `${Math.min(232, Math.max(120, spaceBelow))}px`;
      }
    };

    const renderPop = () => {
      if (!inputEl.isConnected || document.activeElement !== inputEl) {
        closePop();
        return;
      }
      const q = normalizeVaultPath(inputEl.value).replace(/^\/+/, "").trim().toLowerCase();
      const all = this.#collectVaultSuggestions(includeFiles);
      const prefixHits: { path: string; isFile: boolean }[] = [];
      const subHits: { path: string; isFile: boolean }[] = [];
      for (const it of all) {
        const low = it.path.toLowerCase();
        if (!q || low.startsWith(q)) prefixHits.push(it);
        else if (low.includes(q)) subHits.push(it);
      }
      currentItems = [...prefixHits, ...subHits].slice(0, 36);
      if (currentItems.length === 0 || (currentItems.length === 1 && currentItems[0].path.toLowerCase() === q)) {
        closePop();
        return;
      }
      activeIdx = Math.max(0, Math.min(activeIdx, currentItems.length - 1));

      if (!popEl) {
        popEl = document.createElement("div");
        popEl.className = "xpkm-suite xpkm-path-suggest-popover";
        document.body.appendChild(popEl);
      }
      popEl.empty();
      positionPop();

      currentItems.forEach((it, idx) => {
        const row = div(popEl!, `xpkm-path-suggest-item${idx === activeIdx ? " is-selected" : ""}`);
        const ic = span(row, "xpkm-path-suggest-icon");
        setIcon(ic, it.isFile ? "file-text" : "folder");
        span(
          row,
          `xpkm-path-entry-badge ${it.isFile ? "is-file" : "is-folder"}`,
          it.isFile ? "文件" : "目录",
        );
        span(row, "xpkm-path-suggest-text", it.path);
        on(row, "mousedown", (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
          pickItem(it.path);
        });
        on(row, "mousemove", () => {
          if (activeIdx === idx || !popEl) return;
          activeIdx = idx;
          popEl.querySelectorAll(".xpkm-path-suggest-item").forEach((n, i) => {
            n.toggleClass("is-selected", i === activeIdx);
          });
        });
      });
      const selNode = popEl.querySelector<HTMLElement>(".xpkm-path-suggest-item.is-selected");
      selNode?.scrollIntoView({ block: "nearest" });
    };

    on(inputEl, "focus", () => {
      activeIdx = 0;
      renderPop();
    });
    on(inputEl, "input", () => {
      activeIdx = 0;
      renderPop();
    });
    on(inputEl, "blur", () => {
      blurTimer = setTimeout(closePop, 120);
    });
    on(inputEl, "keydown", (ev: KeyboardEvent) => {
      if (!popEl || currentItems.length === 0) return;
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        ev.stopPropagation();
        activeIdx =
          (activeIdx + (ev.key === "ArrowDown" ? 1 : currentItems.length - 1)) %
          currentItems.length;
        renderPop();
      } else if ((ev.key === "Enter" || ev.key === "Tab") && !ev.isComposing) {
        const chosen = currentItems[activeIdx];
        if (chosen && chosen.path !== inputEl.value.trim()) {
          ev.preventDefault();
          ev.stopPropagation();
          pickItem(chosen.path);
        } else {
          closePop();
        }
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        closePop();
      }
    });
  }

  #renderEditablePathList(
    parent: HTMLElement,
    opts: {
      title: string;
      desc: string;
      items: string[];
      includeFiles: boolean;
      placeholder: string;
      emptyText: string;
      onUpdate: (next: string[]) => Promise<void>;
    },
  ): void {
    const wrap = div(parent, "xpkm-set-subcard");
    const head = div(wrap, "xpkm-set-subcard-head");
    const titleCol = div(head, "xpkm-set-subcard-titles");
    span(titleCol, "xpkm-set-subcard-title", opts.title);
    span(titleCol, "xpkm-set-subcard-desc", opts.desc);

    const listEl = div(wrap, "xpkm-path-list");

    const commitList = async (rawArr: string[]) => {
      const deduped: string[] = [];
      const seen = new Set<string>();
      for (const raw of rawArr) {
        const clean = normalizeVaultPath(raw).replace(/^\/+|\/+$/g, "").trim();
        if (!clean || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        deduped.push(clean);
      }
      await opts.onUpdate(deduped);
      this.#rerenderPreservingScroll();
    };

    if (opts.items.length === 0) {
      div(listEl, "xpkm-path-empty", opts.emptyText);
    } else {
      opts.items.forEach((entryPath, idx) => {
        const row = div(listEl, "xpkm-path-entry");
        const af = this.app.vault.getAbstractFileByPath(entryPath);
        const isFile = af instanceof TFile || (!af && /\.[a-z0-9]{1,8}$/i.test(entryPath));
        const iconSpan = span(row, "xpkm-path-entry-icon");
        setIcon(iconSpan, isFile ? "file-text" : "folder");
        span(
          row,
          `xpkm-path-entry-badge ${isFile ? "is-file" : "is-folder"}`,
          isFile ? (entryPath.includes("/") ? "子文件" : "文件") : entryPath.includes("/") ? "子目录" : "目录",
        );

        const inp = el(row, "input", "xpkm-path-entry-input", undefined, {
          type: "text",
          value: entryPath,
          autocomplete: "off",
          spellcheck: "false",
        });
        const saveInline = async () => {
          const nextVal = normalizeVaultPath(inp.value).replace(/^\/+|\/+$/g, "").trim();
          if (nextVal === entryPath) return;
          const copy = [...opts.items];
          if (!nextVal) copy.splice(idx, 1);
          else copy[idx] = nextVal;
          await commitList(copy);
        };
        this.#attachVaultPathSuggest(inp, opts.includeFiles, () => void saveInline());
        on(inp, "change", () => void saveInline());
        on(inp, "keydown", (ev: KeyboardEvent) => {
          if (ev.key === "Enter" && !ev.isComposing) {
            ev.preventDefault();
            inp.blur();
          }
        });

        const delBtn = el(row, "button", "xpkm-path-del-btn clickable-icon", undefined, {
          type: "button",
          "aria-label": "移除此条目",
        });
        setIcon(delBtn, "trash-2");
        setTip(delBtn, `移除 ${entryPath}`);
        on(delBtn, "click", async () => {
          const copy = [...opts.items];
          copy.splice(idx, 1);
          await commitList(copy);
        });
      });
    }

    const addBar = div(wrap, "xpkm-path-add-bar");
    const addInp = el(addBar, "input", "xpkm-path-add-input", undefined, {
      type: "text",
      placeholder: opts.placeholder,
      autocomplete: "off",
      spellcheck: "false",
    });
    const doAdd = async () => {
      const val = normalizeVaultPath(addInp.value).replace(/^\/+|\/+$/g, "").trim();
      if (!val) return;
      addInp.value = "";
      await commitList([...opts.items, val]);
    };
    this.#attachVaultPathSuggest(addInp, opts.includeFiles, () => void doAdd());
    on(addInp, "keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Enter" && !ev.isComposing) {
        ev.preventDefault();
        void doAdd();
      }
    });
    mkBtn(addBar, "mod-cta xpkm-path-add-btn", "+ 添加条目", () => void doAdd());
  }

  display(): void {
    this.#renderSettingsContent(false);
  }

  #renderSettingsContent(preserveScroll: boolean): void {
    const host = this.#h;
    const { containerEl: realContainerEl } = this;
    realContainerEl.addClass("xpkm-suite", "xpkm-suite-settings");
    const containerEl = preserveScroll ? document.createElement("div") : realContainerEl;
    if (!preserveScroll) {
      realContainerEl.empty();
    }

    const allSectionIds: string[] = [];
    const registeredCards: { el: HTMLDetailsElement; group: Exclude<SettingGroupKey, "all">; searchBlob: string }[] = [];

    const hero = div(containerEl, "xpkm-settings-hero");
    const heroText = div(hero, "xpkm-settings-hero-text");
    div(heroText, "xpkm-settings-title", "XPKM Suite");
    const subtitle = el(
      heroText,
      "p",
      "xpkm-settings-subtitle",
      "展开各项设置以调整功能。请将本机配置和密钥所在的 @local/ 目录排除在同步范围之外。",
    );
    const docs = "https://github.com/zhangyxXyz/Obsidian-XPKM/blob/main/plugins/xpkm-suite/";
    for (const [label, page] of [["中文使用说明", "README.zh-CN.md"], ["English", "README.md"]]) {
      subtitle.appendText(" · ");
      el(subtitle, "a", "external-link", label, { href: docs + page, target: "_blank", rel: "noopener noreferrer" });
    }
    const heroActions = div(hero, "xpkm-settings-hero-actions");
    mkBtn(heroActions, "xpkm-micro-btn", "全部展开", () => {
      for (const id of allSectionIds) this.#openSections.add(id);
      this.#rerenderPreservingScroll();
    });
    mkBtn(heroActions, "xpkm-micro-btn", "全部收起", () => {
      this.#openSections.clear();
      this.#rerenderPreservingScroll();
    });

    const navBar = div(containerEl, "xpkm-settings-filter-bar");
    const groupTabs = div(navBar, "xpkm-settings-group-tabs");
    const searchWrap = div(navBar, "xpkm-settings-search-box");
    setIcon(span(searchWrap, "xpkm-settings-search-icon"), "search");
    const searchInp = el(searchWrap, "input", "xpkm-settings-search-input", undefined, {
      type: "text",
      placeholder: "筛选设置项（如：横幅、附件、日记、模型）…",
      value: this.#filterQuery,
      spellcheck: "false",
    });

    const applyCardVisibility = () => {
      const q = this.#filterQuery.trim().toLowerCase();
      for (const item of registeredCards) {
        const groupOk = this.#activeGroup === "all" || item.group === this.#activeGroup;
        const queryOk = !q || item.searchBlob.includes(q);
        item.el.toggleClass("is-filtered-out", !(groupOk && queryOk));
        if (q && groupOk && queryOk) item.el.open = true;
      }
    };

    for (const [gKey, gLbl] of SETTING_GROUPS) {
      const b = mkBtn(
        groupTabs,
        `xpkm-tag-chip ${this.#activeGroup === gKey ? "is-active" : ""}`.trim(),
        gLbl,
        () => {
          this.#activeGroup = gKey;
          if (gKey === "drawio") {
            for (const item of registeredCards) if (item.group === gKey) item.el.open = true;
          }
          groupTabs.querySelectorAll(".xpkm-tag-chip").forEach((node, idx) => {
            node.toggleClass("is-active", SETTING_GROUPS[idx]?.[0] === gKey);
          });
          applyCardVisibility();
        },
      );
      b.setAttr("type", "button");
    }
    on(searchInp, "input", () => {
      this.#filterQuery = searchInp.value;
      applyCardVisibility();
    });

    const s = host.s;
    const syncDiaryToSharedConfig = async () => {
      const tracks = normalizeTodoTracks(s);
      const diaryRoots: string[] = [];
      const onlyDiaryRoots: string[] = [];
      const exemptPaths: string[] = [];
      for (const tr of tracks) {
        const rawList = Array.isArray(tr.paths) && tr.paths.length > 0 ? tr.paths : [tr.path];
        const primary = rawList[0];
        if (primary) {
          const dRoot = computeDiaryRootDir(primary);
          diaryRoots.push(dRoot);
          if (tr.onlyDiary) onlyDiaryRoots.push(dRoot);
        }
        if (tr.onlyDiary && rawList.length > 1) {
          exemptPaths.push(...rawList.slice(1));
        }
      }
      try {
        await host.cfg.syncSharedDiaryConfig({
          enabled: s.timelineUseDiaryShards !== false,
          splitPeriod: s.timelineSplitPeriod || "month",
          templatePath: s.diaryTemplatePath || "setup/obsidian/templates/diary.md",
          diaryRoots,
          onlyDiaryRoots,
          exemptPaths,
        });
      } catch {
        // Non-fatal if @config/config.yaml is absent in a plain vault
      }
    };
    const save = async (emit?: "timeline" | "workspace" | "all") => {
      await host.save();
      if (emit === "timeline") {
        void syncDiaryToSharedConfig();
      }
      if (emit) host.emit(emit);
    };

    const mkSet = (parent: HTMLElement, name: string, desc = "") => {
      const st = new Setting(parent).setName(name);
      return desc ? st.setDesc(desc) : st;
    };
    const addToggle = (
      parent: HTMLElement,
      name: string,
      desc: string,
      val: boolean,
      onSave: (v: boolean) => Promise<void>,
    ) => mkSet(parent, name, desc).addToggle((t) => t.setValue(val).onChange(onSave));
    const addText = (
      parent: HTMLElement,
      name: string,
      desc: string,
      ph: string,
      val: string,
      onSave: (v: string) => Promise<void> | void,
    ) => mkSet(parent, name, desc).addText((txt) => txt.setPlaceholder(ph).setValue(val).onChange(onSave));
    const addDd = <T extends string>(
      parent: HTMLElement,
      name: string,
      desc: string,
      opts: readonly [T, string][],
      val: T,
      onSave: (v: T) => Promise<void>,
    ) =>
      mkSet(parent, name, desc).addDropdown((dd) => {
        for (const [k, l] of opts) dd.addOption(k, l);
        dd.setValue(val).onChange((v) => onSave(v as T));
      });
    const addBool = (
      parent: HTMLElement,
      name: string,
      desc: string,
      k: keyof typeof s,
      em?: "timeline" | "workspace" | "all",
    ) =>
      addToggle(parent, name, desc, Boolean(s[k]), async (v) => {
        (s as unknown as Record<string, unknown>)[k] = v;
        await save(em);
      });
    const addInt = (
      parent: HTMLElement,
      name: string,
      desc: string,
      ph: string,
      k: keyof typeof s,
      min: number,
      max = 1e5,
    ) =>
      addText(parent, name, desc, ph, String(s[k]), async (v) => {
        const n = Number(v);
        if (Number.isFinite(n) && n >= min && n <= max) {
          (s as unknown as Record<string, unknown>)[k] = Math.floor(n);
          await save("all");
        }
      });

    const createAccordionSection = (opts: {
      id: string;
      group: Exclude<SettingGroupKey, "all">;
      badge: string;
      title: string;
      desc: string;
      keywords?: string;
      moduleId?: ModuleId;
      desktopOnly?: boolean;
      customToggle?: {
        getValue: () => boolean;
        onChange: (v: boolean) => Promise<void>;
      };
      buildBody?: (bodyEl: HTMLElement) => void;
    }) => {
      allSectionIds.push(opts.id);
      const details = el(containerEl, "details", "xpkm-setting-card") as HTMLDetailsElement;
      if (this.#openSections.has(opts.id)) details.open = true;
      on(details, "toggle", () => {
        if (details.open) this.#openSections.add(opts.id);
        else this.#openSections.delete(opts.id);
      });

      const summary = el(details, "summary", "xpkm-setting-card-summary");
      const info = div(summary, "xpkm-setting-card-info");
      const titleRow = div(info, "xpkm-setting-card-title-row");
      span(titleRow, "xpkm-setting-card-badge", opts.badge);
      span(titleRow, "xpkm-setting-card-title", opts.title);
      if (opts.buildBody) {
        const foldHint = span(titleRow, "xpkm-setting-card-fold-hint");
        setIcon(foldHint, "chevron-down");
      }
      span(info, "xpkm-setting-card-desc", opts.desc);

      if (opts.moduleId) {
        const modId = opts.moduleId;
        const mobileOff = Boolean(opts.desktopOnly && !desktopRuntime(host.app));
        const toggleHost = div(summary, "xpkm-setting-card-toggle");
        on(toggleHost, "click", (ev: Event) => ev.stopPropagation());
        const inlineSetting = new Setting(toggleHost);
        inlineSetting.settingEl.addClass("xpkm-inline-mod-toggle");
        inlineSetting.addToggle((t) =>
          t
            .setValue(mobileOff ? false : Boolean(s.modules[modId]))
            .setDisabled(mobileOff)
            .onChange(async (v) => {
              await host.tog(modId, v);
              details.toggleClass("is-mod-disabled", !v);
              toast(`${v ? "✅ 已启用" : "⏸ 已停用"} ${opts.title}`);
            }),
        );
        if (mobileOff || !s.modules[modId]) {
          details.addClass("is-mod-disabled");
        }
      } else if (opts.customToggle) {
        const ctl = opts.customToggle;
        const toggleHost = div(summary, "xpkm-setting-card-toggle");
        on(toggleHost, "click", (ev: Event) => ev.stopPropagation());
        const inlineSetting = new Setting(toggleHost);
        inlineSetting.settingEl.addClass("xpkm-inline-mod-toggle");
        const curOn = ctl.getValue();
        inlineSetting.addToggle((t) =>
          t.setValue(curOn).onChange(async (v) => {
            await ctl.onChange(v);
            details.toggleClass("is-mod-disabled", !v);
          }),
        );
        if (!curOn) {
          details.addClass("is-mod-disabled");
        }
      }

      const body = div(details, "xpkm-setting-card-body");
      if (opts.buildBody) {
        opts.buildBody(body);
      } else {
        div(body, "xpkm-setting-no-sub", "此功能为单点即开即用项，通过右上角开关即可独立启停。");
      }

      registeredCards.push({
        el: details,
        group: opts.group,
        searchBlob: `${opts.badge} ${opts.title} ${opts.desc} ${opts.keywords ?? ""}`.toLowerCase(),
      });
    };

    // =========================================================================
    // A. 外观与目录 (appearance) — 拆分为：库内字体 / 工作区壁纸 / 文件目录树
    // =========================================================================
    createAccordionSection({
      id: "vault-fonts",
      group: "appearance",
      badge: "字体",
      title: "库内内置字体 (.obsidian/fonts)",
      desc: "动态挂载内置开源中英等宽与正文 .woff2 字体栈（0xProto + 源泉圆体），关闭即卸载释放；如需自购商业字体可装在系统本地并在 Style Settings 中指定。",
      keywords: "font woff2 字体 等宽 0xProto GenSen",
      customToggle: {
        getValue: () => Boolean(s.enableVaultFonts),
        onChange: async (v) => {
          await host.fonts(v);
          toast(v ? "✅ 已挂载库内字体" : "⏸ 已卸载库内字体");
        },
      },
    });

    createAccordionSection({
      id: "workspace-bg",
      group: "appearance",
      badge: "壁纸",
      title: "工作区背景壁纸",
      desc: "切换波浪、山峦或自定义背景图片，支持一键导入本地图片至 backgrounds/。",
      keywords: "background wallpaper 壁纸 背景 波浪 山峦",
      buildBody: (body) => {
        addDd<WorkspaceBgPreset>(
          body,
          "工作区背景预设",
          "与 XPKM 主题联动，支持一键导入本地图片至 backgrounds/。",
          [
            ["default", "跟随主题默认网格 / 波浪曲线"],
            ["xpkm-bg-waves", "静态波浪曲线"],
            ["xpkm-bg-waves-anim", "动态呼吸波浪"],
            ["xpkm-bg-mountain", "山峦剪影"],
            ["xpkm-bg-custom", "自定义本地或网络图片"],
            ["xpkm-bg-none", "纯色无纹理背景"],
          ],
          s.workspaceBgPreset,
          async (v) => {
            s.workspaceBgPreset = v;
            await host.bg();
          },
        ).addButton((btn) =>
          btn.setButtonText("导入本地图片…").onClick(() => {
            const inp = document.createElement("input");
            inp.type = "file";
            inp.accept = "image/*";
            on(inp, "change", async () => {
              const picked = inp.files?.[0];
              if (!picked) return;
              try {
                const savedRel = await host.impBg(picked.name, await picked.arrayBuffer());
                toast(`✅ 已应用背景：${savedRel}`);
                this.#rerenderPreservingScroll();
              } catch (err) {
                toast(`导入失败：${err instanceof Error ? err.message : String(err)}`);
              }
            });
            inp.click();
          }),
        );

        mkSet(body, "自定义背景路径或 URL", "填写库内相对路径或 https:// 图片地址。")
          .addText((txt) =>
            txt
              .setPlaceholder("backgrounds/wallpaper.jpg 或 https://...")
              .setValue(s.workspaceBgCustomPath)
              .onChange(async (v) => {
                s.workspaceBgCustomPath = v.trim();
                if (s.workspaceBgCustomPath && s.workspaceBgPreset === "default") {
                  s.workspaceBgPreset = "xpkm-bg-custom";
                }
                await host.bg();
              }),
          )
          .addButton((btn) =>
            btn.setButtonText("恢复默认").onClick(async () => {
              s.workspaceBgPreset = "default";
              s.workspaceBgCustomPath = "";
              await host.bg();
              toast("✅ 已恢复默认背景");
              this.#rerenderPreservingScroll();
            }),
          );
      },
    });

    createAccordionSection({
      id: "explorer-tree",
      group: "appearance",
      badge: "目录树",
      title: "文件目录树缩进与隐藏管理",
      desc: "开关只控制手动隐藏列表。本机 blocked_paths 指定的目录、文件及其子项始终隐藏。",
      keywords: "explorer tree hide indent 目录树 缩进 隐藏 @local @config blocked_paths 阻断",
      customToggle: {
        getValue: () => Boolean(s.hideSystemDirsInExplorer),
        onChange: async (v) => {
          s.hideSystemDirsInExplorer = v;
          host.hid();
          await save();
          toast(v ? "✅ 已启用手动隐藏列表" : "📂 已关闭手动隐藏，本机阻断仍生效");
        },
      },
      buildBody: (body) => {
        addDd(
          body,
          "文件目录树每级缩进宽度",
          "实时调整左侧目录树父子层级的水平缩进跨度。",
          [
            ["1.0", "1.0ch（紧凑）"],
            ["1.6", "1.6ch（偏紧）"],
            ["2.2", "2.2ch（默认推荐）"],
            ["2.8", "2.8ch（舒展）"],
            ["3.4", "3.4ch（宽距）"],
            ["4.0", "4.0ch（超宽）"],
          ],
          (Number.isFinite(s.fileTreeIndentCh) ? s.fileTreeIndentCh : 2.2).toFixed(1),
          async (v) => {
            const n = Number(v);
            s.fileTreeIndentCh = Number.isFinite(n) ? n : 2.2;
            host.ind();
            await save();
          },
        );

        this.#renderEditablePathList(body, {
          title: "手动隐藏列表（随插件设置保存）",
          desc: "可直接修改已有路径、删除或在底部输入与下拉选择路径添加（也可在目录树右键直接隐藏）。",
          items: s.hiddenExplorerDirs ?? [],
          includeFiles: true,
          placeholder: "输入或选择路径，例如 @local、@config、work/archive 或 SHOWCASE-GUIDE.md…",
          emptyText: "当前未配置隐藏条目。",
          onUpdate: async (next) => {
            s.hiddenExplorerDirs = next;
            host.hid();
            await save();
          },
        });
      },
    });

    const modById = new Map<ModuleId, XpkmModule>();
    for (const m of this.#gm()) modById.set(m.id, m);

    // =========================================================================
    // B. 主页与时间轴 (timeline) — 拆分为：主页 / 待办轨道 / diary 单日分期
    // =========================================================================
    createAccordionSection({
      id: "home-dashboard",
      group: "timeline",
      moduleId: "home-dashboard",
      badge: "主页",
      title: "主页工作台",
      desc: modById.get("home-dashboard")?.description ?? "首标签锁定主页、知识域导航、三列待办看板与快速检索。",
      keywords: "home dashboard kanban 主页 看板 知识域",
      buildBody: (body) => {
        addBool(body, "启动时清空其他未锁定标签页", "默认关闭，仅保持首标签锁定为主页。", "homeClearOtherTabsOnStartup");
        addBool(body, "接管新建空白标签页", "点击 + 新建空白标签页时自动展示主页。", "homeTakeoverEmptyTab");
        addBool(body, "切换工作区后保持主页首标签锁定", "在 Workspace Plus 切换布局后自动固定首标签为主页。", "homeKeepPinnedOnWorkspaceSwitch");
        addInt(body, "近期已完成看板统计天数", "主页「近期已完成」列默认聚合的天数窗口。", "7", "homeRecentDoneDays", 1, 90);
        addInt(body, "任务看板每列每页卡片数", "超出每页卡片数时在列底展示翻页条，避免长列表拉高主页或造成渲染卡顿。", "8", "homeKanbanPageSize", 4, 50);
      },
    });

    const syncLegacyTracks = () => {
      const w = s.todoTracks.find((t) => t.id === "work");
      const l = s.todoTracks.find((t) => t.id === "life");
      if (w) s.workTimelinePath = w.path;
      if (l) s.lifeTimelinePath = l.path;
    };

    const resolveEffectiveDiaryTemplatePath = (overrideTpl?: string): string => {
      const explicit = normalizeVaultPath(overrideTpl || s.diaryTemplatePath || "")
        .replace(/^\/+|\/+$/g, "")
        .trim();
      if (explicit) {
        const norm = /\.md$/i.test(explicit) ? explicit : `${explicit}.md`;
        if (this.app.vault.getAbstractFileByPath(norm) || overrideTpl) return norm;
      }
      for (const cand of [
        "@templates/diary.md",
        "@template/diary.md",
        "setup/obsidian/templates/diary.md",
        "templates/diary.md",
      ]) {
        if (this.app.vault.getAbstractFileByPath(cand)) return cand;
      }
      return "@templates/diary.md";
    };

    createAccordionSection({
      id: "todo-timeline",
      group: "timeline",
      moduleId: "todo-timeline",
      badge: "待办轨道",
      title: "日历与多轨道待办绑定",
      desc: "管理默认与分轨道 @templates/ 日记模板、待办轨道名称、主落盘目录、仅监听 diary/ 开关与豁免追加路径。",
      keywords: "todo timeline track calendar template @templates 日历 待办 轨道 豁免 模板 双击",
      buildBody: (body) => {
        const tracks: TodoTrackConfig[] = normalizeTodoTracks(s);
        s.todoTracks = tracks;
        const syncLegacy = syncLegacyTracks;

        const effectiveDefaultTpl = resolveEffectiveDiaryTemplatePath();
        const defaultTplSet = mkSet(
          body,
          "默认日记模板 (@templates/)",
          "双击右侧日历任意日期时，按当前活跃轨道自动打开或基于此模板创建单日日记（模板统一存放在 @templates/ 目录，支持变量 {{date:YYYY-MM-DD}}、{{time:HH:mm:ss}}、{{date:DDD}}、{{track}}）。",
        );
        defaultTplSet.addText((txt) => {
          txt
            .setPlaceholder("@templates/diary.md")
            .setValue(s.diaryTemplatePath || effectiveDefaultTpl)
            .onChange(async (v) => {
              s.diaryTemplatePath = normalizeVaultPath(v).replace(/^\/+|\/+$/g, "").trim();
              await save("timeline");
            });
          this.#attachVaultPathSuggest(txt.inputEl, true, async (picked) => {
            s.diaryTemplatePath = picked;
            txt.setValue(picked);
            await save("timeline");
          });
        });
        defaultTplSet.addButton((btn) =>
          btn.setButtonText("打开编辑模板").onClick(async () => {
            const targetTpl = resolveEffectiveDiaryTemplatePath();
            const af = this.app.vault.getAbstractFileByPath(targetTpl);
            if (!af) {
              toast(`未找到模板文件：${targetTpl}`);
              return;
            }
            const settingModal = (this.app as unknown as { setting?: { close?: () => void } }).setting;
            settingModal?.close?.();
            await host.go(targetTpl);
          }),
        );

        addBool(
          body,
          "双击日历新建日记前弹窗确认",
          "双击右侧日历中尚未建档的日期时先弹出确认框（可确认落盘路径、切换轨道或选择 @templates/ 模板，按 Enter 立即创建，Esc 取消零文件落盘；已存在日记则直接打开）。",
          "confirmBeforeDiaryCreate",
        );

        const tracksBox = div(body, "xpkm-set-subcard");
        const tHead = div(tracksBox, "xpkm-set-subcard-head");
        const tTitles = div(tHead, "xpkm-set-subcard-titles");
        span(tTitles, "xpkm-set-subcard-title", "待办轨道配置（支持绑定知识域目录自动聚合 #todo + diary/ 单日日记）");
        span(
          tTitles,
          "xpkm-set-subcard-desc",
          "每条轨道可绑定一个或多个目录与文件自动去重聚合。首位路径决定速记与每日总结的默认写入目录（自动存入 <主目录>/diary/ 下单日文件）。",
        );
        mkBtn(tHead, "mod-cta xpkm-track-add-btn", "+ 新增待办轨道", async () => {
          const n = s.todoTracks.length + 1;
          s.todoTracks.push({
            id: `track-${Date.now().toString(36)}`,
            label: `轨道 ${n}`,
            path: "study",
            paths: ["study"],
          });
          await save("timeline");
          this.#rerenderPreservingScroll();
        });

        const cardsList = div(tracksBox, "xpkm-track-cards");
        tracks.forEach((tr, idx) => {
          const boundPaths = Array.isArray(tr.paths) && tr.paths.length > 0 ? [...tr.paths] : [tr.path];
          tr.paths = boundPaths;
          const commitTrackPaths = async (rawNext: string[]) => {
            const deduped: string[] = [];
            const seen = new Set<string>();
            for (const r of rawNext) {
              const clean = normalizeVaultPath(r).replace(/^\/+|\/+$/g, "").trim();
              if (!clean || seen.has(clean.toLowerCase())) continue;
              seen.add(clean.toLowerCase());
              deduped.push(clean);
            }
            if (deduped.length === 0) deduped.push(`${tr.id}/todo-timeline.md`);
            tr.paths = deduped;
            tr.path = deduped.find((p) => /\.md$/i.test(p)) ?? deduped[0];
            syncLegacy();
            await save("timeline");
            this.#rerenderPreservingScroll();
          };

          const card = div(cardsList, "xpkm-track-card");
          const topBar = div(card, "xpkm-track-card-top");
          const badgeGroup = div(topBar, "xpkm-track-card-title-group");
          span(badgeGroup, "xpkm-track-index-pill", `轨道 ${idx + 1}`);
          const liveTitle = span(badgeGroup, "xpkm-track-live-name", tr.label);
          span(badgeGroup, "xpkm-track-count-hint", `已绑定 ${boundPaths.length} 个路径`);

          const actions = div(topBar, "xpkm-track-card-actions");
          const mkTrackIconBtn = (ic: string, tip: string, disabled: boolean, fn: () => Promise<void>) => {
            const b = el(actions, "button", "xpkm-path-del-btn clickable-icon", undefined, {
              type: "button",
              ...(disabled ? { disabled: "true" } : {}),
            });
            setIcon(b, ic);
            setTip(b, tip);
            on(b, "click", () => {
              if (!disabled) void fn();
            });
          };
          mkTrackIconBtn("calendar-range", `在主区域打开「${tr.label}」动态时间轴聚合页`, false, async () => {
            await host.tlPage({ track: tr.id, focus: true });
          });
          mkTrackIconBtn("arrow-up", "上移此轨道", idx === 0, async () => {
            [s.todoTracks[idx - 1], s.todoTracks[idx]] = [s.todoTracks[idx], s.todoTracks[idx - 1]];
            await save("timeline");
            this.#rerenderPreservingScroll();
          });
          mkTrackIconBtn("arrow-down", "下移此轨道", idx === tracks.length - 1, async () => {
            [s.todoTracks[idx + 1], s.todoTracks[idx]] = [s.todoTracks[idx], s.todoTracks[idx + 1]];
            await save("timeline");
            this.#rerenderPreservingScroll();
          });
          mkTrackIconBtn(
            "trash-2",
            tracks.length <= 1 ? "至少保留 1 条待办轨道" : `删除「${tr.label}」`,
            tracks.length <= 1,
            async () => {
              if (s.todoTracks.length <= 1) return;
              s.todoTracks.splice(idx, 1);
              syncLegacy();
              await save("timeline");
              this.#rerenderPreservingScroll();
            },
          );

          const nameField = div(card, "xpkm-track-field");
          span(nameField, "xpkm-track-field-lbl", "轨道显示名称");
          const nameInp = el(nameField, "input", "xpkm-track-input", undefined, {
            type: "text",
            value: tr.label,
            placeholder: "例如：工作 / 私人 / 研学",
          });
          on(nameInp, "input", async () => {
            tr.label = nameInp.value.trim() || tr.id;
            liveTitle.setText(tr.label);
            await save("timeline");
          });

          const onlyDiaryRow = div(card, "xpkm-track-only-diary-row");
          const onlyDiaryInfo = div(onlyDiaryRow, "xpkm-track-only-diary-info");
          span(onlyDiaryInfo, "xpkm-track-field-lbl", "仅监听 diary/ 日记目录");
          span(
            onlyDiaryInfo,
            "xpkm-track-only-diary-desc",
            "开启后主目录仅聚合 diary/ 单日日记，忽略其他子文件夹中的 #todo。下方额外追加的目录或文件将作为豁免项正常扫描聚合。",
          );
          const onlyDiaryToggleHost = div(onlyDiaryRow, "xpkm-track-only-diary-ctl");
          const onlyDiarySet = new Setting(onlyDiaryToggleHost);
          onlyDiarySet.settingEl.addClass("xpkm-inline-mod-toggle");
          onlyDiarySet.addToggle((tg) =>
            tg.setValue(Boolean(tr.onlyDiary)).onChange(async (v) => {
              if (v) tr.onlyDiary = true;
              else delete tr.onlyDiary;
              await save("timeline");
              this.#rerenderPreservingScroll();
            }),
          );

          const pathsField = div(card, "xpkm-track-field");
          span(
            pathsField,
            "xpkm-track-field-lbl",
            tr.onlyDiary
              ? "绑定路径列表（主目录仅监听 diary/，下方追加路径自动豁免聚合）"
              : "绑定扫描路径列表（自动聚合目录下笔记 #todo 与 diary/ 日记）",
          );
          const pList = div(pathsField, "xpkm-path-list");
          boundPaths.forEach((bp, pIdx) => {
            const pRow = div(pList, "xpkm-path-entry");
            const af = this.app.vault.getAbstractFileByPath(bp);
            const isFile = af instanceof TFile || (!af && /\.md$/i.test(bp));
            const isPrimaryWrite = pIdx === 0 || bp === tr.path;
            const useDiary = s.timelineUseDiaryShards !== false;
            const diaryRoot = computeDiaryRootDir(bp);
            const onlyDiary = Boolean(tr.onlyDiary);
            const icSpan = span(pRow, "xpkm-path-entry-icon");
            setIcon(icSpan, isFile ? "file-text" : "folder");
            const badgeText =
              pIdx === 0
                ? useDiary
                  ? isFile
                    ? `主文件 · 速记存 ${diaryRoot}/`
                    : onlyDiary
                      ? `仅监听 ${diaryRoot}/`
                      : `全目录 · 速记存 ${diaryRoot}/`
                  : isFile
                    ? "主写入文件"
                    : "主写入目录"
                : isFile
                  ? onlyDiary
                    ? "豁免聚合文件"
                    : "聚合文件"
                  : onlyDiary
                    ? "豁免聚合目录"
                    : "递归聚合目录";
            const badgeEl = span(
              pRow,
              `xpkm-path-entry-badge ${pIdx === 0 || isPrimaryWrite ? "is-primary-write" : isFile ? "is-file" : "is-folder"}`,
              badgeText,
            );
            setTip(
              badgeEl,
              isFile
                ? `${pIdx > 0 && onlyDiary ? "豁免扫描文件" : "扫描文件"} ${bp}${
                    pIdx === 0 && useDiary ? `，侧栏新建速记与每日总结存入 ${diaryRoot}/` : ""
                  }`
                : pIdx === 0 && onlyDiary
                  ? `仅扫描 ${diaryRoot}/ 下的单日日记待办${useDiary ? `，新建速记与总结存入 ${diaryRoot}/` : ""}`
                  : pIdx > 0 && onlyDiary
                    ? `豁免「仅监听 diary/」限制，递归扫描 ${bp}/ 下的全部笔记 #todo`
                    : `递归扫描 ${bp}/ 下所有子文件夹笔记与 diary/ 中的 #todo${
                        pIdx === 0 && useDiary ? `，侧栏新建速记与每日总结存入 ${diaryRoot}/` : ""
                      }`,
            );

            const pInp = el(pRow, "input", "xpkm-path-entry-input", undefined, {
              type: "text",
              value: bp,
              autocomplete: "off",
              spellcheck: "false",
            });
            const saveOne = async () => {
              const nv = normalizeVaultPath(pInp.value).replace(/^\/+|\/+$/g, "").trim();
              if (nv === bp) return;
              const copy = [...boundPaths];
              if (!nv) {
                if (copy.length > 1) copy.splice(pIdx, 1);
                else return;
              } else {
                copy[pIdx] = nv;
              }
              await commitTrackPaths(copy);
            };
            this.#attachVaultPathSuggest(pInp, true, () => void saveOne());
            on(pInp, "change", () => void saveOne());
            on(pInp, "keydown", (ev: KeyboardEvent) => {
              if (ev.key === "Enter" && !ev.isComposing) {
                ev.preventDefault();
                pInp.blur();
              }
            });

            if (useDiary && /(?:^|\/)todo-timeline\.md$/i.test(bp)) {
              const parentDir = bp.replace(/\/?todo-timeline\.md$/i, "").trim();
              if (parentDir) {
                const toFolderBtn = el(pRow, "button", "xpkm-path-del-btn clickable-icon", undefined, {
                  type: "button",
                  "aria-label": `转为目录绑定 ${parentDir}`,
                });
                setIcon(toFolderBtn, "folder-sync");
                setTip(toFolderBtn, `升级为目录绑定「${parentDir}」（同时聚合该目录下笔记 #todo 与 ${parentDir}/diary/）`);
                on(toFolderBtn, "click", async () => {
                  const copy = [...boundPaths];
                  copy[pIdx] = parentDir;
                  await commitTrackPaths(copy);
                });
              }
            }

            if (pIdx > 0) {
              const promoteBtn = el(pRow, "button", "xpkm-path-del-btn clickable-icon", undefined, {
                type: "button",
                "aria-label": "移至首位作为默认写入目标",
              });
              setIcon(promoteBtn, "arrow-up");
              setTip(promoteBtn, "移至首位设为主写入路径");
              on(promoteBtn, "click", async () => {
                const copy = [...boundPaths];
                const [picked] = copy.splice(pIdx, 1);
                copy.unshift(picked);
                await commitTrackPaths(copy);
              });
            }

            const pDel = el(pRow, "button", "xpkm-path-del-btn clickable-icon", undefined, {
              type: "button",
              ...(boundPaths.length <= 1 ? { disabled: "true" } : {}),
            });
            setIcon(pDel, "trash-2");
            setTip(pDel, boundPaths.length <= 1 ? "每条轨道至少保留 1 个绑定路径" : `移除 ${bp}`);
            on(pDel, "click", async () => {
              if (boundPaths.length <= 1) return;
              const copy = [...boundPaths];
              copy.splice(pIdx, 1);
              await commitTrackPaths(copy);
            });
          });

          const addPathBar = div(pathsField, "xpkm-path-add-bar");
          const addPathInp = el(addPathBar, "input", "xpkm-path-add-input", undefined, {
            type: "text",
            placeholder: tr.onlyDiary
              ? "追加豁免聚合目录或文件，如 work/project-aurora、study/ai 或 inbox…"
              : "为该轨道追加聚合目录或文件，如 work、study/ai 或 inbox…",
            autocomplete: "off",
            spellcheck: "false",
          });
          const doAddTrackPath = async () => {
            const val = normalizeVaultPath(addPathInp.value).replace(/^\/+|\/+$/g, "").trim();
            if (!val) return;
            addPathInp.value = "";
            await commitTrackPaths([...boundPaths, val]);
          };
          this.#attachVaultPathSuggest(addPathInp, true, () => void doAddTrackPath());
          on(addPathInp, "keydown", (ev: KeyboardEvent) => {
            if (ev.key === "Enter" && !ev.isComposing) {
              ev.preventDefault();
              void doAddTrackPath();
            }
          });
          mkBtn(addPathBar, "xpkm-micro-btn", "+ 追加路径", () => void doAddTrackPath());

          const trackTplField = div(card, "xpkm-track-field");
          span(trackTplField, "xpkm-track-field-lbl", "该轨道专属日记模板（可选，留空继承上方默认 @templates/ 模板）");
          const trackTplBar = div(trackTplField, "xpkm-path-add-bar");
          const trackTplInp = el(trackTplBar, "input", "xpkm-path-add-input", undefined, {
            type: "text",
            value: tr.templatePath ?? "",
            placeholder: `留空默认使用 ${resolveEffectiveDiaryTemplatePath()}`,
            autocomplete: "off",
            spellcheck: "false",
          });
          const saveTrackTpl = async (valRaw: string) => {
            const clean = normalizeVaultPath(valRaw).replace(/^\/+|\/+$/g, "").trim();
            if (clean) tr.templatePath = clean;
            else delete tr.templatePath;
            await save("timeline");
          };
          this.#attachVaultPathSuggest(trackTplInp, true, async (picked) => {
            trackTplInp.value = picked;
            await saveTrackTpl(picked);
          });
          on(trackTplInp, "change", () => void saveTrackTpl(trackTplInp.value));
          mkBtn(trackTplBar, "xpkm-micro-btn", "打开模板", async () => {
            const targetTpl = resolveEffectiveDiaryTemplatePath(tr.templatePath);
            const af = this.app.vault.getAbstractFileByPath(targetTpl);
            if (!af) {
              toast(`未找到模板文件：${targetTpl}`);
              return;
            }
            const settingModal = (this.app as unknown as { setting?: { close?: () => void } }).setting;
            settingModal?.close?.();
            await host.go(targetTpl);
          });
        });

        addInt(
          body,
          "右侧日历侧栏每页加载天数",
          "右侧栏底部信息流按天分页加载，避免全年长列表一次性全量挂载 DOM。",
          "7",
          "todoFeedPageSize",
          3,
          60,
        );
        addBool(
          body,
          "统计面板合并当年归档记录 (archive/todo-YYYY.md)",
          "计算月度完成率与连续活跃天数时合并旧版当年归档分卷。",
          "includeCurrentYearArchiveInStats",
          "timeline",
        );
      },
    });

    createAccordionSection({
      id: "diary-shards",
      group: "timeline",
      badge: "日记分期",
      title: "diary/ 单日日记落盘与动态时间轴分页",
      desc: "控制按月、按季度、按年或平铺落盘单日日记文件，并配置动态时间轴聚合页每页日期数。",
      keywords: "diary shard period split page 日记 分期 按月 按季度 动态时间轴 分页",
      customToggle: {
        getValue: () => s.timelineUseDiaryShards !== false,
        onChange: async (v) => {
          s.timelineUseDiaryShards = v;
          await save("timeline");
          this.#rerenderPreservingScroll();
          toast(v ? "✅ 已启用 diary/ 单日日记落盘" : "⏸ 已切换为单文件时间轴落盘");
        },
      },
      buildBody: (body) => {
        const reorganizeAllTracks = async (period: TimelineSplitPeriod, reasonPrefix: string) => {
          let totalSplit = 0;
          let totalMoved = 0;
          let updatedBindings = false;
          for (const tr of s.todoTracks) {
            const primary = tr.paths?.[0] ?? tr.path;
            if (!primary || host.blk(primary)) continue;
            try {
              const res = await host.tl.reorganizeTimelineToDiary(primary, period);
              totalSplit += res.splitDays;
              totalMoved += res.movedFiles;
              if (/(?:^|\/)todo-timeline\.md$/i.test(primary) && !this.app.vault.getAbstractFileByPath(primary)) {
                const parentDir = primary.replace(/\/?todo-timeline\.md$/i, "").trim();
                if (parentDir) {
                  tr.paths = (tr.paths ?? [tr.path]).map((p, i) => (i === 0 ? parentDir : p));
                  tr.path = tr.paths[0];
                  updatedBindings = true;
                }
              }
            } catch (err) {
              toast(`整理「${tr.label}」失败：${err instanceof Error ? err.message : String(err)}`);
            }
          }
          if (updatedBindings) syncLegacyTracks();
          await save("timeline");
          if (totalSplit > 0 || totalMoved > 0) {
            toast(
              `✅ ${reasonPrefix}：已自动拆分 ${totalSplit} 天旧时间轴记录，重整移动 ${totalMoved} 个单日日记文件`,
            );
          } else {
            toast(`✅ ${reasonPrefix}（存量 diary/ 日记目录结构已对齐）`);
          }
          this.#rerenderPreservingScroll();
        };

        const periodLabels: Record<TimelineSplitPeriod, string> = {
          month: "按月分子目录",
          quarter: "按季度分子目录",
          year: "按年分子目录",
          flat: "平铺不分子目录",
        };
        addDd<TimelineSplitPeriod>(
          body,
          "diary/ 单日文件切分周期",
          "控制 diary/ 下单日文件的子目录归类方式，并同步作为动态时间轴页的周期筛选维度。切换选项时会自动整理迁移存量日记文件。",
          [
            ["month", "按月分子目录 (YYYY-MM/) · 默认"],
            ["quarter", "按季度分子目录 (YYYY-qN/)"],
            ["year", "按年分子目录 (YYYY/)"],
            ["flat", "平铺不分子目录 (diary/)"],
          ],
          s.timelineSplitPeriod || "month",
          async (v) => {
            s.timelineSplitPeriod = v;
            await save("timeline");
            await reorganizeAllTracks(v, `已切换为「${periodLabels[v]}」`);
          },
        ).addButton((btn) =>
          btn.setButtonText("立即整理存量").onClick(async () => {
            const p = s.timelineSplitPeriod || "month";
            await reorganizeAllTracks(p, `已按「${periodLabels[p]}」整理存量`);
          }),
        );

        addInt(
          body,
          "动态时间轴聚合页每页日期条目数",
          "中间打开的动态聚合时间轴主视图默认单页展示的日期条目数（底部带标准页码与跳页输入）。",
          "10",
          "timelinePageSize",
          3,
          60,
        );

        mkSet(
          body,
          "同步日记例外架构配置至 @config/config.yaml",
          "将单日日记目录 roots、切分周期、模板路径与豁免目录同步写入 @config/config.yaml（自动过滤本机 blocked_paths），便于 Python xpkm.py 直接识别处理。",
        ).addButton((btn) =>
          btn.setButtonText("🔄 立即同步至 @config/config.yaml").onClick(async () => {
            await syncDiaryToSharedConfig();
            toast("✅ 已将日记架构配置同步写入 @config/config.yaml");
          }),
        );
      },
    });

    // =========================================================================
    // C. 附件与媒体 (media) — 彻底单点拆分：图片附件 / 页面横幅 / 图片灯箱 / 外链与视频
    // =========================================================================
    const ensureImageToolsModule = async (turningOn: boolean) => {
      if (turningOn && !s.modules["image-tools"]) {
        await host.tog("image-tools", true);
      }
    };

    createAccordionSection({
      id: "image-paste",
      group: "media",
      badge: "图片附件",
      title: "图片粘贴重命名与 @attachments 归档",
      desc: "粘贴或拖入图片时弹窗确认命名、选择归档子目录并附加尺寸对齐修饰符，确认前零临时文件落盘。",
      keywords: "image paste attachment subfolder 图片 附件 粘贴 重命名 @attachments 子目录",
      customToggle: {
        getValue: () => Boolean(s.modules["image-tools"]) && s.imagePasteArchiveEnabled !== false,
        onChange: async (v) => {
          s.imagePasteArchiveEnabled = v;
          await ensureImageToolsModule(v);
          await save();
          toast(v ? "✅ 已启用图片粘贴归档接管" : "⏸ 已停用图片粘贴归档接管");
        },
      },
      buildBody: (body) => {
        addBool(
          body,
          "粘贴图片前弹出重命名与子目录确认框",
          "确认前零临时文件落盘（防同步冲突），支持实时切换子目录、推荐命名与 |center|75% 尺寸。",
          "confirmBeforeImagePaste",
        );
        addDd<"attachments" | "local-assets">(
          body,
          "图片归档基准位置",
          "选择统一归档至仓库根级 @attachments/ 或当前笔记同级 assets/。",
          [
            ["attachments", "仓库根目录 @attachments/（推荐）"],
            ["local-assets", "当前笔记同级 assets/"],
          ],
          s.imagePasteTarget,
          async (v) => {
            s.imagePasteTarget = v;
            await save();
          },
        );
        addText(
          body,
          "默认归档子目录（粘贴弹窗中可随时改选）",
          "留空时 @attachments 按笔记路径分目录，同级 assets 直接存图。可填 shared 或 {brain}/screenshots。截图按笔记名连续编号。",
          "本文路径、shared 或 {brain}",
          s.imagePasteSubfolder ?? "",
          async (v) => {
            s.imagePasteSubfolder = v.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim();
            await save();
          },
        );
      },
    });

    createAccordionSection({
      id: "page-banner",
      group: "media",
      badge: "页面横幅",
      title: "笔记顶部横幅 (Page Banner)",
      desc: "独立控制笔记顶部封面横幅渲染、属性面板缩略图选择预览、悬停小卡片横幅与 Shift 拖拽焦点。",
      keywords: "banner cover header 横幅 封面 顶部 图片预览",
      customToggle: {
        getValue: () => Boolean(s.modules["image-tools"]) && Boolean(s.bannerEnabled),
        onChange: async (v) => {
          s.bannerEnabled = v;
          await ensureImageToolsModule(v);
          await save("all");
          toast(v ? "✅ 已启用笔记顶部横幅" : "⏸ 已停用笔记顶部横幅");
        },
      },
      buildBody: (body) => {
        addDd<BannerDisplayStyle>(
          body,
          "横幅底部边缘样式",
          "渐变融合模式与笔记背景自然过渡，完整卡片模式保留清晰圆角底边。",
          [
            ["gradient", "底部柔和渐变融合 (Gradient · 默认)"],
            ["solid", "完整圆角裁切卡片 (Solid)"],
          ],
          s.bannerStyle ?? "gradient",
          async (v) => {
            s.bannerStyle = v;
            await save("all");
          },
        );
        addInt(body, "正文顶部横幅高度 (px)", "建议范围 140–320 px。", "210", "bannerHeight", 100, 480);
        addBool(
          body,
          "在双链悬停预览小卡片 (.hover-popover) 中展示横幅",
          "悬停预览带有 banner 属性的笔记时在卡片顶部渲染紧凑横幅。",
          "bannerShowInPopover",
          "all",
        );
        addInt(body, "悬停预览小卡片横幅高度 (px)", "建议范围 90–180 px。", "130", "bannerPopoverHeight", 70, 260);
        addBool(
          body,
          "允许按住 Shift + 鼠标拖拽横幅调整显示焦点",
          "松开鼠标后自动将焦点坐标写回笔记 YAML 的 banner_x 与 banner_y。",
          "bannerAllowShiftDrag",
        );

        this.#renderEditablePathList(body, {
          title: "Banner 横幅图片资源目录（支持配置一个或多个目录）",
          desc: "点击笔记属性 banner 旁的「选择预览」或命令面板更换横幅时，将聚合以下所有目录中的图片供缩略图预览与筛选。",
          items: Array.isArray(s.bannerFolders) && s.bannerFolders.length > 0 ? s.bannerFolders : [...DEFAULT_BANNER_FOLDERS],
          includeFiles: false,
          placeholder: "输入或选择图片目录，例如 @attachments/banners 或 @attachments/covers…",
          emptyText: "未配置目录，将默认读取 @attachments/banners。",
          onUpdate: async (next) => {
            s.bannerFolders = next.length > 0 ? next : [...DEFAULT_BANNER_FOLDERS];
            await save("all");
          },
        });
      },
    });

    createAccordionSection({
      id: "drawio",
      group: "drawio",
      badge: "Draw.io",
      title: "SVG 插图",
      desc: "预览和可编辑数据保存在同一份 SVG 中。",
      keywords: "drawio diagrams.net 绘图 流程图 SVG 保存与插入 新图保存目录 附件 路径 像素 插入宽度 显示与编辑 图表配色 深色 浅色 主题 双击插图编辑 灯箱 新建后打开编辑器 离线编辑器 离线图形编辑器 管理资源 缓存 下载 ZIP",
      buildBody: body => {
        mkSet(body, "新图保存目录", "相对于库根目录。留空恢复 @attachments/drawio，不会搬动已有文件。")
          .addText(txt => {
            txt.setPlaceholder(drawingFolder).setValue(s.drawioFolder);
            const commit = async () => {
              const folder = drawingDirectory(txt.getValue());
              if (!folder || host.fc() || host.blk(folder)) {
                txt.setValue(s.drawioFolder);
                toast("请输入允许访问的库内相对目录");
                return;
              }
              txt.setValue(folder);
              if (s.drawioFolder !== folder) { s.drawioFolder = folder; await save(); }
            };
            txt.inputEl.onblur = () => { void commit(); };
            txt.inputEl.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) txt.inputEl.blur(); };
          });
        addDd(body, "插入宽度", "新插入的图片使用此宽度，窄屏会自动缩小。", [
          ["0", "原始宽度"], ["320", "320 px"], ["480", "480 px"], ["640", "640 px"], ["800", "800 px"], ["960", "960 px"],
        ], String(s.drawioWidth), async value => { s.drawioWidth = Number(value); await save(); });
        addDd<typeof s.drawioTheme>(body, "图表配色", "控制当前库的插图和编辑器。固定色原图保留原有颜色。", [
          ["auto", "跟随 Obsidian"], ["light", "固定浅色"], ["dark", "固定深色"],
        ], s.drawioTheme, async value => { s.drawioTheme = value; await save("all"); });
        if (desktopRuntime(host.app)) {
          addBool(body, "双击插图编辑", "关闭后可用「编辑 Draw.io 图」命令。", "drawioDoubleClick");
          addBool(body, "新建后打开编辑器", "仅新建时打开，插入已有图时保持在笔记中。", "drawioEditNew");
          mkSet(body, "离线编辑器 · " + DRAWIO_VERSION, "下载或导入 ZIP。同一用户的多个库共用 ~/.xpkm/drawio/。")
            .addButton(btn => btn.setButtonText("管理资源").onClick(() => { void manageDrawio(host); }));
        }
      },
    });

    createAccordionSection({
      id: "image-lightbox",
      group: "media",
      badge: "图片灯箱",
      title: "正文图片画廊",
      desc: "在阅读视图或实时预览中点击插图，使用缩略图或左右方向键切换，滚轮缩放，拖动平移。按 Esc 关闭。",
      keywords: "lightbox gallery zoom image 灯箱 画廊 图片 放大 缩放 旋转 缩略图",
      customToggle: {
        getValue: () => Boolean(s.modules["image-tools"]) && Boolean(s.imageLightboxEnabled),
        onChange: async (v) => {
          s.imageLightboxEnabled = v;
          await ensureImageToolsModule(v);
          await save("all");
          toast(v ? "✅ 已启用正文图片画廊" : "⏸ 已停用正文图片画廊");
        },
      },
    });

    createAccordionSection({
      id: "link-embeds",
      group: "media",
      moduleId: "link-embeds",
      badge: "外链与视频",
      title: "网页摘要卡片与流媒体嵌入",
      desc: modById.get("link-embeds")?.description ?? "支持 [标题|embed](url) 网页卡片、|center|75% 对齐及 Bilibili / YouTube 播放器嵌入。",
      keywords: "link embed video bilibili youtube 外链 网页卡片 视频",
      buildBody: (body) => {
        addBool(
          body,
          "在实时预览 (Editor) 中直接渲染网页卡片与视频播放器",
          "支持 |embed、|100%、|center|75%、|right|460、|noembed 修饰符与流媒体嵌入。",
          "embedInLivePreview",
          "all",
        );
        addBool(
          body,
          "自动为所有普通外部链接生成摘要卡片（无需写 |embed）",
          "默认关闭，仅对显式标注 |embed 的链接或可播放视频生成卡片。",
          "autoEmbedExternalLinks",
          "all",
        );
      },
    });

    // =========================================================================
    // D. 阅读与写作 (editor) — 单点拆分：目录 / 代码块 / MOC 导航 / 写作交互 / 工具条 / 时间戳
    // =========================================================================
    createAccordionSection({
      id: "floating-toc",
      group: "editor",
      moduleId: "floating-toc",
      badge: "悬浮目录",
      title: "页内毛玻璃悬浮目录 (Floating TOC)",
      desc: modById.get("floating-toc")?.description ?? "侧边指示短线悬停展开毛玻璃目录卡片、章节搜索与滚动定位高亮。",
      keywords: "toc outline 目录 大纲 悬浮",
      buildBody: (body) => {
        addDd<TocDockSide>(
          body,
          "浮动目录停靠侧",
          "设置侧边目录指示线与展开面板停靠在编辑器左侧或右侧。",
          [
            ["left", "左侧边缘 (默认)"],
            ["right", "右侧边缘"],
          ],
          s.tocDockSide,
          async (v) => {
            s.tocDockSide = v;
            await save("all");
          },
        );
        addBool(body, "在时间轴笔记中显示浮动目录", "默认在 type: timeline 页面隐藏侧边目录以保持清爽。", "showTocOnTimeline", "all");
        addBool(body, "复制 Markdown 目录时附带 #anchor 跳转链接", "点击目录顶部复制图标时生成带章节锚点的缩进列表。", "tocCopyAsLinks");
      },
    });

    createAccordionSection({
      id: "codeblock-lite",
      group: "editor",
      moduleId: "codeblock-lite",
      badge: "代码块",
      title: "双态代码块顶栏与折叠",
      desc: "阅读与编辑 1:1 代码块顶栏、子块折叠、悬停作用域竖线、行内代码复制及旧版 ad-* 兼容。",
      keywords: "codeblock fold admonition 代码块 折叠 行号",
      buildBody: (body) => {
        addInt(
          body,
          "短代码块极简无顶栏行数阈值",
          "不超过该行数的短代码块隐藏三圆点顶栏与行号，仅保留右上角水印与悬停复制（设 0 关闭）。",
          "3",
          "compactCodeblockMaxLines",
          0,
          12,
        );
        addInt(
          body,
          "长代码块自动半折叠行数阈值",
          "超过该行数时默认展示前 N 行并在底部显示毛玻璃展开幕布栏。",
          "10",
          "codeblockCollapseThreshold",
          4,
          200,
        );
      },
    });

    createAccordionSection({
      id: "moc-navbar",
      group: "editor",
      badge: "MOC 导航",
      title: "MOC 索引页顶部导航栏",
      desc: "在 @INDEX.md 及标注 moc 的索引笔记顶部渲染主页、后退、前进与刷新快捷导航条。",
      keywords: "moc index navbar 索引 导航栏 @INDEX.md",
      customToggle: {
        getValue: () => Boolean(s.modules["editor-qol"]) && s.mocNavBarEnabled !== false,
        onChange: async (v) => {
          s.mocNavBarEnabled = v;
          if (v && !s.modules["editor-qol"]) await host.tog("editor-qol", true);
          await save("all");
          toast(v ? "✅ 已启用 MOC 索引顶部导航栏" : "⏸ 已停用 MOC 索引顶部导航栏");
        },
      },
    });

    createAccordionSection({
      id: "editor-qol",
      group: "editor",
      moduleId: "editor-qol",
      badge: "写作交互",
      title: "编辑器写作交互增强",
      desc: "复选框三态流转、view-mode 自动视图模式、状态栏路径复制、目录树自动定位与光标记忆。",
      keywords: "editor checkbox cursor statusbar 写作 复选框 光标 状态栏 窄屏 文件夹 同名笔记 @INDEX MOC Topic Domain 专题",
      buildBody: (body) => {
        addBool(body, "复选框三态点击流转 ([ ] → [/] → [x])", "点击待办复选框按「待办 → 进行中 → 已完成」三态循环。", "threeStateCheckboxClick");
        addBool(body, "在底部状态栏显示当前笔记目录路径 (📁)", "点击状态栏目录路径可一键复制当前笔记完整相对路径。", "showStatusBarPath", "all");
        addBool(body, "切换笔记时自动在左侧目录树定位高亮", "打开笔记后自动展开并定位其所在文件夹（不抢夺当前输入框焦点）。", "autoRevealActiveFile");
        addBool(body, "双击文件夹名打开目录笔记", "单击保留原生展开和折叠。双击打开本级 @INDEX.md，缺失时即时生成。", "openFolderNoteOnClick");
        addBool(body, "自动维护本机目录和总览", "启动及笔记变更时重建 @INDEX.md，只列直属目录和文档。原有手写内容先备份，长期说明请写进正文。同步更新自动生成的 Home.md，桌面端启用 M7 后可在空闲时刷新本机全文索引。", "autoMaintainIndexes");
        addBool(body, "记忆每篇笔记上次编辑光标与滚动位置", "保存在本机 @local/obsidian-state.json，不污染 Git 仓库。", "rememberCursorPosition");
        addInt(body, "窄屏自动收起左右侧边栏阈值 (px)", "窗口宽度低于该像素值时自动折叠左右侧栏专注阅读写作。", "860", "narrowSidebarWidth", 480, 1920);
      },
    });

    createAccordionSection({
      id: "editing-toolbar",
      group: "editor",
      moduleId: "editing-toolbar",
      badge: "格式工具条",
      title: "排版与多彩高亮工具条",
      desc: modById.get("editing-toolbar")?.description ?? "四色圆角高亮、字体颜色、表格/Callout 快速插入与一键清除格式。",
      keywords: "toolbar highlight format 工具条 高亮 格式刷",
      buildBody: (body) => {
        addDd<ToolbarPosition>(
          body,
          "排版工具条展示形态",
          "默认收纳在底部状态栏橙色格式刷图标中，按需弹出不遮挡正文。",
          [
            ["statusbar-brush", "状态栏橙色格式刷弹窗 (🧹 · 默认)"],
            ["floating-aa", "右下角悬浮按钮 (Aa)"],
            ["top-docked", "编辑器顶部常驻工具栏"],
            ["bottom-docked", "编辑器底部常驻工具栏"],
          ],
          s.toolbarPosition,
          async (v) => {
            s.toolbarPosition = v;
            await save("all");
          },
        );
      },
    });

    createAccordionSection({
      id: "template-engine",
      group: "editor",
      badge: "模板引擎",
      title: "动态模板与用户脚本引擎 (@templates)",
      desc: "原生集成 Templater 动态模板 (<% tp.date / tp.file / tp.system / tp.user %>) 与 @templates/scripts/*.js 自定义脚本调用。",
      keywords: "template templater tp.user script @templates 模板 脚本 动态模板 getweather getrandomImage",
      customToggle: {
        getValue: () => s.templateEngineEnabled !== false,
        onChange: async (v) => {
          s.templateEngineEnabled = v;
          await save();
          toast(v ? "✅ 已启用原生动态模板与用户脚本引擎" : "⏸ 已停用动态模板引擎");
        },
      },
      buildBody: (body) => {
        const tplFolderSet = mkSet(
          body,
          "模板文件夹路径",
          "存放 Markdown 动态模板的系统目录（支持 <% tp.* %>、<%* JS 控制流 %> 与 {{date:...}} 语法）。",
        );
        tplFolderSet.addText((txt) => {
          txt
            .setPlaceholder("@templates")
            .setValue(s.templatesFolder || "@templates")
            .onChange(async (v) => {
              s.templatesFolder = normalizeVaultPath(v).replace(/^\/+|\/+$/g, "").trim() || "@templates";
              await save();
            });
          this.#attachVaultPathSuggest(txt.inputEl, false, async (picked) => {
            s.templatesFolder = picked || "@templates";
            txt.setValue(s.templatesFolder);
            await save();
          });
        });

        const scriptStatus = div(body, "xpkm-muted-hint");
        scriptStatus.style.marginBottom = "8px";
        const refreshScriptStatus = () => {
          void host.tpl
            .discoverUserScriptNames(s.templateUserScriptsFolder || "@templates/scripts")
            .then((names) => {
              const uniqueDisplay = [...new Set(names.filter((n) => n === n.toLowerCase() || /[A-Z]/.test(n)))];
              scriptStatus.setText(
                uniqueDisplay.length > 0
                  ? `已挂载 tp.user 脚本函数：${uniqueDisplay.map((n) => `tp.user.${n}()`).join("、")}`
                  : "当前脚本目录暂无自定义 .js 文件（内置 getweather / getrandomImage / getTitleSnippet 始终可用）。",
              );
            });
        };

        const scriptFolderSet = mkSet(
          body,
          "用户脚本目录 (tp.user.*)",
          "自动加载该目录下的 CommonJS .js 脚本并挂载为 tp.user.<文件名>()（如 @templates/scripts/getweather.js）。",
        );
        scriptFolderSet.addText((txt) => {
          txt
            .setPlaceholder("@templates/scripts")
            .setValue(s.templateUserScriptsFolder || "@templates/scripts")
            .onChange(async (v) => {
              s.templateUserScriptsFolder =
                normalizeVaultPath(v).replace(/^\/+|\/+$/g, "").trim() || "@templates/scripts";
              await save();
              refreshScriptStatus();
            });
          this.#attachVaultPathSuggest(txt.inputEl, false, async (picked) => {
            s.templateUserScriptsFolder = picked || "@templates/scripts";
            txt.setValue(s.templateUserScriptsFolder);
            await save();
            refreshScriptStatus();
          });
        });
        refreshScriptStatus();

        addBool(
          body,
          "新建笔记时自动执行 <% tp %> 动态模板语法",
          "使用核心模板或外部创建含 <% ... %> 的新笔记时，自动在落盘后执行动态脚本并定位 <% tp.file.cursor() %> 光标。",
          "templateTriggerOnFileCreate",
        );
      },
    });

    createAccordionSection({
      id: "frontmatter-touch",
      group: "editor",
      moduleId: "frontmatter-touch",
      badge: "时间戳",
      title: "Frontmatter 秒级时间戳自动维护",
      desc:
        modById.get("frontmatter-touch")?.description ??
        "新建笔记自动补齐 created / updated，编辑保存防抖刷新精确到秒的 updated 时间戳。",
      keywords: "frontmatter yaml timestamp created updated 时间戳 秒级 元数据",
      buildBody: (body) => {
        addBool(
          body,
          "created / updated 精确到秒 (YYYY-MM-DD HH:mm:ss)",
          "开启后写入精确到秒的标准时间戳（并在属性面板直观显示到秒），同时作为目录轨道同日 #todo 倒序依据。",
          "frontmatterTimestampWithSeconds",
        );
        addBool(
          body,
          "新建笔记自动补齐 created 与 updated",
          "在知识库新建 Markdown 笔记时自动注入 created 与 updated 字段（自动跳过 @local、@config、@raw 等系统目录）。",
          "frontmatterAutoInitOnCreate",
        );
        addInt(
          body,
          "编辑后更新 updated 字段的防抖延迟 (ms)",
          "避免高频打字期间频繁触发文件写回。",
          "2500",
          "frontmatterTouchDebounceMs",
          500,
          30000,
        );
      },
    });

    // =========================================================================
    // E. 检索与工作区 (system) — 单点拆分：模型与密钥 / CLI 桥接 / 工作区 / 最近文件
    // =========================================================================
    createAccordionSection({
      id: "inference-models",
      group: "system",
      desktopOnly: true,
      badge: "模型与密钥",
      title: "Embedding 与精排模型密钥 (@local)",
      desc: "独立配置向量模型与精排模型的 Base URL、模型名与私密 API Key（仅存本机 @local/config.yaml）。",
      keywords: "embedding reranker judge model sk api key 模型 密钥 向量 精排",
      buildBody: (body) => {
        if (!desktopRuntime(host.app)) {
          div(body, "xpkm-setting-no-sub", "推理服务配置仅在桌面端启用。");
          return;
        }

        div(
          body,
          "xpkm-local-secret-banner",
          "🔒 安全存储机制：下方填写的 Base URL、模型名称与 API Key (sk-...) 仅写入本机 @local/config.yaml（已自动排除在 Git / 飞牛同步之外），共享 @config/config.yaml 绝不保存任何明文密钥。",
        );

        const modelHost = div(body, "xpkm-inference-form-host");
        const mountInferenceForm = (snap: LocalInferenceConfigSnapshot) => {
          this.#cachedInferenceSnap = snap;
          modelHost.empty();

          const draft = {
            embedding: { ...snap.embedding },
            judge: { ...snap.judge },
          };

          const buildSecretInput = (
            parent: HTMLElement,
            label: string,
            desc: string,
            placeholder: string,
            initialVal: string,
            onVal: (v: string) => void,
          ) => {
            const st = mkSet(parent, label, desc);
            const box = div(st.controlEl, "xpkm-secret-input-wrap");
            const inp = el(box, "input", "xpkm-secret-input", undefined, {
              type: "password",
              value: initialVal,
              placeholder,
              autocomplete: "off",
              spellcheck: "false",
            });
            const eye = el(box, "button", "xpkm-path-del-btn clickable-icon", undefined, {
              type: "button",
              "aria-label": "显示/隐藏密钥",
            });
            setIcon(eye, "eye");
            setTip(eye, "显示 / 隐藏 API Key");
            let shown = false;
            on(eye, "click", () => {
              shown = !shown;
              inp.type = shown ? "text" : "password";
              eye.empty();
              setIcon(eye, shown ? "eye-off" : "eye");
            });
            on(inp, "input", () => onVal(inp.value));
          };

          el(modelHost, "div", "xpkm-set-group-divider", "Embedding 向量嵌入模型 (/v1/embeddings)");
          addToggle(
            modelHost,
            "启用向量语义嵌入",
            "关闭后自动优雅降级为纯 SQLite FTS5 全文检索。",
            draft.embedding.enabled,
            async (v) => {
              draft.embedding.enabled = v;
            },
          );
          addText(
            modelHost,
            "Embedding Base URL",
            "支持本地 llama-swap (http://127.0.0.1:19292) 或任意 OpenAI 兼容网关 (https://.../v1)。",
            "http://127.0.0.1:19292",
            draft.embedding.baseUrl,
            (v) => {
              draft.embedding.baseUrl = v;
            },
          );
          addText(
            modelHost,
            "Embedding 模型名称 (Model)",
            "例如 qwen3-embedding-4b、Qwen/Qwen3-Embedding-4B 或 text-embedding-3-large。",
            "qwen3-embedding-4b",
            draft.embedding.model,
            (v) => {
              draft.embedding.model = v;
            },
          );
          addText(
            modelHost,
            "向量维度 (Dimensions)",
            "需与所选 Embedding 模型输出维度一致（qwen3-embedding-4b 为 2560）。",
            "2560",
            String(draft.embedding.dimensions ?? 2560),
            (v) => {
              const n = Number(v);
              if (Number.isFinite(n) && n >= 16) draft.embedding.dimensions = Math.floor(n);
            },
          );
          buildSecretInput(
            modelHost,
            "Embedding API Key (SK)",
            `本地免鉴权服务可留空，也可留空并改由系统环境变量 ${draft.embedding.apiKeyEnv || "XPKM_EMBEDDING_API_KEY"} 注入。`,
            "sk-...（仅保存在本机 @local/config.yaml）",
            draft.embedding.apiKey,
            (v) => {
              draft.embedding.apiKey = v;
            },
          );

          el(modelHost, "div", "xpkm-set-group-divider", "Judge / Reranker 深度精排模型");
          addToggle(
            modelHost,
            "启用二阶段精排模型",
            "关闭后高级搜索使用 FTS5 + Vector 的 RRF 混合分数排序。",
            draft.judge.enabled,
            async (v) => {
              draft.judge.enabled = v;
            },
          );
          addText(
            modelHost,
            "Judge / Reranker Base URL",
            "支持本地 19292 端口或云端 Rerank API 端点。",
            "http://127.0.0.1:19292",
            draft.judge.baseUrl,
            (v) => {
              draft.judge.baseUrl = v;
            },
          );
          addText(
            modelHost,
            "Judge / Reranker 模型名称 (Model)",
            "例如本地 d3-nano，或标准重排模型 Qwen/Qwen3-Reranker-4B、bge-reranker-v2-m3。",
            "d3-nano",
            draft.judge.model,
            (v) => {
              draft.judge.model = v;
            },
          );
          addDd<string>(
            modelHost,
            "精排接口协议 (Protocol)",
            "auto 模式下模型名含 rerank 自动走标准 /v1/rerank，d3-nano 自动走 /v1/systemone。",
            [
              ["auto", "自动识别 (Auto · 默认)"],
              ["systemone", "d3-nano SystemOne (/v1/systemone)"],
              ["rerank", "标准 OpenAI / Cohere / SiliconFlow (/v1/rerank)"],
            ],
            draft.judge.protocol ?? "auto",
            async (v) => {
              draft.judge.protocol = v;
            },
          );
          buildSecretInput(
            modelHost,
            "Judge / Reranker API Key (SK)",
            `本地免鉴权服务可留空，也可通过环境变量 ${draft.judge.apiKeyEnv || "XPKM_JUDGE_API_KEY"} 注入。`,
            "sk-...（仅保存在本机 @local/config.yaml）",
            draft.judge.apiKey,
            (v) => {
              draft.judge.apiKey = v;
            },
          );

          const btnBar = div(modelHost, "xpkm-inference-save-bar");
          mkBtn(btnBar, "mod-cta", "💾 保存模型与密钥至 @local/config.yaml", async () => {
            try {
              await host.cfg.saveLocalInferenceSnapshot(draft);
              this.#cachedInferenceSnap = {
                embedding: { ...draft.embedding },
                judge: { ...draft.judge },
              };
              toast("✅ 已安全写入 @local/config.yaml 并即时生效");
            } catch (err) {
              toast(`❌ 保存失败：${err instanceof Error ? err.message : String(err)}`);
            }
          });
          mkBtn(btnBar, "", "🩺 运行连通性体检 (Doctor)", async () => {
            try {
              await host.cfg.saveLocalInferenceSnapshot(draft);
              this.#cachedInferenceSnap = {
                embedding: { ...draft.embedding },
                judge: { ...draft.judge },
              };
              await host.cli("doctor");
            } catch (err) {
              toast(`❌ 执行失败：${err instanceof Error ? err.message : String(err)}`);
            }
          });
        };

        if (this.#cachedInferenceSnap) {
          mountInferenceForm(this.#cachedInferenceSnap);
        } else {
          div(modelHost, "xpkm-path-empty", "正在读取 @config/config.yaml 与 @local/config.yaml 配置…");
          void host.cfg.readInferenceSnapshot().then((snap) => {
            if (!modelHost.isConnected) return;
            const scroller = this.#getScrollHost();
            const prevTop = scroller.scrollTop;
            mountInferenceForm(snap);
            if (prevTop > 0) scroller.scrollTop = prevTop;
          });
        }
      },
    });

    createAccordionSection({
      id: "xpkm-bridge",
      group: "system",
      moduleId: "xpkm-bridge",
      desktopOnly: true,
      badge: "CLI 桥接",
      title: "本地 Python 与 XPKM CLI 运行时",
      desc: "配置本机 Python 解释器与 xpkm.py 脚本路径，桥接混合语义检索、增量索引与知识库体检。",
      keywords: "python cli bridge xpkm.py 检索 索引 体检",
      buildBody: (body) => {
        if (!desktopRuntime(host.app)) {
          div(body, "xpkm-setting-no-sub", "本地 Python CLI 桥接仅在桌面端启用。");
          return;
        }
        const cli = host.st.getState().cliOverrides;
        addText(body, "Python 解释器路径", "默认调用系统 PATH 中的 python。", "python", cli.pythonPath ?? "", (v) => {
          host.st.setCliOverrides({ pythonPath: v.trim() || undefined });
        });
        addText(
          body,
          "xpkm.py 脚本路径",
          "留空时依次查找当前库的 setup/tools/xpkm/xpkm.py 和根目录 xpkm.py。外部脚本需填绝对路径。",
          "留空自动探测",
          cli.xpkmScriptPath ?? "",
          (v) => {
            host.st.setCliOverrides({ xpkmScriptPath: v.trim() || undefined });
          },
        );
        mkSet(body, "命令行工具即时诊断", "一键调用本机 xpkm.py 执行环境体检或增量刷新索引。")
          .addButton((b) => b.setButtonText("🩺 运行 Doctor 自检").onClick(() => void host.cli("doctor")))
          .addButton((b) => b.setButtonText("🔄 刷新增量索引").onClick(() => void host.cli("index")));
      },
    });

    createAccordionSection({
      id: "workspace-plus",
      group: "system",
      moduleId: "workspace-plus",
      badge: "工作区",
      title: "Workspace Plus 快照锁定与实时记忆",
      desc:
        modById.get("workspace-plus")?.description ??
        "每个工作区可独立选择「🔒 锁定快照（切换即重置）」或「🔄 实时记忆（自动刷新中间文档卡片）」，并支持一键归档当前布局。",
      keywords: "workspace layout snapshot 工作区 归档 锁定 实时记忆",
      buildBody: (body) => {
        const curWs = host.wsName();
        const archSet = mkSet(
          body,
          `当前激活工作区：${curWs}`,
          "点击右侧按钮可将当前窗口所有打开的中间文档卡片、分屏与左右侧栏一键归档保存至当前工作区。也可在状态栏点击工作区胶囊单独切换每个工作区的「🔒 锁定 / 🔄 记忆」模式。",
        );
        archSet.addButton((b) =>
          b.setButtonText("↺ 重置至归档").onClick(() => {
            void host.wsReset();
          }),
        );
        archSet.addButton((b) =>
          b
            .setCta()
            .setButtonText(`📥 归档当前布局至「${curWs}」`)
            .onClick(() => {
              host.wsArchive();
            }),
        );

        addDd<WorkspacePersistMode>(
          body,
          "新建/未单独指定工作区的默认模式",
          "「🔒 锁定快照」下临时开关标签不污染工作区存档，切换即重置。「🔄 实时记忆」下每次打开或关闭中间卡片会自动刷新该工作区存档。",
          [
            ["locked", "🔒 锁定归档快照（切换即重置 · 推荐默认）"],
            ["live", "🔄 实时记忆刷新（自动保存中间打开的文档卡片）"],
          ],
          s.workspaceDefaultMode ?? "locked",
          async (v) => {
            s.workspaceDefaultMode = v;
            s.workspaceSaveOnChange = v === "live";
            s.workspaceSaveOnSwitch = v === "live";
            await save("workspace");
          },
        );
      },
    });

    createAccordionSection({
      id: "recent-files",
      group: "system",
      moduleId: "recent-files",
      badge: "最近文件",
      title: "最近打开文件侧栏 (Recent Files)",
      desc:
        modById.get("recent-files")?.description ??
        "左侧边栏时钟页签展示最近打开的文档、画布与代码文件，历史记录仅保存在本机 @local/obsidian-state.json。",
      keywords: "recent files history 最近文件 历史 侧栏",
      buildBody: (body) => {
        const openRow = mkSet(
          body,
          "最近打开文件面板操作",
          "历史记录保存在 @local/obsidian-state.json，不污染 Git 同步且严格过滤本机 blocked_paths 隐私目录。",
        );
        openRow.addButton((b) =>
          b.setButtonText("🕒 在左侧栏打开").onClick(() => {
            void host.recent({ focus: true });
          }),
        );
        openRow.addButton((b) =>
          b.setButtonText("🧹 清空历史记录").onClick(() => {
            host.st.setRecentFiles([]);
            host.emit("workspace");
            toast("🧹 已清空最近打开文件记录");
          }),
        );

        addInt(body, "最大保留文件数量", "左侧栏最近文件历史最多记录的总条目数（建议 30–200）。", "50", "recentMaxFiles", 5, 500);
        addInt(body, "每页渲染文件数量", "超过每页条数时自动分页展示，保持侧边栏秒开零卡顿。", "20", "recentPageSize", 10, 100);
        addDd<"file-open" | "active-leaf-change">(
          body,
          "记录更新触发时机",
          "选择在打开文件时更新顺序，或在每次激活切换标签页时均置顶。",
          [
            ["file-open", "打开文件时记录 (file-open · 默认)"],
            ["active-leaf-change", "切换激活标签页时均置顶 (active-leaf-change)"],
          ],
          s.recentUpdateOn ?? "file-open",
          async (v) => {
            s.recentUpdateOn = v;
            await save("workspace");
          },
        );
        addBool(
          body,
          "忽略已加入书签 (Bookmarks) 的文件",
          "开启后，已在核心书签面板收藏的文件不再重复出现在最近文件列表中。",
          "recentOmitBookmarks",
          "workspace",
        );

        this.#renderEditablePathList(body, {
          title: "最近文件排除路径列表（支持目录、文件或 /正则/）",
          desc: "匹配以下路径或前缀的文件不会进入最近打开列表。",
          items: Array.isArray(s.recentOmittedPaths) ? s.recentOmittedPaths : [...DEFAULT_RECENT_OMITTED_PATHS],
          includeFiles: true,
          placeholder: "输入要排除的目录或文件路径，例如 @logs、inbox 或 /^meta\\//…",
          emptyText: "当前无额外排除路径（本机 blocked_paths 隐私路径始终自动排除）。",
          onUpdate: async (next) => {
            s.recentOmittedPaths = next;
            await save("workspace");
          },
        });

        addText(
          body,
          "排除包含指定标签的笔记（逗号分隔）",
          "带有这些标签（Frontmatter 或正文标签）的笔记不会出现在最近列表中，例如 archive, fleeting。",
          "留空或填标签名，逗号分隔",
          (s.recentOmittedTags ?? []).join(", "),
          async (v) => {
            s.recentOmittedTags = v
              .split(",")
              .map((t) => t.trim().replace(/^#+/, ""))
              .filter(Boolean);
            await save("workspace");
          },
        );
      },
    });

    applyCardVisibility();

    if (preserveScroll) {
      realContainerEl.replaceChildren(...Array.from(containerEl.childNodes));
    }
  }
}
