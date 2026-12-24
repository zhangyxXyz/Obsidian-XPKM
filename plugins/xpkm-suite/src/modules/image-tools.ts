import { Editor, EditorPosition, MarkdownFileInfo, MarkdownView, Modal, TFile, TFolder, setIcon } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { DEFAULT_BANNER_FOLDERS, type XpkmModule } from "../types.ts";
import { formatTimestampCompact, normalizeVaultPath } from "../utils/markdown.ts";
import {
  buildPastedImageTarget,
  paginateItems,
  parseBannerFrontmatter,
  parseImageAltModifiers,
  sanitizeAttachmentSubfolder,
  sanitizeCustomImageStem,
  type ParsedBannerFrontmatter,
} from "../utils/module-logic.ts";
import { div, el, halt, mkBtn, mountOuterCornerModalClose, off, on, qsa, renderPagerBar, setTip, span, toast } from "../utils/ui.ts";
import { isRichMediaEmbedUrl } from "./link-embeds.ts";

const MIME_EXT_MAP: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
};

const BANNER_IMG_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "avif", "svg"]);

interface PasteImageDraftItem {
  file: File;
  ext: string;
  recommendedStem: string;
  customStem: string;
  altModifier: string;
  subfolder: string;
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function discoverAttachmentSubfolders(host: XpkmSuiteHost): string[] {
  const root = host.app.vault.getAbstractFileByPath("@attachments");
  if (!(root instanceof TFolder)) return [];
  const out: string[] = [];
  const walk = (folder: TFolder, depth: number) => {
    if (depth > 2) return;
    for (const child of folder.children) {
      if (child instanceof TFolder) {
        const norm = normalizeVaultPath(child.path);
        if (host.blk(norm)) continue;
        const sub = norm.replace(/^@attachments\/+/i, "");
        if (sub) out.push(sub);
        walk(child, depth + 1);
      }
    }
  };
  walk(root, 1);
  return out.sort((a, b) => a.localeCompare(b));
}

class XpkmImageLightboxModal extends Modal {
  #s: string;
  #a: string;

  constructor(host: XpkmSuiteHost, src: string, alt: string) {
    super(host.app);
    this.#s = src;
    this.#a = alt;
  }

  onOpen(): void {
    const { modalEl, contentEl } = this;
    modalEl.addClass("xpkm-lightbox-shell");
    contentEl.empty();
    contentEl.addClass("xpkm-suite", "xpkm-lightbox");

    let scale = 1;
    let tx = 0;
    let ty = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const stage = div(contentEl, "xpkm-lightbox-stage");
    const img = el(stage, "img", "xpkm-lightbox-img", undefined, {
      src: this.#s,
      alt: this.#a,
      draggable: "false",
    });

    const controls = div(contentEl, "xpkm-lightbox-controls xpkm-glass");
    const applyTransform = () => {
      img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
      zoomLabel.setText(`${Math.round(scale * 100)}%`);
    };
    const zoomBy = (delta: number) => {
      scale = Math.min(6, Math.max(0.25, Number((scale + delta).toFixed(2))));
      applyTransform();
    };
    mkBtn(controls, "xpkm-lb-btn", "－", () => zoomBy(-0.25), "缩小");
    const zoomLabel = span(controls, "xpkm-lb-zoom", "100%");
    mkBtn(controls, "xpkm-lb-btn", "＋", () => zoomBy(0.25), "放大");
    mkBtn(
      controls,
      "xpkm-lb-btn",
      "重置",
      () => {
        scale = 1;
        tx = 0;
        ty = 0;
        applyTransform();
      },
      "重置视图",
    );
    mkBtn(controls, "xpkm-lb-btn", "✕", () => this.close(), "关闭灯箱");

    on(
      stage,
      "wheel",
      (ev: WheelEvent) => {
        halt(ev);
        zoomBy(ev.deltaY < 0 ? 0.2 : -0.2);
      },
      { passive: false },
    );
    on(stage, "pointerdown", (ev: PointerEvent) => {
      if (ev.target === stage) return this.close();
      dragging = true;
      lastX = ev.clientX;
      lastY = ev.clientY;
      stage.setPointerCapture(ev.pointerId);
    });
    on(stage, "pointermove", (ev: PointerEvent) => {
      if (!dragging) return;
      tx += ev.clientX - lastX;
      ty += ev.clientY - lastY;
      lastX = ev.clientX;
      lastY = ev.clientY;
      applyTransform();
    });
    const stopDrag = (ev: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      try {
        stage.releasePointerCapture(ev.pointerId);
      } catch {
        // Ignore
      }
    };
    on(stage, "pointerup", stopDrag);
    on(stage, "pointercancel", stopDrag);
  }
}

class XpkmPasteImageModal extends Modal {
  #h: XpkmSuiteHost;
  #items: PasteImageDraftItem[];
  #originFile: TFile;
  #ts: string;
  #sub: string;
  #urls: string[] = [];
  #done = false;
  #onConfirm: (items: PasteImageDraftItem[]) => void;

  constructor(
    host: XpkmSuiteHost,
    rawImages: { file: File; ext: string }[],
    originFile: TFile,
    ts: string,
    onConfirm: (items: PasteImageDraftItem[]) => void,
  ) {
    super(host.app);
    this.#h = host;
    this.#originFile = originFile;
    this.#ts = ts;
    this.#sub = sanitizeAttachmentSubfolder(host.s.imagePasteSubfolder, originFile.path);
    this.#onConfirm = onConfirm;
    this.#items = rawImages.map((img, idx) => {
      const target = buildPastedImageTarget({
        notePath: originFile.path,
        noteBasename: originFile.basename,
        ext: img.ext,
        targetMode: host.s.imagePasteTarget,
        subfolder: this.#sub,
        timestampCompact: ts,
        batchIndex: rawImages.length > 1 ? idx : 0,
      });
      return {
        file: img.file,
        ext: img.ext,
        recommendedStem: target.recommendedStem,
        customStem: target.recommendedStem,
        altModifier: "",
        subfolder: this.#sub,
      };
    });
  }

  onOpen(): void {
    const { modalEl, contentEl } = this;
    modalEl.addClass("xpkm-paste-modal-shell");
    contentEl.empty();
    contentEl.addClass("xpkm-suite", "xpkm-paste-modal");
    mountOuterCornerModalClose(this);

    const host = this.#h;
    const normNote = normalizeVaultPath(this.#originFile.path);
    const firstSlash = normNote.indexOf("/");
    const currentBrain = firstSlash > 0 ? normNote.slice(0, firstSlash) : "";

    const head = div(contentEl, "xpkm-paste-head");
    const titleWrap = div(head, "xpkm-paste-title-wrap");
    span(titleWrap, "xpkm-paste-title", `确认粘贴图片并归档${this.#items.length > 1 ? ` (${this.#items.length} 张)` : ""}`);
    const folderPill = span(head, "xpkm-paste-folder-pill", "");

    // Subfolder selector bar (`@attachments/<subfolder>`)
    const subBar = div(contentEl, "xpkm-paste-subbar");
    const subTop = div(subBar, "xpkm-paste-subbar-row");
    span(subTop, "xpkm-paste-layout-lbl", "归档子目录：");
    const subInp = el(subTop, "input", "xpkm-paste-sub-input", undefined, {
      type: "text",
      value: this.#sub,
      placeholder: "留空存根目录，或输入子目录如 screenshots / work/aurora",
      spellcheck: "false",
    });

    const subChips = div(subBar, "xpkm-paste-subchips");
    const candidateSubs: [string, string][] = [["", "根目录"]];
    if (currentBrain) candidateSubs.push([currentBrain, `当前域 (${currentBrain})`]);
    for (const preset of ["screenshots", "diagrams", "banners", ...discoverAttachmentSubfolders(host)]) {
      if (!candidateSubs.some(([v]) => v.toLowerCase() === preset.toLowerCase())) {
        candidateSubs.push([preset, preset]);
      }
    }

    const previewSyncFns: (() => void)[] = [];
    const subChipBtns: { val: string; btn: HTMLButtonElement }[] = [];
    const refreshFolderHeaderAndPreviews = () => {
      const cleanSub = sanitizeAttachmentSubfolder(subInp.value, this.#originFile.path);
      this.#sub = cleanSub;
      for (const it of this.#items) it.subfolder = cleanSub;
      const sample = buildPastedImageTarget({
        notePath: this.#originFile.path,
        noteBasename: this.#originFile.basename,
        ext: this.#items[0]?.ext ?? "png",
        targetMode: host.s.imagePasteTarget,
        subfolder: cleanSub,
        timestampCompact: this.#ts,
      });
      folderPill.setText(`📁 ${sample.folder}/`);
      for (const c of subChipBtns) {
        c.btn.classList.toggle("is-active", c.val.toLowerCase() === cleanSub.toLowerCase());
      }
      for (const fn of previewSyncFns) fn();
    };

    for (const [subVal, subLabel] of candidateSubs.slice(0, 8)) {
      const b = mkBtn(subChips, "xpkm-paste-chip", subLabel, () => {
        subInp.value = subVal;
        refreshFolderHeaderAndPreviews();
      });
      subChipBtns.push({ val: subVal, btn: b });
    }
    on(subInp, "input", refreshFolderHeaderAndPreviews);

    const listWrap = div(contentEl, "xpkm-paste-list");
    let firstInput: HTMLInputElement | null = null;

    const submitNow = () => {
      if (this.#done) return;
      this.#done = true;
      const snapshot = this.#items.map((it) => ({ ...it, subfolder: this.#sub }));
      this.close();
      this.#onConfirm(snapshot);
    };

    on(subInp, "keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Enter" && !ev.isComposing) {
        halt(ev, true);
        submitNow();
      }
    });

    const LAYOUT_PRESETS: readonly [string, string][] = [
      ["", "默认"],
      ["|100%", "100%"],
      ["|75%", "75%"],
      ["|50%", "50%"],
      ["|left|50%", "居左 50%"],
      ["|center|75%", "居中 75%"],
      ["|right|50%", "居右 50%"],
    ];

    this.#items.forEach((item, idx) => {
      const card = div(listWrap, "xpkm-paste-item");
      const thumbBox = div(card, "xpkm-paste-thumb");
      const objUrl = URL.createObjectURL(item.file);
      this.#urls.push(objUrl);

      const imgEl = el(thumbBox, "img", "xpkm-paste-thumb-img", undefined, {
        src: objUrl,
        alt: item.recommendedStem,
      });
      const metaBadge = span(
        thumbBox,
        "xpkm-paste-meta-pill",
        `${item.ext.toUpperCase()} · ${formatByteSize(item.file.size)}`,
      );
      on(imgEl, "load", () => {
        if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
          metaBadge.setText(
            `${item.ext.toUpperCase()} · ${imgEl.naturalWidth}×${imgEl.naturalHeight} · ${formatByteSize(item.file.size)}`,
          );
        }
      });

      const form = div(card, "xpkm-paste-form");
      const lblRow = div(form, "xpkm-paste-label-row");
      span(
        lblRow,
        "xpkm-paste-label",
        this.#items.length > 1 ? `图片 ${idx + 1} 规划文件名` : "归档文件名（可直接修改或一键应用推荐名）",
      );

      const inputRow = div(form, "xpkm-paste-input-row");
      const inpWrap = div(inputRow, "xpkm-paste-input-wrap");
      const inp = el(inpWrap, "input", "xpkm-paste-input", undefined, {
        type: "text",
        value: item.customStem,
        placeholder: item.recommendedStem,
        spellcheck: "false",
      });
      span(inpWrap, "xpkm-paste-ext", `.${item.ext}`);
      if (idx === 0) firstInput = inp;

      const resetBtn = mkBtn(
        inputRow,
        "xpkm-paste-rec-btn",
        "↺ 推荐命名",
        () => {
          item.customStem = item.recommendedStem;
          inp.value = item.recommendedStem;
          syncPreview();
          inp.focus();
          inp.select();
        },
        `一键应用推荐规划名：${item.recommendedStem}.${item.ext}`,
      );

      const layoutRow = div(form, "xpkm-paste-layout-row");
      span(layoutRow, "xpkm-paste-layout-lbl", "排版尺寸：");
      const presetBtns: HTMLButtonElement[] = [];
      for (const [modVal, modLabel] of LAYOUT_PRESETS) {
        const b = mkBtn(layoutRow, "xpkm-paste-chip", modLabel, () => {
          item.altModifier = modVal;
          presetBtns.forEach((btn, bi) => btn.classList.toggle("is-active", LAYOUT_PRESETS[bi][0] === modVal));
          syncPreview();
        });
        if (modVal === item.altModifier) b.addClass("is-active");
        presetBtns.push(b);
      }

      const previewBox = div(form, "xpkm-paste-preview");
      const pathLine = div(previewBox, "xpkm-paste-preview-line");
      const mdLine = div(previewBox, "xpkm-paste-preview-line is-code");

      const resolvePreviewTarget = () => {
        let collision = 0;
        let t = buildPastedImageTarget({
          notePath: this.#originFile.path,
          noteBasename: this.#originFile.basename,
          ext: item.ext,
          targetMode: host.s.imagePasteTarget,
          subfolder: this.#sub,
          timestampCompact: this.#ts,
          batchIndex: this.#items.length > 1 ? idx : 0,
          customStem: item.customStem,
          altText: item.altModifier,
          collisionIndex: collision,
        });
        while (host.app.vault.getAbstractFileByPath(t.vaultSavePath)) {
          collision++;
          t = buildPastedImageTarget({
            notePath: this.#originFile.path,
            noteBasename: this.#originFile.basename,
            ext: item.ext,
            targetMode: host.s.imagePasteTarget,
            subfolder: this.#sub,
            timestampCompact: this.#ts,
            batchIndex: this.#items.length > 1 ? idx : 0,
            customStem: item.customStem,
            altText: item.altModifier,
            collisionIndex: collision,
          });
        }
        return { target: t, collision };
      };

      const syncPreview = () => {
        const cleaned = sanitizeCustomImageStem(inp.value, item.ext);
        const isRec = !cleaned || cleaned === item.recommendedStem;
        resetBtn.classList.toggle("is-match", isRec);
        const { target, collision } = resolvePreviewTarget();
        pathLine.setText(
          `归档路径：${target.vaultSavePath}${collision > 0 ? "（同名自动避让）" : ""}`,
        );
        mdLine.setText(`插入链接：${target.markdownEmbed}`);
      };
      previewSyncFns.push(syncPreview);

      on(inp, "input", () => {
        item.customStem = inp.value;
        syncPreview();
      });
      on(inp, "keydown", (ev: KeyboardEvent) => {
        if (ev.key === "Enter" && !ev.isComposing) {
          halt(ev, true);
          submitNow();
        }
      });
    });

    refreshFolderHeaderAndPreviews();

    const foot = div(contentEl, "xpkm-paste-foot");
    span(foot, "xpkm-paste-hint", "Enter 确认归档并插入 · Esc 取消粘贴");
    const act = div(foot, "xpkm-paste-actions");
    mkBtn(act, "xpkm-paste-btn", "取消", () => this.close());
    mkBtn(act, "xpkm-paste-btn is-primary mod-cta", "确认粘贴并归档 ↵", () => submitNow());

    setTimeout(() => {
      if (firstInput?.isConnected) {
        firstInput.focus();
        firstInput.select();
      }
    }, 20);
  }

  onClose(): void {
    for (const u of this.#urls.splice(0)) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // Ignore
      }
    }
    this.contentEl.empty();
  }
}

async function ensureFolderChain(host: XpkmSuiteHost, folderPath: string): Promise<void> {
  let current = "";
  for (const seg of normalizeVaultPath(folderPath).split("/").filter(Boolean)) {
    current = current ? `${current}/${seg}` : seg;
    if (!host.app.vault.getAbstractFileByPath(current)) {
      try {
        await host.app.vault.createFolder(current);
      } catch {
        // Folder may already exist
      }
    }
  }
}

async function saveAndInsertPastedImages(
  host: XpkmSuiteHost,
  images: { file: File; ext: string; customStem?: string; altModifier?: string; subfolder?: string }[],
  editor: Editor,
  originFile: TFile,
  policyVer: number,
  fromPos: EditorPosition,
  toPos: EditorPosition,
  docSnapshot: string,
  selSnapshot: string,
  ts = formatTimestampCompact(new Date()),
): Promise<void> {
  const isAuthorized = (savePath?: string): boolean =>
    host.on("image-tools") &&
    host.cfg.isReady() &&
    host.cfg.getPolicyVersion() === policyVer &&
    !host.blk(originFile.path) &&
    (!savePath || !host.blk(savePath));

  const isEditRangeIntact = (): boolean => {
    const activeView = host.app.workspace.getActiveViewOfType(MarkdownView);
    return (
      activeView?.file === originFile &&
      activeView.editor === editor &&
      editor.getValue() === docSnapshot &&
      editor.getRange(fromPos, toPos) === selSnapshot
    );
  };

  if (!isAuthorized()) {
    toast("🔒 当前受保护笔记已禁用共享附件粘贴重命名");
    return;
  }
  const embeds: string[] = [];
  let lastFolder = "@attachments";

  for (let idx = 0; idx < images.length; idx++) {
    const item = images[idx];
    let collision = 0;
    const mkTarget = () =>
      buildPastedImageTarget({
        notePath: originFile.path,
        noteBasename: originFile.basename,
        ext: item.ext,
        targetMode: host.s.imagePasteTarget,
        subfolder: item.subfolder ?? host.s.imagePasteSubfolder,
        timestampCompact: ts,
        batchIndex: images.length > 1 ? idx : 0,
        customStem: item.customStem,
        altText: item.altModifier,
        collisionIndex: collision,
      });
    let target = mkTarget();
    lastFolder = target.folder;
    if (!isAuthorized(target.vaultSavePath)) {
      toast("🔒 目标附件目录受隐私策略保护");
      return;
    }

    const buf = await item.file.arrayBuffer();
    if (!isAuthorized(target.vaultSavePath)) {
      toast("🔒 隐私策略已变更，已中止粘贴附件写入");
      return;
    }

    while (host.app.vault.getAbstractFileByPath(target.vaultSavePath)) {
      collision++;
      target = mkTarget();
    }
    if (!isAuthorized(target.vaultSavePath)) return;

    const slashIdx = target.vaultSavePath.lastIndexOf("/");
    if (slashIdx > 0) await ensureFolderChain(host, target.vaultSavePath.slice(0, slashIdx));

    if (!isAuthorized(target.vaultSavePath) || !isEditRangeIntact()) {
      toast("⚠️ 粘贴期间编辑器内容或策略发生变动，已安全取消覆盖写入");
      return;
    }
    await host.app.vault.createBinary(target.vaultSavePath, buf);
    embeds.push(target.markdownEmbed);
  }

  if (embeds.length > 0 && isAuthorized() && isEditRangeIntact()) {
    editor.replaceRange(embeds.join("\n"), fromPos, toPos);
    toast(`🖼️ 已归档至 ${lastFolder}/ 并插入相对链接`);
  }
}

/* ==========================================================================
   Native Page Banner Engine (obsidian-banners Migration: Multi-Folder Gallery
   Picker, YAML Property Click-to-Preview, Shift+Drag Focal Point & Popover)
   ========================================================================== */

interface BannerCandidateAsset {
  file: TFile;
  relPath: string;
  folderGroup: string;
  resourceUrl: string;
  displayName: string;
}

function getConfiguredBannerFolders(host: XpkmSuiteHost): string[] {
  const raw = Array.isArray(host.s.bannerFolders) && host.s.bannerFolders.length > 0
    ? host.s.bannerFolders
    : DEFAULT_BANNER_FOLDERS;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const clean = normalizeVaultPath(String(entry ?? "")).replace(/^\/+|\/+$/g, "").trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out.length > 0 ? out : [...DEFAULT_BANNER_FOLDERS];
}

function collectBannerAssets(host: XpkmSuiteHost): { folders: string[]; assets: BannerCandidateAsset[] } {
  const folders = getConfiguredBannerFolders(host);
  const assets: BannerCandidateAsset[] = [];
  const seenPaths = new Set<string>();

  for (const f of host.app.vault.getFiles()) {
    if (!BANNER_IMG_EXTS.has(f.extension.toLowerCase())) continue;
    const norm = normalizeVaultPath(f.path);
    if (host.blk(norm)) continue;
    const matchedFolder = folders.find(
      (dir) => norm.toLowerCase().startsWith(`${dir.toLowerCase()}/`),
    );
    if (!matchedFolder || seenPaths.has(norm.toLowerCase())) continue;
    seenPaths.add(norm.toLowerCase());
    assets.push({
      file: f,
      relPath: norm,
      folderGroup: matchedFolder,
      resourceUrl: host.app.vault.getResourcePath(f),
      displayName: f.basename.replace(/[-_]+/g, " "),
    });
  }

  assets.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return { folders, assets };
}

function resolveBannerImageSrc(
  host: XpkmSuiteHost,
  parsed: ParsedBannerFrontmatter,
  sourcePath: string,
): string | null {
  if (parsed.isExternalUrl) {
    return /^https:\/\//i.test(parsed.cleanTarget) ? parsed.cleanTarget : null;
  }

  const target = parsed.cleanTarget;
  const candidates: TFile[] = [];

  // 1. Direct vault-relative path
  const direct = host.app.vault.getAbstractFileByPath(normalizeVaultPath(target));
  if (direct instanceof TFile) candidates.push(direct);

  // 2. Relative link / wikilink resolution from sourcePath
  if (candidates.length === 0) {
    const dest = host.app.metadataCache.getFirstLinkpathDest(target, sourcePath);
    if (dest instanceof TFile) candidates.push(dest);
  }

  // 3. Bare filename lookup across configured bannerFolders (and legacy attachment/banner -> @attachments/banners)
  if (candidates.length === 0) {
    const baseName = target.split("/").pop() ?? target;
    for (const dir of getConfiguredBannerFolders(host)) {
      const f = host.app.vault.getAbstractFileByPath(`${dir}/${baseName}`);
      if (f instanceof TFile) {
        candidates.push(f);
        break;
      }
    }
  }

  const chosen = candidates[0];
  if (!chosen) return null;
  const normChosen = normalizeVaultPath(chosen.path);
  if (host.blk(normChosen) || !BANNER_IMG_EXTS.has(chosen.extension.toLowerCase())) {
    return null;
  }
  return host.app.vault.getResourcePath(chosen);
}

async function writeNoteBannerFrontmatter(
  host: XpkmSuiteHost,
  file: TFile,
  patch: {
    banner?: string | null;
    banner_x?: number | null;
    banner_y?: number | null;
    banner_icon?: string | null;
  },
): Promise<void> {
  if (host.blk(file.path)) return;
  await host.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (patch.banner === null) {
      delete fm.banner;
      delete fm.banner_x;
      delete fm.banner_y;
      delete fm.banner_icon;
      delete fm["banner-x"];
      delete fm["banner-y"];
      delete fm["banner-icon"];
      return;
    }
    if (patch.banner !== undefined) fm.banner = patch.banner;
    if (patch.banner_x !== undefined) {
      if (patch.banner_x === null) delete fm.banner_x;
      else fm.banner_x = patch.banner_x;
    }
    if (patch.banner_y !== undefined) {
      if (patch.banner_y === null) delete fm.banner_y;
      else fm.banner_y = patch.banner_y;
    }
    if (patch.banner_icon !== undefined) {
      const cleanIc = (patch.banner_icon ?? "").trim();
      if (!cleanIc) delete fm.banner_icon;
      else fm.banner_icon = cleanIc;
    }
  });
}

export class XpkmBannerPickerModal extends Modal {
  #h: XpkmSuiteHost;
  #file: TFile;

  constructor(host: XpkmSuiteHost, file: TFile) {
    super(host.app);
    this.#h = host;
    this.#file = file;
  }

  onOpen(): void {
    const { modalEl, contentEl } = this;
    modalEl.addClass("xpkm-banner-modal-shell");
    contentEl.empty();
    contentEl.addClass("xpkm-suite", "xpkm-banner-modal");
    mountOuterCornerModalClose(this);

    const host = this.#h;
    const cache = host.mc(this.#file);
    const curParsed = parseBannerFrontmatter(cache?.frontmatter);
    const { folders, assets } = collectBannerAssets(host);

    const head = div(contentEl, "xpkm-banner-modal-head");
    span(head, "xpkm-paste-title", `选择或自定义笔记顶部横幅 · ${this.#file.basename}`);

    // Direct YAML path/URL input + optional icon input
    const directRow = div(contentEl, "xpkm-banner-direct-row");
    const pathInp = el(directRow, "input", "xpkm-banner-path-input", undefined, {
      type: "text",
      value: curParsed?.cleanTarget ?? "",
      placeholder: "可直接输入库内路径（如 @attachments/banners/xxx.jpg）或 https:// 图片链接…",
      spellcheck: "false",
    });
    const iconInp = el(directRow, "input", "xpkm-banner-icon-input", undefined, {
      type: "text",
      value: curParsed?.icon ?? "",
      placeholder: "图标 (如 📖)",
      maxlength: "8",
    });
    mkBtn(directRow, "mod-cta xpkm-banner-apply-btn", "应用", async () => {
      const val = pathInp.value.trim();
      if (!val) {
        await writeNoteBannerFrontmatter(host, this.#file, { banner: null });
        toast("🗑 已移除当前笔记横幅");
      } else {
        await writeNoteBannerFrontmatter(host, this.#file, {
          banner: val,
          banner_icon: iconInp.value.trim(),
        });
        toast("✅ 已更新笔记顶部横幅");
      }
      this.close();
    });
    if (curParsed) {
      mkBtn(directRow, "xpkm-banner-remove-btn", "移除", async () => {
        await writeNoteBannerFrontmatter(host, this.#file, { banner: null });
        toast("🗑 已移除当前笔记横幅");
        this.close();
      });
    }

    // Search + Multi-folder filter tabs
    const filterRow = div(contentEl, "xpkm-banner-filter-row");
    const searchInp = el(filterRow, "input", "xpkm-banner-search-input", undefined, {
      type: "search",
      placeholder: `在 ${assets.length} 张本地横幅素材中搜索英文关键词…`,
    });

    let activeFolder = "ALL";
    const tabsWrap = div(filterRow, "xpkm-banner-folder-tabs");
    const tabBtns: { id: string; btn: HTMLButtonElement }[] = [];
    let page = 1;
    const BANNER_PAGE_SIZE = 12;
    if (curParsed?.cleanTarget) {
      const curIdx = assets.findIndex((a) => a.relPath === curParsed.cleanTarget);
      if (curIdx >= 0) page = Math.floor(curIdx / BANNER_PAGE_SIZE) + 1;
    }

    const addTab = (id: string, label: string) => {
      const b = mkBtn(tabsWrap, `xpkm-paste-chip ${id === activeFolder ? "is-active" : ""}`.trim(), label, () => {
        activeFolder = id;
        page = 1;
        for (const t of tabBtns) t.btn.classList.toggle("is-active", t.id === id);
        renderGrid();
      });
      tabBtns.push({ id, btn: b });
    };
    addTab("ALL", `全部目录 (${assets.length})`);
    for (const dir of folders) {
      const cnt = assets.filter((a) => a.folderGroup === dir).length;
      addTab(dir, `${dir} (${cnt})`);
    }

    const grid = div(contentEl, "xpkm-banner-grid");
    const pagerHost = div(contentEl, "xpkm-banner-pager-host");
    const renderGrid = () => {
      grid.empty();
      pagerHost.empty();
      const q = searchInp.value.trim().toLowerCase();
      const filtered = assets.filter(
        (a) =>
          (activeFolder === "ALL" || a.folderGroup === activeFolder) &&
          (!q || a.relPath.toLowerCase().includes(q) || a.displayName.toLowerCase().includes(q)),
      );

      if (filtered.length === 0) {
        div(
          grid,
          "xpkm-banner-empty",
          `未在 ${folders.join(", ")} 中找到匹配的横幅图片（可在插件设置中添加多个 Banner 资源目录）。`,
        );
        return;
      }

      const paged = paginateItems(filtered, page, BANNER_PAGE_SIZE);
      page = paged.page;

      for (const asset of paged.items) {
        const isCurrent = curParsed?.cleanTarget === asset.relPath;
        const card = div(grid, `xpkm-banner-card ${isCurrent ? "is-selected" : ""}`.trim());
        const thumbWrap = div(card, "xpkm-banner-card-thumb");
        el(thumbWrap, "img", "xpkm-banner-card-img", undefined, {
          src: asset.resourceUrl,
          alt: asset.displayName,
          loading: "lazy",
        });
        const meta = div(card, "xpkm-banner-card-meta");
        span(meta, "xpkm-banner-card-title", asset.displayName);
        span(meta, "xpkm-banner-card-path", asset.folderGroup);

        on(card, "click", async () => {
          await writeNoteBannerFrontmatter(host, this.#file, {
            banner: asset.relPath,
            banner_icon: iconInp.value.trim(),
          });
          toast(`🖼️ 已应用横幅：${asset.file.name}`);
          this.close();
        });
      }

      renderPagerBar(pagerHost, {
        page: paged.page,
        totalPages: paged.totalPages,
        totalItems: paged.totalItems,
        unitLabel: "张",
        onPageChange: (nextPage) => {
          page = nextPage;
          grid.scrollTop = 0;
          renderGrid();
        },
      });
    };

    on(searchInp, "input", () => {
      page = 1;
      renderGrid();
    });
    renderGrid();
  }
}

function buildBannerDomElement(
  host: XpkmSuiteHost,
  file: TFile,
  parsed: ParsedBannerFrontmatter,
  imgSrc: string,
  opts: { isPopover: boolean },
): HTMLElement {
  const heightPx = opts.isPopover
    ? Math.max(70, Math.min(260, host.s.bannerPopoverHeight || 130))
    : Math.max(100, Math.min(480, host.s.bannerHeight || 210));
  const effectiveStyle = parsed.style ?? host.s.bannerStyle;
  const styleCls = effectiveStyle === "solid" ? "is-solid" : "is-gradient";

  const wrap = createDiv({
    cls: `xpkm-suite xpkm-note-banner-wrap ${styleCls} ${opts.isPopover ? "is-popover" : ""}`.trim(),
  });
  wrap.style.setProperty("--xpkm-banner-h", `${heightPx}px`);
  wrap.dataset.xpkmBannerSig = `${imgSrc}|${parsed.focalXPercent}|${parsed.focalYPercent}|${parsed.icon}|${styleCls}|${heightPx}`;

  const stage = div(wrap, "xpkm-note-banner-stage");
  const img = el(stage, "img", "xpkm-note-banner-img", undefined, {
    src: imgSrc,
    alt: "",
    draggable: "false",
  });
  let curX = parsed.focalXPercent;
  let curY = parsed.focalYPercent;
  const applyPos = () => {
    img.style.objectPosition = `${curX.toFixed(1)}% ${curY.toFixed(1)}%`;
  };
  applyPos();

  if (parsed.icon) {
    wrap.addClass("has-banner-icon");
    span(wrap, "xpkm-banner-icon-badge", parsed.icon);
  }

  if (!opts.isPopover) {
    const tools = div(wrap, "xpkm-note-banner-tools");
    if (host.s.bannerAllowShiftDrag) {
      span(tools, "xpkm-banner-drag-hint", "Shift + 拖拽调焦");
    }
    const pickBtn = mkBtn(tools, "xpkm-banner-tool-btn", "更换", (ev) => {
      halt(ev, true);
      new XpkmBannerPickerModal(host, file).open();
    });
    setTip(pickBtn, "选择或更换笔记顶部横幅");

    const rmBtn = mkBtn(tools, "xpkm-banner-tool-btn is-danger", "✕", async (ev) => {
      halt(ev, true);
      await writeNoteBannerFrontmatter(host, file, { banner: null });
      toast("🗑 已移除笔记横幅");
    });
    setTip(rmBtn, "移除横幅");

    if (host.s.bannerAllowShiftDrag) {
      let dragging = false;
      let startClientX = 0;
      let startClientY = 0;
      let startX = curX;
      let startY = curY;

      on(stage, "pointerdown", (ev: PointerEvent) => {
        if (!ev.shiftKey || ev.button !== 0) return;
        halt(ev, true);
        dragging = true;
        startClientX = ev.clientX;
        startClientY = ev.clientY;
        startX = curX;
        startY = curY;
        wrap.addClass("is-dragging");
        stage.setPointerCapture(ev.pointerId);
      });
      on(stage, "pointermove", (ev: PointerEvent) => {
        if (!dragging) return;
        const rect = stage.getBoundingClientRect();
        const dx = ((ev.clientX - startClientX) / Math.max(80, rect.width)) * 100;
        const dy = ((ev.clientY - startClientY) / Math.max(60, rect.height)) * 100;
        curX = Math.max(0, Math.min(100, startX - dx));
        curY = Math.max(0, Math.min(100, startY - dy));
        applyPos();
      });
      const finishDrag = async (ev: PointerEvent) => {
        if (!dragging) return;
        dragging = false;
        wrap.removeClass("is-dragging");
        try {
          stage.releasePointerCapture(ev.pointerId);
        } catch {
          // Ignore
        }
        await writeNoteBannerFrontmatter(host, file, {
          banner_x: Math.round(curX) / 100,
          banner_y: Math.round(curY) / 100,
        });
        toast(`✓ 已保存横幅焦点位置 (${Math.round(curX)}%, ${Math.round(curY)}%)`);
      };
      on(stage, "pointerup", (ev: PointerEvent) => void finishDrag(ev));
      on(stage, "pointercancel", () => {
        dragging = false;
        wrap.removeClass("is-dragging");
      });
    }
  }

  return wrap;
}

function syncContainerBanner(
  host: XpkmSuiteHost,
  sizer: HTMLElement | null,
  file: TFile | null,
  parsed: ParsedBannerFrontmatter | null,
  imgSrc: string | null,
  isPopover: boolean,
): void {
  if (!sizer) return;
  const existing = sizer.querySelector<HTMLElement>(":scope > .xpkm-note-banner-wrap");
  if (!file || !parsed || !imgSrc) {
    existing?.remove();
    return;
  }

  const heightPx = isPopover
    ? Math.max(70, Math.min(260, host.s.bannerPopoverHeight || 130))
    : Math.max(100, Math.min(480, host.s.bannerHeight || 210));
  const effectiveStyle = parsed.style ?? host.s.bannerStyle;
  const styleCls = effectiveStyle === "solid" ? "is-solid" : "is-gradient";
  const sig = `${imgSrc}|${parsed.focalXPercent}|${parsed.focalYPercent}|${parsed.icon}|${styleCls}|${heightPx}`;
  if (existing && existing.dataset.xpkmBannerSig === sig) return;

  existing?.remove();
  const nextEl = buildBannerDomElement(host, file, parsed, imgSrc, { isPopover });
  sizer.insertBefore(nextEl, sizer.firstChild);
}

function enhanceBannerMetadataProperty(host: XpkmSuiteHost, container: ParentNode, file: TFile): void {
  for (const propEl of qsa<HTMLElement>(container, '.metadata-property[data-property-key="banner"]')) {
    const valEl = propEl.querySelector<HTMLElement>(".metadata-property-value");
    if (!valEl || valEl.querySelector(".xpkm-banner-prop-pick-btn")) continue;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "xpkm-suite xpkm-banner-prop-pick-btn clickable-icon";
    setIcon(btn, "image");
    const lbl = document.createElement("span");
    lbl.textContent = "选择预览";
    btn.appendChild(lbl);
    setTip(btn, "打开横幅图片列表缩略图预览选择器");
    on(btn, "mousedown", (ev: Event) => ev.stopPropagation());
    on(btn, "click", (ev: MouseEvent) => {
      halt(ev, true);
      new XpkmBannerPickerModal(host, file).open();
    });
    valEl.appendChild(btn);
  }
}

function syncMarkdownViewBanner(host: XpkmSuiteHost, view: MarkdownView): void {
  const container = view.containerEl;
  const file = view.file;
  const enabled =
    Boolean(file) &&
    host.on("image-tools") &&
    host.s.bannerEnabled &&
    !host.fc() &&
    !host.blk(file!.path);

  const previewSizer = container.querySelector<HTMLElement>(".markdown-preview-sizer");
  const cmSizer = container.querySelector<HTMLElement>(".markdown-source-view .cm-sizer");

  if (!enabled || !file) {
    syncContainerBanner(host, previewSizer, null, null, null, false);
    syncContainerBanner(host, cmSizer, null, null, null, false);
    return;
  }

  enhanceBannerMetadataProperty(host, container, file);

  const cache = host.mc(file);
  const parsed = parseBannerFrontmatter(cache?.frontmatter);
  const imgSrc = parsed ? resolveBannerImageSrc(host, parsed, file.path) : null;

  syncContainerBanner(host, previewSizer, file, parsed, imgSrc, false);
  const isLive = Boolean(container.querySelector(".markdown-source-view.is-live-preview"));
  syncContainerBanner(host, cmSizer, isLive ? file : null, isLive ? parsed : null, isLive ? imgSrc : null, false);
}

function syncHoverPopoversBanner(host: XpkmSuiteHost): void {
  if (typeof document === "undefined") return;
  const enabled = host.on("image-tools") && host.s.bannerEnabled && host.s.bannerShowInPopover && !host.fc();
  for (const pop of qsa<HTMLElement>(document.body, ".popover.hover-popover")) {
    const sizer = pop.querySelector<HTMLElement>(".markdown-preview-sizer");
    if (!sizer) continue;
    if (!enabled) {
      syncContainerBanner(host, sizer, null, null, null, true);
      continue;
    }
    const embed = pop.querySelector<HTMLElement>(".markdown-embed[src]");
    const rawSrc = embed?.getAttribute("src")?.split("#")[0]?.split("|")[0]?.trim() ?? "";
    const activePath = host.app.workspace.getActiveFile()?.path ?? "";
    const dest = rawSrc ? host.app.metadataCache.getFirstLinkpathDest(rawSrc, activePath) : null;
    if (!(dest instanceof TFile) || host.blk(dest.path)) continue;
    const parsed = parseBannerFrontmatter(host.mc(dest)?.frontmatter);
    const imgSrc = parsed ? resolveBannerImageSrc(host, parsed, dest.path) : null;
    syncContainerBanner(host, sizer, dest, parsed, imgSrc, true);
  }
}

/* ==========================================================================
   Image Alt Pipe Modifiers (|left|100%|px|diagram|circle|banner)
   ========================================================================== */

function applyParsedModifiersToNodes(
  boxEl: HTMLElement,
  imgEl: HTMLImageElement | null,
  rawAlt: string,
  isInternalEmbed: boolean,
): void {
  const sig = `${isInternalEmbed ? "1" : "0"}:${rawAlt}`;
  if (boxEl.dataset.xpkmImgModSig === sig) return;
  boxEl.dataset.xpkmImgModSig = sig;

  const mod = parseImageAltModifiers(rawAlt, isInternalEmbed);
  if (!mod.hadModifier) return;

  if (mod.widthCss) {
    boxEl.style.setProperty("width", mod.widthCss, "important");
    boxEl.style.setProperty("max-width", "100%", "important");
    if (imgEl && imgEl !== boxEl) {
      imgEl.style.setProperty("width", "100%", "important");
      imgEl.style.setProperty("max-width", "100%", "important");
    }
  }
  if (mod.heightCss) {
    const target = imgEl ?? boxEl;
    target.style.setProperty("height", mod.heightCss, "important");
    target.style.setProperty("object-fit", "cover");
  }
  if (mod.inline) {
    boxEl.style.setProperty("display", "inline-block", "important");
    boxEl.style.setProperty("vertical-align", "middle");
    boxEl.style.setProperty("float", "none", "important");
  } else if (mod.align === "left") {
    boxEl.style.setProperty("display", "block", "important");
    boxEl.style.setProperty("float", "none", "important");
    boxEl.style.setProperty("margin-left", "0", "important");
    boxEl.style.setProperty("margin-right", "auto", "important");
  } else if (mod.align === "right") {
    boxEl.style.setProperty("display", "block", "important");
    boxEl.style.setProperty("float", "none", "important");
    boxEl.style.setProperty("margin-left", "auto", "important");
    boxEl.style.setProperty("margin-right", "0", "important");
  } else if (mod.align === "center") {
    boxEl.style.setProperty("display", "block", "important");
    boxEl.style.setProperty("float", "none", "important");
    boxEl.style.setProperty("margin-left", "auto", "important");
    boxEl.style.setProperty("margin-right", "auto", "important");
  } else if (mod.align === "float-left") {
    boxEl.style.setProperty("display", "block", "important");
    boxEl.style.setProperty("float", "left", "important");
    boxEl.style.setProperty("margin", "0.25rem 1rem 0.65rem 0", "important");
  } else if (mod.align === "float-right") {
    boxEl.style.setProperty("display", "block", "important");
    boxEl.style.setProperty("float", "right", "important");
    boxEl.style.setProperty("margin", "0.25rem 0 0.65rem 1rem", "important");
  }

  const surfaceTarget = imgEl ?? boxEl;
  if (mod.diagram) {
    surfaceTarget.style.setProperty("background-color", "#E6F7FF", "important");
    surfaceTarget.style.setProperty("padding", "6px");
  }
  if (mod.circle) {
    surfaceTarget.style.setProperty("border-radius", "50%", "important");
    surfaceTarget.style.setProperty("aspect-ratio", "1 / 1");
    surfaceTarget.style.setProperty("object-fit", "cover");
  }
  if (mod.banner) {
    surfaceTarget.style.setProperty("max-height", "240px");
    surfaceTarget.style.setProperty("object-fit", "cover");
  }
}

function enhanceImagesInScope(scope: ParentNode): void {
  for (const embedEl of qsa<HTMLElement>(scope, ".internal-embed.image-embed, .internal-embed.canvas-embed")) {
    if (embedEl.closest("pre, code, .xpkm-embed-container")) continue;
    const innerImg = embedEl.querySelector<HTMLImageElement>("img");
    const rawAlt = embedEl.getAttribute("alt") || innerImg?.getAttribute("alt") || "";
    if (!rawAlt) continue;
    if (innerImg) innerImg.dataset.xpkmInsideEmbed = "1";
    applyParsedModifiersToNodes(embedEl, innerImg, rawAlt, true);
  }

  for (const imgEl of qsa<HTMLImageElement>(
    scope,
    "img:not(.emoji, .xpkm-lightbox-img, .xpkm-paste-thumb-img, .xpkm-link-card-img, .xpkm-video-poster, .xpkm-note-banner-img, .xpkm-banner-card-img)",
  )) {
    if (
      imgEl.dataset.xpkmInsideEmbed === "1" ||
      imgEl.closest(".internal-embed.image-embed, pre, code, .xpkm-embed-container, .xpkm-embed-track, .xpkm-suite")
    ) {
      continue;
    }
    const src = imgEl.getAttribute("src") || "";
    if (src.startsWith("http") && isRichMediaEmbedUrl(src)) {
      const nativeShell =
        imgEl.closest<HTMLElement>(
          ".cm-embed-block, .external-embed, .image-embed, .image-wrapper, .image-container",
        ) ?? imgEl;
      nativeShell.addClass("xpkm-suppressed-media-img");
      continue;
    }
    const rawAlt = imgEl.getAttribute("alt") || "";
    if (!rawAlt) continue;
    applyParsedModifiersToNodes(imgEl, imgEl, rawAlt, false);
  }
}

export class ImageToolsModule implements XpkmModule {
  readonly id = "image-tools" as const;
  readonly name = "图片归档子目录、顶部横幅 Banner 与阅读灯箱";
  readonly description = "粘贴图片弹窗重命名与指定 @attachments 子目录、笔记顶部 Banner 预览选择及图片缩放灯箱。";

  #h: XpkmSuiteHost;
  #cl: (() => void)[] = [];
  #ppReg = false;
  #on = false;

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  openBannerPickerForActiveNote(): void {
    const file = this.#h.app.workspace.getActiveFile();
    if (!file || this.#h.blk(file.path)) {
      toast("⚠️ 请先打开一篇可编辑的 Markdown 笔记");
      return;
    }
    new XpkmBannerPickerModal(this.#h, file).open();
  }

  async removeBannerFromActiveNote(): Promise<void> {
    const file = this.#h.app.workspace.getActiveFile();
    if (!file || this.#h.blk(file.path)) return;
    await writeNoteBannerFrontmatter(this.#h, file, { banner: null });
    toast("🗑 已移除当前笔记顶部横幅");
  }

  syncAllBanners(): void {
    const ws = this.#h.app.workspace;
    for (const leaf of ws.getLeavesOfType?.("markdown") ?? []) {
      if (leaf.view instanceof MarkdownView) {
        syncMarkdownViewBanner(this.#h, leaf.view);
      }
    }
    syncHoverPopoversBanner(this.#h);
  }

  load(): void {
    const host = this.#h;
    const ws = host.app.workspace;
    this.#on = true;

    let bannerRafId = 0;
    const scheduleBannerSync = () => {
      if (!this.#on || !host.on("image-tools") || bannerRafId) return;
      bannerRafId = requestAnimationFrame(() => {
        bannerRafId = 0;
        if (this.#on && host.on("image-tools")) {
          this.syncAllBanners();
        }
      });
    };

    if (!this.#ppReg) {
      this.#ppReg = true;
      host.pl.registerMarkdownPostProcessor((elNode, ctx) => {
        if (!this.#on || !host.on("image-tools") || host.fc() || host.blk(ctx.sourcePath)) return;
        enhanceImagesInScope(elNode);
        scheduleBannerSync();
      });
    }

    let imgRafId = 0;
    let fullImageScan = false;
    const dirtyImageScopes = new Set<ParentNode>();

    const flushImageScan = () => {
      imgRafId = 0;
      if (!this.#on || !host.on("image-tools") || typeof document === "undefined") {
        dirtyImageScopes.clear();
        fullImageScan = false;
        return;
      }
      if (fullImageScan) {
        fullImageScan = false;
        dirtyImageScopes.clear();
        const root = ws.containerEl ?? document.body;
        if (root) {
          for (const viewScope of qsa<HTMLElement>(
            root,
            ".markdown-reading-view, .markdown-source-view, .hover-popover",
          )) {
            enhanceImagesInScope(viewScope);
          }
        }
        return;
      }
      const batch = [...dirtyImageScopes];
      dirtyImageScopes.clear();
      for (const scope of batch) {
        if (!(scope instanceof HTMLElement) || scope.isConnected) {
          enhanceImagesInScope(scope);
        }
      }
    };

    const scheduleImageScan = (scope?: ParentNode | null) => {
      if (!this.#on || !host.on("image-tools")) return;
      if (scope) dirtyImageScopes.add(scope);
      else fullImageScan = true;
      if (!imgRafId) {
        imgRafId = requestAnimationFrame(flushImageScan);
      }
    };

    const scheduleFullSync = () => {
      scheduleImageScan();
      scheduleBannerSync();
    };

    const obs =
      typeof MutationObserver !== "undefined" && typeof document !== "undefined"
        ? new MutationObserver((muts) => {
            for (const m of muts) {
              if (m.type === "attributes") {
                const t = m.target;
                if (
                  t instanceof HTMLElement &&
                  (t.tagName === "IMG" || t.classList.contains("internal-embed")) &&
                  !t.closest(".xpkm-suite, .xpkm-note-banner-wrap")
                ) {
                  scheduleImageScan(t.parentElement ?? t);
                }
                continue;
              }
              if (
                m.target instanceof HTMLElement &&
                (m.target.classList.contains("markdown-preview-sizer") ||
                  m.target.classList.contains("cm-sizer")) &&
                !m.target.querySelector(":scope > .xpkm-note-banner-wrap")
              ) {
                scheduleBannerSync();
              }
              for (let r = 0; r < m.removedNodes.length; r++) {
                const rn = m.removedNodes[r];
                if (rn instanceof HTMLElement && rn.classList.contains("xpkm-note-banner-wrap")) {
                  scheduleBannerSync();
                  break;
                }
              }
              for (let i = 0; i < m.addedNodes.length; i++) {
                const n = m.addedNodes[i];
                if (!(n instanceof HTMLElement)) continue;
                if (
                  n.classList.contains("xpkm-suite") ||
                  n.classList.contains("xpkm-note-banner-wrap") ||
                  n.closest(".xpkm-suite, .xpkm-note-banner-wrap")
                ) {
                  continue;
                }
                if (
                  n.tagName === "IMG" ||
                  n.classList.contains("internal-embed") ||
                  n.querySelector?.("img, .internal-embed")
                ) {
                  scheduleImageScan(n.tagName === "IMG" ? n.parentElement ?? n : n);
                }
                if (
                  n.classList.contains("hover-popover") ||
                  n.classList.contains("metadata-property") ||
                  n.classList.contains("markdown-preview-sizer") ||
                  n.querySelector?.(".hover-popover, .metadata-property, .markdown-preview-sizer")
                ) {
                  scheduleBannerSync();
                }
              }
            }
          })
        : null;

    const attachObserver = () => {
      const target = ws.containerEl ?? (typeof document !== "undefined" ? document.body : null);
      if (obs && target) {
        obs.observe(target, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["alt", "src"],
        });
        scheduleFullSync();
      }
    };
    ws.onLayoutReady(attachObserver);

    let bannerFollowTimer1: ReturnType<typeof setTimeout> | null = null;
    let bannerFollowTimer2: ReturnType<typeof setTimeout> | null = null;
    const scheduleBannerWithFollowUps = () => {
      scheduleBannerSync();
      if (bannerFollowTimer1) clearTimeout(bannerFollowTimer1);
      if (bannerFollowTimer2) clearTimeout(bannerFollowTimer2);
      bannerFollowTimer1 = setTimeout(() => {
        bannerFollowTimer1 = null;
        scheduleBannerSync();
      }, 65);
      bannerFollowTimer2 = setTimeout(() => {
        bannerFollowTimer2 = null;
        scheduleBannerSync();
      }, 200);
    };

    const refLeaf = ws.on("active-leaf-change", (leaf) => {
      if (leaf?.view instanceof MarkdownView) {
        scheduleImageScan(leaf.view.containerEl);
        scheduleBannerWithFollowUps();
      }
    });
    const refOpen = ws.on("file-open", () => {
      scheduleFullSync();
      scheduleBannerWithFollowUps();
    });
    const refLayout = ws.on("layout-change", () => scheduleBannerSync());
    const refMeta = host.app.metadataCache.on("changed", () => scheduleBannerSync());
    const unsubBus = host.sub((topic) => {
      if (topic === "all" || topic === "config") scheduleFullSync();
    });
    const refMenu = ws.on("file-menu", (menu, file) => {
      if (!host.on("image-tools") || !host.s.bannerEnabled) return;
      if (file instanceof TFile && file.extension === "md" && !host.blk(file.path)) {
        menu.addItem((item) =>
          item
            .setTitle("设置 / 更换笔记顶部横幅 (Banner)")
            .setIcon("image")
            .onClick(() => new XpkmBannerPickerModal(host, file).open()),
        );
      }
    });

    const handleIncomingImages = (
      evt: ClipboardEvent | DragEvent,
      files: FileList | null | undefined,
      editor: Editor,
      info: MarkdownFileInfo,
    ) => {
      if (
        !host.on("image-tools") ||
        host.s.imagePasteArchiveEnabled === false ||
        evt.defaultPrevented ||
        !info.file ||
        !files?.length
      ) {
        return;
      }

      const imageFiles: { file: File; ext: string }[] = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const ext =
          MIME_EXT_MAP[f.type.toLowerCase()] ??
          (f.name.match(/\.(png|jpe?g|webp|gif|bmp|svg)$/i)?.[1]?.toLowerCase().replace("jpeg", "jpg") || "");
        if (ext) imageFiles.push({ file: f, ext });
      }
      if (!imageFiles.length) return;

      evt.preventDefault();
      const originFile = info.file;
      if (!host.cfg.isReady() || host.blk(originFile.path)) {
        toast("🔒 当前受保护笔记已禁用共享附件粘贴重命名");
        return;
      }

      const policyVer = host.cfg.getPolicyVersion();
      const fromPos = { ...editor.getCursor("from") };
      const toPos = { ...editor.getCursor("to") };
      const docSnapshot = editor.getValue();
      const selSnapshot = editor.getRange(fromPos, toPos);
      const ts = formatTimestampCompact(new Date());

      if (!host.s.confirmBeforeImagePaste) {
        void saveAndInsertPastedImages(
          host,
          imageFiles.map((x) => ({ ...x, subfolder: host.s.imagePasteSubfolder })),
          editor,
          originFile,
          policyVer,
          fromPos,
          toPos,
          docSnapshot,
          selSnapshot,
          ts,
        );
        return;
      }

      new XpkmPasteImageModal(host, imageFiles, originFile, ts, (confirmed) => {
        void saveAndInsertPastedImages(
          host,
          confirmed.map((c) => ({
            file: c.file,
            ext: c.ext,
            customStem: c.customStem,
            altModifier: c.altModifier,
            subfolder: c.subfolder,
          })),
          editor,
          originFile,
          policyVer,
          fromPos,
          toPos,
          docSnapshot,
          selSnapshot,
          ts,
        );
      }).open();
    };

    const refPaste = ws.on("editor-paste", (evt: ClipboardEvent, editor: Editor, info: MarkdownFileInfo) => {
      handleIncomingImages(evt, evt.clipboardData?.files, editor, info);
    });
    const refDrop = ws.on("editor-drop", (evt: DragEvent, editor: Editor, info: MarkdownFileInfo) => {
      if (evt.dataTransfer?.types?.includes("obsidian/file")) return;
      handleIncomingImages(evt, evt.dataTransfer?.files, editor, info);
    });

    const onDocClick = (ev: MouseEvent) => {
      if (!host.on("image-tools") || !host.s.imageLightboxEnabled) return;
      const af = host.app.workspace.getActiveFile();
      if (af && host.blk(af.path)) return;
      const target = ev.target as HTMLElement | null;
      if (!target || target.tagName !== "IMG") return;
      const imgEl = target as HTMLImageElement;
      if (
        !imgEl.closest(".markdown-preview-view") ||
        imgEl.closest("a, .xpkm-embed-container, .xpkm-note-banner-wrap")
      ) {
        return;
      }

      const src = imgEl.currentSrc || imgEl.src;
      if (!src) return;
      halt(ev, true);
      const cleanAlt = parseImageAltModifiers(imgEl.alt || "").cleanAlt;
      new XpkmImageLightboxModal(host, src, cleanAlt).open();
    };

    on(document, "click", onDocClick);
    this.#cl.push(() => {
      if (bannerRafId) cancelAnimationFrame(bannerRafId);
      if (imgRafId) cancelAnimationFrame(imgRafId);
      if (bannerFollowTimer1) clearTimeout(bannerFollowTimer1);
      if (bannerFollowTimer2) clearTimeout(bannerFollowTimer2);
      dirtyImageScopes.clear();
      obs?.disconnect();
      ws.offref(refLeaf);
      ws.offref(refOpen);
      ws.offref(refLayout);
      ws.offref(refMenu);
      host.app.metadataCache.offref(refMeta);
      unsubBus();
      ws.offref(refPaste);
      ws.offref(refDrop);
      off(document, "click", onDocClick);
      if (typeof document !== "undefined") {
        for (const b of qsa(document.body, ".xpkm-note-banner-wrap, .xpkm-banner-prop-pick-btn")) {
          b.remove();
        }
      }
    });
    this.syncAllBanners();
  }

  unload(): void {
    this.#on = false;
    for (const fn of this.#cl.splice(0)) fn();
  }
}
