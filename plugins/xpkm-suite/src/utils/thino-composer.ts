import {
  Component,
  FuzzySuggestModal,
  Menu,
  Modal,
  TFile,
  setIcon,
} from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import type { TimelineTrack } from "../types.ts";
import { editComposer, inspectComposer, type ComposerKind } from "./composer-entry.ts";
import { computeEncodedRelativeLink, formatDateISO, formatDateTimeISO, normalizeVaultPath } from "./markdown.ts";
import {
  createComposerEditorOwner,
  cycleNthMarkdownTaskCheckbox,
  cycleTaskLineText,
  editorPosToOffset,
  extractEmbeddedEditorConstructor,
  indentComposerSelection,
  insertComposerTimestampSnippet,
  offsetToEditorPos,
  toggleComposerChecklistLine,
  type EmbeddedMarkdownEditorCtor,
} from "./module-logic.ts";
import {
  div,
  el,
  getConfiguredTracks,
  getTrackFilePath,
  halt,
  isLegacyWorkWritePath,
  mkIconBtn,
  mountOuterCornerModalClose,
  off,
  on,
  qsa,
  renderTrackSegmented,
  resolveEffectiveTrack,
  setTip,
  span,
  toast,
} from "./ui.ts";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp"]);
const DEFAULT_QUICK_TAGS = ["#工作日志", "#xpkm"];
const COMPOSER_PLACEHOLDER = "你现在在想什么？";
const embeddedEditorCtorCache = new WeakMap<object, EmbeddedMarkdownEditorCtor>();

function resolveLiveEditorCtor(app: XpkmSuiteHost["app"]): EmbeddedMarkdownEditorCtor | null {
  const key = app as unknown as object;
  const cached = embeddedEditorCtorCache.get(key);
  if (cached) return cached;
  const extracted = extractEmbeddedEditorConstructor(app, undefined, Component.prototype);
  if (extracted) embeddedEditorCtorCache.set(key, extracted);
  return extracted;
}

export async function runTimelineArchiveAction(host: XpkmSuiteHost, trackPath: string): Promise<void> {
  try {
    const res = await host.tl.archivePastYears(trackPath);
    if (res.movedSections === 0) {
      toast("✨ 当前时间轴内没有往年日期记录需要归档");
    } else {
      toast(`📦 已无损归档 ${res.movedSections} 个往年日期节至：${res.archivePaths.join(", ")}`);
      host.emit("timeline");
    }
  } catch (err) {
    toast(`归档失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

class VaultLinkPickerModal extends FuzzySuggestModal<TFile> {
  #host: XpkmSuiteHost;
  #fromPath: string;
  #onPick: (markdownLink: string) => void;
  #unsub: (() => void) | null = null;

  constructor(host: XpkmSuiteHost, fromPath: string, onPick: (markdownLink: string) => void) {
    super(host.app);
    this.#host = host;
    this.#fromPath = fromPath;
    this.#onPick = onPick;
    this.setPlaceholder("搜索知识库笔记或 @attachments 附件插入相对链接…");
  }

  onOpen(): void {
    super.onOpen();
    let open = true;
    const rawUnsub = this.#host.cfg.onChange(() => {
      void this.#host.cfg.whenIdle().then(() => {
        if (!open) return;
        if (this.#host.fc() || this.#host.blk(this.#fromPath)) {
          this.close();
        }
      });
    });
    this.#unsub = () => {
      open = false;
      rawUnsub();
    };
  }

  onClose(): void {
    this.#unsub?.();
    this.#unsub = null;
    super.onClose();
  }

  getItems(): TFile[] {
    if (!this.#host.cfg.isReady() || this.#host.fc()) return [];
    return this.#host.app.vault
      .getFiles()
      .filter((f) => {
        const p = normalizeVaultPath(f.path);
        if (p.startsWith(".") || p.includes(".sync-conflict") || this.#host.blk(p)) {
          return false;
        }
        return f.extension === "md" || IMAGE_EXTS.has(f.extension.toLowerCase());
      })
      .sort((a, b) => b.stat.mtime - a.stat.mtime);
  }

  getItemText(item: TFile): string {
    return `${item.basename} (${normalizeVaultPath(item.path)})`;
  }

  onChooseItem(item: TFile): void {
    if (this.#host.blk(item.path) || this.#host.blk(this.#fromPath)) {
      toast("🔒 受保护路径已取消插入链接");
      return;
    }
    const rel = computeEncodedRelativeLink(this.#fromPath, item.path);
    const isImg = IMAGE_EXTS.has(item.extension.toLowerCase());
    const cache = item.extension === "md" ? this.#host.mc(item) : null;
    const title =
      typeof cache?.frontmatter?.title === "string" && cache.frontmatter.title.trim()
        ? cache.frontmatter.title.trim()
        : item.basename;
    this.#onPick(isImg ? `![${item.basename}](${rel})` : `[${title}](${rel})`);
  }
}

export interface ThinoComposerOptions {
  host: XpkmSuiteHost;
  tp: () => string;
  dt: () => string;
  kt?: readonly string[];
  gkt?: () => readonly string[];
  mod?: boolean;
  val?: string;
  s0?: number;
  s1?: number;
  ok?: () => void;
  pop?: (draft: string, selStart: number, selEnd: number) => void;
}

export interface ThinoComposerHandle {
  el: HTMLElement;
  readonly lv: boolean;
  v(): string;
  s(): { start: number; end: number };
  w(val: string, selStart?: number, selEnd?: number): void;
  f(): void;
  k(): void;
}

interface ComposerInputBackend {
  readonly l: boolean;
  v(): string;
  s(): { start: number; end: number };
  w(val: string, selStart?: number, selEnd?: number): void;
  ins(snippet: string): void;
  f(): void;
  dis(disabled: boolean): void;
  lay(): void;
  kill(): void;
}

export function renderThinoComposer(
  parent: HTMLElement,
  opts: ThinoComposerOptions,
): ThinoComposerHandle {
  const { host } = opts;
  const isModal = Boolean(opts.mod);
  const ownerComp = new Component();
  ownerComp.load();

  const card = div(parent, `xpkm-thino-composer ${isModal ? "is-modal is-expanded" : ""}`.trim());
  const kindBar = div(card, "xpkm-thino-modes");
  const modeButtons = new Map<ComposerKind, HTMLButtonElement>();
  const editorHost = div(card, "xpkm-thino-editor-host is-empty");
  editorHost.setAttr("data-placeholder", COMPOSER_PLACEHOLDER);

  const maxH = isModal ? 320 : 220;
  let submitBtn!: HTMLButtonElement;
  let submitting = false;
  let destroyed = false;

  let backend!: ComposerInputBackend;
  let fallback = host.st.getState().composerKind;

  const draft = () => {
    const diary = host.tl.isDiaryTarget(opts.tp());
    const info = inspectComposer(backend.v(), backend.s().start, opts.dt(), diary ? fallback : "todo");
    return { ...info, diary };
  };

  const syncUi = () => {
    if (destroyed || !backend) return;
    const val = backend.v();
    if (!val) fallback = host.st.getState().composerKind;
    const { kind, hasBody, diary } = draft();
    for (const [key, btn] of modeButtons) {
      btn.toggleClass("is-active", key === kind);
      btn.setAttribute("aria-pressed", String(key === kind));
      btn.disabled = !diary && key === "memo";
    }
    editorHost.toggleClass("is-empty", val.length === 0);
    backend.lay();
    if (submitBtn) {
      submitBtn.disabled = submitting || !hasBody;
    }
  };

  const doSubmit = async () => {
    if (submitting || destroyed) return;
    const { kind, hasBody, hasMemo, wrongDay, diary } = draft();
    if (!hasBody) return;
    if (!diary && hasMemo) {
      toast("此轨道使用旧版单文件时间轴。请切换到日记轨道再提交速记。");
      return;
    }
    const trackPath = opts.tp();
    const targetDate = opts.dt();
    if (diary && wrongDay) {
      toast("时间戳日期与所选日期 " + targetDate + " 不一致。请调整时间戳或重新选择日历日期。");
      return;
    }
    const text = backend.v().trim();
    submitting = true;
    backend.dis(true);
    if (submitBtn) submitBtn.disabled = true;
    try {
      await host.cfg.whenIdle();
      if (destroyed) return;
      if (trackPath !== opts.tp() || targetDate !== opts.dt()) {
        toast("目标轨道或日期已切换，请确认草稿后重新提交。");
        return;
      }
      if (host.blk(trackPath)) {
        toast("🔒 当前轨道受隐私策略保护");
        return;
      }
      const ok = await host.tl.quickAddTask(trackPath, text, {
        dateISO: targetDate,
        kind: diary ? fallback : "todo",
        allowLegacyFallback: isLegacyWorkWritePath(host, trackPath),
      });
      if (ok && !destroyed) {
        if (diary && kind !== host.st.getState().composerKind) host.st.update({ composerKind: kind });
        if (trackPath !== opts.tp() || targetDate !== opts.dt() || text !== backend.v().trim()) {
          toast("原草稿已提交到 " + targetDate + "，当前编辑内容已保留。");
          host.emit("timeline");
          return;
        }
        backend.w("");
        if (!isModal) card.removeClass("is-expanded");
        toast(`✅ 已记录到 ${targetDate} 时间轴`);
        host.emit("timeline");
        opts.ok?.();
      } else if (!ok && !destroyed) {
        toast("未写入时间轴，请检查记录内容与目标章节。草稿已保留。");
      }
    } catch (error) {
      toast("记录提交失败，草稿已保留。" + (error instanceof Error ? error.message : String(error)));
    } finally {
      submitting = false;
      if (!destroyed) {
        backend.dis(false);
        syncUi();
      }
    }
  };

  // Mount Live-Preview CM6 Editor when `app.embedRegistry.embedByExtension.md` is available, else `<textarea>` fallback
  const mountLiveCm6Backend = (): ComposerInputBackend | null => {
    const BaseCtor = resolveLiveEditorCtor(host.app);
    if (!BaseCtor) return null;
    const Ctor = BaseCtor;

    // CRITICAL (#113): NEVER attach a vault TFile to SubEditor's owner (`file: null`, `path: ""`).
    // A non-null `owner.file` causes Obsidian to emit `file-open` on focus, triggering File Explorer focus ping-pong!
    const owner = createComposerEditorOwner(host.app);

    let ready = false;
    class SubEditor extends Ctor {
      updateBottomPadding(): void {
        // Keep compact card geometry without 300px bottom editor padding
      }
      onFocus(...args: unknown[]): void {
        const ws = (
          host.app as unknown as {
            workspace?: { activeEditor?: { file?: unknown } | null };
          }
        ).workspace;
        const prevEditor = ws?.activeEditor;
        const baseProto = Ctor.prototype as unknown as {
          onFocus?: (...a: unknown[]) => void;
        };
        if (typeof baseProto.onFocus === "function") {
          baseProto.onFocus.apply(this, args);
        }
        // Guarantee activeEditor never exposes a TFile from this embedded composer
        if (ws && ws.activeEditor && ws.activeEditor !== prevEditor && ws.activeEditor.file) {
          ws.activeEditor = prevEditor ?? null;
        }
      }
      onUpdate(update: unknown, changed: boolean): void {
        if (typeof super.onUpdate === "function") {
          super.onUpdate(update, changed);
        }
        if (ready) syncUi();
      }
    }

    let inst: InstanceType<typeof SubEditor> | null = null;
    let onKeyDown: ((ev: KeyboardEvent) => void) | null = null;

    try {
      inst = new SubEditor(host.app, editorHost, owner);
      owner.editMode = inst;
      owner.editor = inst.editor;
      ownerComp.addChild(inst as unknown as Component);
      owner.editor = inst.editor;

      const mounted = inst;
      const writeRaw = (val: string, clearHist: boolean) => {
        if (typeof mounted.set === "function") mounted.set(val, clearHist);
        else mounted.editor?.setValue?.(val);
      };
      const readRaw = (): string => {
        if (typeof mounted.get === "function") return mounted.get() ?? "";
        return mounted.editor?.getValue?.() ?? "";
      };

      writeRaw(opts.val ?? "", true);
      if (mounted.sourceMode === true && typeof mounted.toggleSource === "function") {
        mounted.toggleSource();
      }
      mounted.sourceMode = false;
      editorHost.querySelector(".markdown-source-view")?.classList.add("is-live-preview");
      if (opts.val) {
        card.addClass("is-expanded");
      }
      card.addClass("is-live-cm6");
      ready = true;

      // Hook for 3-state checkbox click cycling inside embedded CM6 Live Preview
      (
        editorHost as unknown as {
          __xpkmCycleCheckbox?: (cbEl: HTMLInputElement) => " " | "/" | "x" | null;
        }
      ).__xpkmCycleCheckbox = (cbEl: HTMLInputElement) => {
        const cm = (
          mounted as unknown as {
            cm?: {
              posAtDOM?: (n: Node) => number;
              state?: {
                doc: {
                  lineAt: (p: number) => { from: number; to: number; text: string };
                };
              };
              dispatch?: (tr: unknown) => void;
            };
          }
        ).cm;
        if (cm?.posAtDOM && cm.state?.doc && cm.dispatch) {
          try {
            const pos = cm.posAtDOM(cbEl);
            const docLine = cm.state.doc.lineAt(pos);
            const cycled = cycleTaskLineText(docLine.text);
            if (cycled) {
              cm.dispatch({
                changes: { from: docLine.from, to: docLine.to, insert: cycled.lineText },
              });
              syncUi();
              return cycled.nextMarker;
            }
          } catch {
            // Fall through to task-index fallback
          }
        }
        const boxes = qsa<HTMLInputElement>(editorHost, "input.task-list-item-checkbox").filter(
          (n) => !n.closest("pre, code"),
        );
        const idx = boxes.indexOf(cbEl);
        if (idx >= 0) {
          const res = cycleNthMarkdownTaskCheckbox(readRaw(), idx);
          if (res) {
            writeRaw(res.markdown, false);
            syncUi();
            return res.nextMarker;
          }
        }
        return null;
      };

      const toPos = (text: string, off: number) =>
        mounted.editor?.offsetToPos ? mounted.editor.offsetToPos(off) : offsetToEditorPos(text, off);
      const toOff = (text: string, pos?: { line: number; ch: number }) => {
        if (!pos) return text.length;
        return mounted.editor?.posToOffset
          ? mounted.editor.posToOffset(pos)
          : editorPosToOffset(text, pos);
      };

      const focusCmEditor = () => {
        const cm = (
          mounted as unknown as {
            cm?: { focus?: () => void; contentDOM?: HTMLElement };
          }
        ).cm;
        if (typeof cm?.focus === "function") cm.focus();
        else if (typeof mounted.editor?.focus === "function") mounted.editor.focus();
        else cm?.contentDOM?.focus?.();
      };

      on(editorHost, "focusin", () => {
        card.addClass("is-expanded");
        syncUi();
      });
      on(editorHost, "focusout", () => {
        setTimeout(() => {
          if (destroyed || isModal) return;
          if (!card.contains(document.activeElement) && readRaw().trim().length === 0) {
            card.removeClass("is-expanded");
          }
        }, 15);
      });
      on(editorHost, "compositionstart", () => editorHost.addClass("is-composing"));
      on(editorHost, "compositionend", () => {
        editorHost.removeClass("is-composing");
        syncUi();
      });
      on(editorHost, "input", () => syncUi());
      on(editorHost, "mousedown", (ev: MouseEvent) => {
        const t = ev.target as HTMLElement | null;
        if (!t || t.closest(".cm-content, input, button, a")) return;
        halt(ev);
        focusCmEditor();
      });

      onKeyDown = (ev: KeyboardEvent) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter" && !ev.isComposing) {
          halt(ev, true);
          void doSubmit();
        } else if (
          ev.key === "Tab" &&
          !ev.ctrlKey &&
          !ev.metaKey &&
          !ev.altKey &&
          !ev.isComposing &&
          !document.querySelector(".suggestion-container")
        ) {
          halt(ev, true);
          if (typeof mounted.editor?.exec === "function") {
            mounted.editor.exec(ev.shiftKey ? "indentLess" : "indentMore");
          } else {
            const cur = readRaw();
            const sel = liveBackend.s();
            const res = indentComposerSelection(cur, sel.start, sel.end, ev.shiftKey);
            liveBackend.w(res.value, res.selStart, res.selEnd);
          }
          syncUi();
        }
      };
      on(editorHost, "keydown", onKeyDown, true);

      const liveBackend: ComposerInputBackend = {
        l: true,
        v: readRaw,
        s() {
          const cur = readRaw();
          const s = toOff(cur, mounted.editor?.getCursor?.("from"));
          const e = toOff(cur, mounted.editor?.getCursor?.("to"));
          return { start: s, end: Math.max(s, e) };
        },
        w(val: string, selStart?: number, selEnd?: number) {
          writeRaw(val, false);
          if (val.trim()) card.addClass("is-expanded");
          else if (!isModal) card.removeClass("is-expanded");
          if (selStart !== undefined && mounted.editor?.setSelection) {
            mounted.editor.setSelection(toPos(val, selStart), toPos(val, selEnd ?? selStart));
          }
          syncUi();
        },
        ins(snippet: string) {
          card.addClass("is-expanded");
          if (mounted.editor?.replaceSelection) {
            mounted.editor.replaceSelection(snippet);
            mounted.editor.focus?.();
          } else {
            const cur = readRaw();
            const { start, end } = liveBackend.s();
            const next = `${cur.slice(0, start)}${snippet}${cur.slice(end)}`;
            const pos = start + snippet.length;
            liveBackend.w(next, pos, pos);
            mounted.editor?.focus?.();
          }
          syncUi();
        },
        f: focusCmEditor,
        dis(disabled: boolean) {
          card.toggleClass("is-submitting", disabled);
        },
        lay() {},
        kill() {
          delete (editorHost as unknown as { __xpkmCycleCheckbox?: unknown }).__xpkmCycleCheckbox;
          if (onKeyDown) off(editorHost, "keydown", onKeyDown, true);
          try {
            mounted.destroy?.();
          } catch {
            // Component.unload handles remaining cleanup
          }
        },
      };

      if (opts.s0 !== undefined && mounted.editor?.setSelection) {
        const initTxt = readRaw();
        mounted.editor.setSelection(
          toPos(initTxt, opts.s0),
          toPos(initTxt, opts.s1 ?? opts.s0),
        );
      }
      return liveBackend;
    } catch {
      if (onKeyDown) {
        off(editorHost, "keydown", onKeyDown, true);
      }
      if (inst) {
        try {
          ownerComp.removeChild(inst as unknown as Component);
        } catch {
          // Ignore if not yet registered
        }
        try {
          inst.unload?.();
        } catch {
          // Ignore unload failure during fallback
        }
        try {
          inst.destroy?.();
        } catch {
          // Ignore destroy failure during fallback
        }
      }
      editorHost.empty();
      card.removeClass("is-live-cm6");
      return null;
    }
  };

  const mountFallbackTextareaBackend = (): ComposerInputBackend => {
    const input = el(editorHost, "textarea", "xpkm-thino-input", undefined, {
      rows: isModal ? "6" : "2",
      placeholder: COMPOSER_PLACEHOLDER,
      "aria-label": "记录待办或想法",
    });
    if (opts.val) {
      input.value = opts.val;
      card.addClass("is-expanded");
      if (opts.s0 !== undefined) {
        input.setSelectionRange(opts.s0, opts.s1 ?? opts.s0);
      }
    }

    on(input, "focus", () => {
      card.addClass("is-expanded");
      syncUi();
    });
    on(input, "blur", () => {
      if (!isModal && input.value.trim().length === 0) {
        card.removeClass("is-expanded");
        input.style.height = "";
      }
    });
    on(input, "input", syncUi);
    on(input, "keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Tab") {
        halt(ev);
        const res = indentComposerSelection(
          input.value,
          input.selectionStart,
          input.selectionEnd,
          ev.shiftKey,
        );
        input.value = res.value;
        input.setSelectionRange(res.selStart, res.selEnd);
        syncUi();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter" && !ev.isComposing) {
        halt(ev);
        void doSubmit();
      } else if (ev.key === "Enter" && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.isComposing) {
        const s = input.selectionStart;
        const lineStart = s <= 0 ? 0 : input.value.lastIndexOf("\n", s - 1) + 1;
        const curLine = input.value.slice(lineStart, s);
        const listMatch = curLine.match(/^([ \t]*-(?:\s+\[[ !/xX]\])?)\s+(.+)$/);
        if (listMatch) {
          halt(ev);
          taBackend.ins("\n" + listMatch[1].replace(/\[[!/xX]\]/, "[ ]") + " ");
        }
      }
    });

    const taBackend: ComposerInputBackend = {
      l: false,
      v: () => input.value,
      s: () => ({
        start: input.selectionStart ?? 0,
        end: input.selectionEnd ?? input.selectionStart ?? 0,
      }),
      w(val: string, selStart?: number, selEnd?: number) {
        input.value = val;
        if (val.trim()) card.addClass("is-expanded");
        else if (!isModal) card.removeClass("is-expanded");
        if (selStart !== undefined) input.setSelectionRange(selStart, selEnd ?? selStart);
        syncUi();
      },
      ins(snippet: string) {
        const s = input.selectionStart ?? input.value.length;
        const e = input.selectionEnd ?? s;
        input.value = `${input.value.slice(0, s)}${snippet}${input.value.slice(e)}`;
        const nextPos = s + snippet.length;
        card.addClass("is-expanded");
        input.focus();
        input.setSelectionRange(nextPos, nextPos);
        syncUi();
      },
      f: () => input.focus(),
      dis(disabled: boolean) {
        input.disabled = disabled;
        card.toggleClass("is-submitting", disabled);
      },
      lay() {
        input.style.height = "auto";
        if (input.value.length > 0 || card.hasClass("is-expanded")) {
          input.style.height = `${Math.min(maxH, Math.max(isModal ? 164 : 84, input.scrollHeight))}px`;
        } else {
          input.style.height = "";
        }
      },
      kill() {},
    };
    return taBackend;
  };

  backend = mountLiveCm6Backend() ?? mountFallbackTextareaBackend();

  const targetStamp = () => opts.dt() + " " + formatDateTimeISO(new Date()).slice(-8);
  const editHeader = (action: Parameters<typeof editComposer>[4]) => {
    if (submitting || destroyed) return;
    const { diary, hasBody } = draft();
    const val = backend.v();
    const start = backend.s().start;
    const edit = editComposer(val, start, targetStamp(), diary ? fallback : "todo", action);
    if ("kind" in action && diary) {
      // Keep implicit earlier groups in a mixed draft in their original mode.
      if (!hasBody) fallback = action.kind;
      if (host.st.getState().composerKind !== action.kind) host.st.update({ composerKind: action.kind });
    }
    backend.w(edit.value, edit.cursor);
    backend.f();
  };
  kindBar.setAttribute("role", "group");
  kindBar.setAttribute("aria-label", "记录类型");
  for (const [key, label, icon] of [["todo", "待办", "list-checks"], ["memo", "速记", "lightbulb"]] as const) {
    const btn = el(kindBar, "button", "xpkm-thino-mode is-" + key, undefined, { type: "button" });
    modeButtons.set(key, btn);
    setIcon(span(btn, "xpkm-thino-mode-icon"), icon);
    span(btn, "", label);
    setTip(btn, "插入或切换为" + label + "（#" + key + "）");
    on(btn, "mousedown", halt);
    on(btn, "click", () => editHeader({ kind: key }));
  }

  const toolbar = div(card, "xpkm-thino-toolbar");
  const tools = div(toolbar, "xpkm-thino-tools");

  const mkTool = (icon: string, title: string, cls: string, onClick: (ev: MouseEvent) => void) =>
    mkIconBtn(tools, `xpkm-thino-tool-btn ${cls}`.trim(), icon, title, onClick);

  // 1. `#` Quick Tag Picker
  mkTool("hash", "添加或移除本次记录的标签", "is-tag-btn", (ev) => {
    const { diary, kind, tags } = draft();
    const menu = new Menu();
    const tagSet = new Set<string>(tags);
    if (kind === "memo") tagSet.add("#待整理");
    for (const t of DEFAULT_QUICK_TAGS) tagSet.add(t);
    const liveTags = opts.gkt ? opts.gkt() : (opts.kt ?? []);
    for (const t of liveTags) {
      if (t && !host.ref(t)) tagSet.add(t.startsWith("#") ? t : `#${t}`);
    }
    const cacheTags = (host.app.metadataCache as unknown as { getTags?: () => Record<string, number> }).getTags?.();
    if (cacheTags) {
      for (const k of Object.keys(cacheTags).slice(0, 12)) {
        if (!host.ref(k)) tagSet.add(k);
      }
    }
    const choices = [...tagSet].filter(tag => !/^#(?:todo|memo)$/i.test(tag) && !host.ref(tag));
    for (const tag of choices.slice(0, 14)) {
      menu.addItem((item) => item.setTitle(tag).setIcon("hash").setChecked(tags.includes(tag)).onClick(() => {
        if (diary) editHeader({ tag });
        else backend.ins(tag + " ");
      }));
    }
    menu.showAtMouseEvent(ev);
  });

  mkTool("paperclip", "插入笔记或附件相对链接", "is-link-btn", () => {
    const trackPath = opts.tp();
    if (host.blk(trackPath)) return;
    const writePath = host.tl.isDiaryTarget(trackPath)
      ? host.tl.resolveDiaryWritePath(trackPath, opts.dt())
      : host.tl.resolveWriteTargetPath(trackPath);
    if (!host.blk(writePath)) new VaultLinkPickerModal(host, writePath, (mdLink) => backend.ins(mdLink)).open();
  });

  mkTool("list-todo", "切换待办 / 高优清单前缀 ([ ] / [!])", "is-todo-btn", () => {
    const sel = backend.s();
    const res = toggleComposerChecklistLine(backend.v(), sel.start, sel.end);
    card.addClass("is-expanded");
    backend.w(res.value, res.selStart, res.selEnd);
    backend.f();
    syncUi();
  });

  // 4. `🕒` Insert Standard Second-Level Timestamp (`YYYY-MM-DD HH:mm:ss`)
  mkTool("clock-3", "插入当前秒级标准时间戳 (开启新时间段列表)", "is-timestamp-btn", () => {
    if (host.tl.isDiaryTarget(opts.tp())) return editHeader({ clock: true });
    const sel = backend.s();
    const res = insertComposerTimestampSnippet(backend.v(), sel.start, sel.end, targetStamp());
    card.addClass("is-expanded");
    backend.w(res.value, res.cursor, res.cursor);
    backend.f();
    syncUi();
  });

  // 5. `✨` Dedicated Daily Summary & Schedule Maintenance Menu
  mkTool("sparkles", "每日总结与日程工具（生成总结 / 顺延 / 归档）", "is-schedule-btn", (ev) => {
    const trackPath = opts.tp();
    const targetDate = opts.dt();
    const todayISO = formatDateISO();
    const menu = new Menu();

    menu.addItem((item) =>
      item
        .setTitle(`生成 / 更新 ${targetDate} 每日总结`)
        .setIcon("sparkles")
        .onClick(async () => {
          if (host.blk(trackPath)) return;
          await host.tl.upsertDailySummary(trackPath, targetDate);
          host.st.update({ todoActiveTab: "summary" });
          toast(`✅ 已生成 ${targetDate} 每日总结草稿`);
          host.emit("timeline");
        }),
    );

    menu.addItem((item) =>
      item
        .setTitle("顺延昨日未完成任务")
        .setIcon("corner-down-right")
        .onClick(async () => {
          if (host.blk(trackPath)) return;
          const moved = await host.tl.rolloverUnfinished(trackPath, todayISO);
          toast(moved > 0 ? `✅ 已顺延 ${moved} 组未完成任务至今日` : "✨ 没有需要顺延的昨日未完成任务");
          if (moved > 0) host.emit("timeline");
        }),
    );

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle("按年归档往年记录 (archive/todo-YYYY.md)")
        .setIcon("archive")
        .onClick(() => void runTimelineArchiveAction(host, trackPath)),
    );

    menu.showAtMouseEvent(ev);
  });

  if (!isModal) {
    mkTool("maximize-2", "展开大面板编辑", "is-popout-btn", () => {
      if (opts.pop) {
        const sel = backend.s();
        opts.pop(backend.v(), sel.start, sel.end);
      }
    });
  }

  submitBtn = el(toolbar, "button", "xpkm-thino-submit", "SUBMIT", { type: "button" });
  setTip(submitBtn, "提交到时间轴 (Ctrl+Enter)");
  on(submitBtn, "mousedown", (e: Event) => halt(e));
  on(submitBtn, "click", () => void doSubmit());

  syncUi();

  return {
    el: card,
    get lv() {
      return backend.l;
    },
    v: () => backend.v(),
    s: () => backend.s(),
    w(val: string, selStart?: number, selEnd?: number) {
      backend.w(val, selStart, selEnd);
    },
    f: () => backend.f(),
    k() {
      if (destroyed) return;
      destroyed = true;
      backend.kill();
      ownerComp.unload();
    },
  };
}

export class ThinoComposerModal extends Modal {
  #host: XpkmSuiteHost;
  #track: TimelineTrack;
  #dateISO: string;
  #knownTags: readonly string[];
  #initVal: string;
  #initStart?: number;
  #initEnd?: number;
  #onDone?: () => void;
  #onCancelDraft?: (
    draft: string,
    selStart: number,
    selEnd: number,
    track: TimelineTrack,
  ) => void;
  #submitted = false;
  #scrubDraft = false;
  #closed = false;
  #pSeq = 0;
  #lastLockKey = "";
  #composer: ThinoComposerHandle | null = null;
  #unsub: (() => void) | null = null;

  constructor(opts: {
    host: XpkmSuiteHost;
    tr?: TimelineTrack;
    dt?: string;
    kt?: readonly string[];
    val?: string;
    s0?: number;
    s1?: number;
    ok?: () => void;
    cd?: (
      draft: string,
      selStart: number,
      selEnd: number,
      track: TimelineTrack,
    ) => void;
  }) {
    super(opts.host.app);
    this.#host = opts.host;
    this.#track = opts.tr ?? resolveEffectiveTrack(opts.host);
    this.#dateISO = opts.dt ?? formatDateISO();
    this.#knownTags = opts.kt ?? [];
    this.#initVal = opts.val ?? "";
    this.#initStart = opts.s0;
    this.#initEnd = opts.s1;
    this.#onDone = opts.ok;
    this.#onCancelDraft = opts.cd;
  }

  onOpen(): void {
    const { modalEl, contentEl } = this;
    this.#closed = false;
    this.#scrubDraft = false;
    modalEl.addClass("xpkm-thino-modal-shell");
    contentEl.empty();
    contentEl.addClass("xpkm-suite", "xpkm-thino-modal");
    mountOuterCornerModalClose(this);

    const curTrackPath = () => getTrackFilePath(this.#host, this.#track);
    const computeLockKey = () =>
      getConfiguredTracks(this.#host)
        .map((t) => `${t.id}:${this.#host.blk(t.path)}`)
        .join("|");
    this.#lastLockKey = computeLockKey();

    this.#unsub = this.#host.cfg.onChange(() => {
      const seq = ++this.#pSeq;
      void (async () => {
        await this.#host.cfg.whenIdle();
        if (this.#closed || seq !== this.#pSeq) return;
        const nextLockKey = computeLockKey();
        if (this.#host.blk(curTrackPath())) {
          const draftVal = this.#composer ? this.#composer.v() : this.#initVal;
          if (draftVal.trim().length > 0) {
            this.#scrubDraft = true;
            toast("🔒 当前轨道受隐私策略保护");
            this.close();
            return;
          }
          const fallback = resolveEffectiveTrack(this.#host);
          if (!this.#host.blk(getTrackFilePath(this.#host, fallback))) {
            this.#track = fallback;
            this.#lastLockKey = nextLockKey;
            this.#render();
          } else {
            this.#scrubDraft = true;
            toast("🔒 当前轨道受隐私策略保护");
            this.close();
          }
        } else if (nextLockKey !== this.#lastLockKey) {
          this.#lastLockKey = nextLockKey;
          this.#render();
        }
      })();
    });

    this.#render();
  }

  #render(): void {
    const { contentEl } = this;
    const savedVal = this.#composer ? this.#composer.v() : this.#initVal;
    const savedSel = this.#composer ? this.#composer.s() : null;
    const savedStart = savedSel ? savedSel.start : this.#initStart;
    const savedEnd = savedSel ? savedSel.end : this.#initEnd;

    this.#composer?.k();
    this.#composer = null;
    contentEl.empty();

    const head = div(contentEl, "xpkm-thino-modal-head");
    const headLeft = div(head, "xpkm-thino-modal-meta");

    renderTrackSegmented(headLeft, this.#host, this.#track, {
      compact: true,
      onSelect: (tr) => {
        if (tr.id === this.#track) return;
        if (this.#host.blk(getTrackFilePath(this.#host, this.#track))) {
          this.#scrubDraft = true;
          toast("🔒 当前轨道受隐私策略保护");
          this.close();
          return;
        }
        this.#track = tr.id;
        this.#host.st.update({ activeTrack: tr.id });
        this.#host.emit("timeline");
        this.#render();
      },
    });

    const dateBadge = span(headLeft, "xpkm-thino-date-pill");
    setIcon(span(dateBadge, "xpkm-thino-pill-icon"), "calendar");
    span(dateBadge, "", this.#dateISO);

    const boundPath = getTrackFilePath(this.#host, this.#track);
    const writePath = this.#host.tl.isDiaryTarget(boundPath)
      ? this.#host.tl.resolveDiaryWritePath(boundPath, this.#dateISO)
      : this.#host.tl.resolveWriteTargetPath(boundPath);
    const pathBadge = span(headLeft, "xpkm-thino-modal-path");
    setIcon(span(pathBadge, "xpkm-thino-pill-icon"), writePath !== normalizeVaultPath(boundPath) ? "folder" : "file-text");
    span(pathBadge, "", writePath);
    setTip(pathBadge, writePath !== normalizeVaultPath(boundPath) ? `绑定目录 ${boundPath} · 写入 ${writePath}` : `写入 ${writePath}`);

    this.#composer = renderThinoComposer(contentEl, {
      host: this.#host,
      mod: true,
      kt: this.#knownTags,
      val: savedVal,
      s0: savedStart,
      s1: savedEnd,
      tp: () => getTrackFilePath(this.#host, this.#track),
      dt: () => this.#dateISO,
      ok: () => {
        this.#submitted = true;
        this.#onDone?.();
        this.close();
      },
    });

    const hint = div(contentEl, "xpkm-thino-modal-hint");
    span(hint, "", "实时预览编辑 · Tab / Shift+Tab 缩进多级子任务 · Ctrl+Enter 提交 (SUBMIT)");

    setTimeout(() => {
      if (!this.#composer) return;
      const curVal = this.#composer.v();
      const posS = savedStart ?? curVal.length;
      const posE = savedEnd ?? posS;
      this.#composer.w(curVal, posS, posE);
      this.#composer.f();
    }, 20);
  }

  onClose(): void {
    this.#closed = true;
    this.#unsub?.();
    this.#unsub = null;
    if (
      !this.#submitted &&
      !this.#scrubDraft &&
      this.#composer &&
      this.#onCancelDraft &&
      !this.#host.blk(getTrackFilePath(this.#host, this.#track))
    ) {
      const sel = this.#composer.s();
      this.#onCancelDraft(this.#composer.v(), sel.start, sel.end, this.#track);
    }
    this.#composer?.k();
    this.#composer = null;
  }
}
