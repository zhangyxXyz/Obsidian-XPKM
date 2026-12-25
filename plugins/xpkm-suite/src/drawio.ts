import { Notice, TFile, type Plugin } from "obsidian";
import type { XpkmSuiteHost } from "./context.ts";
import { drawingAt, drawingDirectory, drawingEmbed, drawingPath, fixedPaper, starterSvg } from "./drawio-core.ts";
import { DrawingEditor } from "./drawio-editor.ts";
import { getEditor, manageDrawio } from "./drawio-client.ts";
import { desktopRuntime } from "./utils/ui.ts";

export function registerDrawio(host: Plugin & XpkmSuiteHost) {
  const { app } = host;
  const allowed = (p: string) => host.cfg.isReady() && !host.fc() && !host.blk(p);
  const denied = () => new Notice("请检查当前笔记、插图位置和隐私设置");
  // Obsidian uses resource URLs in reading view, live preview and Canvas. Resolve
  // against the vault's own URLs only. Never fetch or inject markup from an image.
  const selector = 'img[src$=".drawio.svg" i],img[src*=".drawio.svg?" i]';
  let active = true;
  let modal: DrawingEditor | undefined;
  let opening = false;
  const findImage = (url: string) => app.vault.getFiles().find(f =>
    f.name.endsWith(".drawio.svg") && allowed(f.path) && app.vault.getResourcePath(f) === url);
  const edit = async (file: TFile, source?: string) => {
    if (!desktopRuntime(app)) { new Notice("请在桌面版编辑 Draw.io 图，手机可直接查看"); return; }
    if (modal && !modal.containerEl.isConnected) modal.onClose();
    if (opening || modal) return;
    const path = file.path;
    const valid = () => active && (!source || allowed(source)) && file.path === path &&
      allowed(path) && path.endsWith(".drawio.svg") && app.vault.getAbstractFileByPath(path) === file;
    if (!valid()) { denied(); return; }
    opening = true;
    const notice = new Notice("正在检查本机 Draw.io 资源…", 3500);
    try {
      const site = await getEditor(host);
      if (!site || !active) return;
      if (!valid()) { denied(); return; }
      if (file.stat.size > 32 * 1024 * 1024) throw Error("图超过 32 MiB，暂不支持内嵌编辑");
      const original = await app.vault.read(file);
      if (!valid()) { denied(); return; }
      modal = new DrawingEditor(host, file, site, original, () => { modal = undefined; });
      modal.open();
    } catch (err) {
      modal = undefined;
      new Notice(err instanceof Error ? err.message : "无法打开本地图形编辑器");
    } finally { notice.hide(); opening = false; }
  };
  const markPaper = async (img: HTMLImageElement) => {
    const url = img.src;
    img.removeAttribute("data-xpkm-fixed-paper");
    if (!img.matches(selector) || /^https?:\/\/(?!localhost[:/])/i.test(url)) return;
    try {
      await host.cfg.whenIdle();
      if (!active || host.fc() || img.src !== url) return;
      const file = findImage(url);
      if (!file || file.stat.size > 5 * 1024 * 1024) return;
      const svg = await app.vault.cachedRead(file);
      if (active && img.src === url && allowed(file.path)) {
        img.toggleAttribute("data-xpkm-fixed-paper", fixedPaper(svg));
      }
    } catch { /* A detached view or unavailable attachment keeps native rendering. */ }
  };
  const bind = (doc: Document) => {
    const sync = () => {
      const choice = host.s.drawioTheme;
      if (choice === "light" || choice === "dark") doc.body.dataset.xpkmDrawio = choice;
      else delete doc.body.dataset.xpkmDrawio;
    };
    void host.rdy().then(() => { if (active) sync(); });
    const unsub = host.sub(sync);
    host.register(() => { unsub(); delete doc.body.dataset.xpkmDrawio; });
    host.registerDomEvent(doc, "dblclick", event => {
      const img = event.target;
      if (host.s.drawioDoubleClick === false || !desktopRuntime(app) ||
          !(img instanceof doc.defaultView!.HTMLImageElement) || !img.matches(selector) ||
          img.closest("a, .modal") || !img.closest(".markdown-preview-view, .markdown-source-view, .canvas-node")) return;
      const file = findImage(img.src);
      if (!file) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void edit(file, app.workspace.getActiveFile()?.path);
    }, true);
    host.registerDomEvent(doc, "load", event => {
      const img = event.target;
      if (img instanceof doc.defaultView!.HTMLImageElement && (img.matches(selector) || img.hasAttribute("data-xpkm-fixed-paper"))) {
        void markPaper(img);
      }
    }, true);
  };
  bind(document);
  host.registerEvent(app.workspace.on("window-open", (_, win) => bind(win.document)));
  app.workspace.onLayoutReady(() => {
    if (active) document.querySelectorAll<HTMLImageElement>(selector).forEach(img => void markPaper(img));
  });
  host.register(() => {
    active = false;
    modal?.unload();
    document.querySelectorAll("img[data-xpkm-fixed-paper]").forEach(img => img.removeAttribute("data-xpkm-fixed-paper"));
  });
  const choose = async (create: boolean) => {
    const paths = app.vault.getFiles().map(f => f.path)
      .filter(p => p.endsWith(".drawio.svg") && allowed(p)).sort();
    if (!paths.length) return create ? "" : null;
    if (create) paths.unshift("");
    return host.tplUi().suggester(paths.map(p => p || "＋ 新建流程图"), paths, "选择 Draw.io 插图");
  };

  host.addCommand({
    id: "drawio-insert", name: "插入或新建 Draw.io 图",
    async editorCallback(editor, view) {
      const source = view.file?.path;
      const usable = () => !!source && view.file?.path === source && app.workspace.getActiveFile()?.path === source && allowed(source);
      if (!source || !usable()) { denied(); return; }
      try {
        let path = await choose(true);
        if (path === null) return;
        const created = !path;
        if (!path) {
          const input = await host.tplUi().prompt("图名（中文、英文、数字、空格或连字符）");
          if (!input) return;
          const folder = drawingDirectory(host.s.drawioFolder);
          if (!folder) { new Notice("请在 Draw.io 设置中填写有效的库内目录"); return; }
          path = drawingPath(input, folder);
          if (!path) { new Notice("图名无效，请输入简短名称，不含路径"); return; }
          if (!usable() || !allowed(folder) || !allowed(path)) { denied(); return; }
          if (app.vault.getAbstractFileByPath(path)) { new Notice("已有同名图，请直接选择原图"); return; }
          if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
          if (!usable() || !allowed(path)) { denied(); return; }
          await app.vault.create(path, starterSvg());
        }
        if (!usable() || !allowed(path) || !(app.vault.getAbstractFileByPath(path) instanceof TFile)) {
          denied(); return;
        }
        editor.replaceSelection(drawingEmbed(source, path, host.s.drawioWidth));
        if (desktopRuntime(app) && created && host.s.drawioEditNew !== false) {
          const file = app.vault.getAbstractFileByPath(path);
          if (file instanceof TFile) await edit(file, source);
        }
      } catch { new Notice("插图失败，请检查图名和目录权限"); }
    },
  });

  host.addCommand({ id: "drawio-client", name: "管理 Draw.io 离线编辑器", callback: () => { void manageDrawio(host); } });
  host.addCommand({
    id: "drawio-edit", name: "编辑 Draw.io 图",
    async editorCallback(editor, view) {
      const source = view.file?.path;
      if (!source || !allowed(source)) { denied(); return; }
      try {
        const pos = editor.getCursor();
        const link = drawingAt(editor.getLine(pos.line), pos.ch);
        const path = link ? app.metadataCache.getFirstLinkpathDest(link, source)?.path : await choose(false);
        if (!path) { if (link) new Notice("无法解析当前插图"); return; }
        if (view.file?.path !== source || !allowed(source) || !allowed(path)) { denied(); return; }
        const file = app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile) || !file.name.endsWith(".drawio.svg")) return;
        await edit(file, source);
      } catch { new Notice("无法打开本地图形编辑器"); }
    },
  });
}
