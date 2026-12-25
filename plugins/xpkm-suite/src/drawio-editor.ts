import { Modal, Notice, TFile, setIcon } from "obsidian";
import type { XpkmSuiteHost } from "./context.ts";
import { readDrawing, decodeExport, replaceDrawing } from "./drawio-format.ts";
import { editorAddress, editorMessage, SaveSession } from "./drawio-session.ts";
import { shareDrawio } from "./drawio-shared.ts";

type Lease = Awaited<ReturnType<typeof shareDrawio>>;

export class DrawingEditor extends Modal {
  #host: XpkmSuiteHost;
  #file: TFile;
  #path: string;
  #site: string;
  #original: string;
  #snapshot: string;
  #session = new SaveSession();
  #frame?: HTMLIFrameElement;
  #status!: HTMLElement;
  #save!: HTMLButtonElement;
  #discard!: HTMLButtonElement;
  #timer?: number;
  #lease?: Lease;
  #oldSrc: string;
  #ready = false;
  #writing = false;
  #closed = false;
  #dark = false;
  #unlisten?: () => void;
  #onEnd: () => void;

  constructor(host: XpkmSuiteHost, file: TFile, site: string, original: string, onEnd: () => void) {
    super(host.app);
    this.#host = host;
    this.#file = file;
    this.#path = file.path;
    this.#site = site;
    this.#original = original;
    this.#snapshot = readDrawing(original);
    this.#oldSrc = this.app.vault.getResourcePath(file);
    this.#onEnd = onEnd;
    this.scope.register(["Mod"], "s", () => { this.#save.click(); return false; });
  }

  #check() {
    if (this.#closed || !this.#host.cfg.isReady() || this.#host.fc() || this.#host.blk(this.#path) ||
        this.#file.path !== this.#path || this.app.vault.getAbstractFileByPath(this.#path) !== this.#file) {
      throw Error("文件已移走或权限已变化，未写入");
    }
  }

  onOpen() {
    this.modalEl.addClass("xpkm-drawing-modal");
    const top = this.contentEl.createDiv("xpkm-drawing-head");
    setIcon(top.createSpan(), "workflow");
    top.createEl("strong", { text: this.#file.name, attr: { title: this.#path } });
    this.#status = top.createSpan({ attr: { role: "status" } });
    this.#discard = top.createEl("button", { text: "放弃修改并关闭", cls: "mod-warning" });
    this.#discard.hidden = true;
    this.#discard.onclick = () => { if (!this.#session.pending && !this.#writing) super.close(); };
    this.#save = top.createEl("button", { text: "保存", cls: "mod-cta", attr: { title: "保存至原图 (Ctrl / ⌘ + S)" } });
    this.#save.onclick = () => {
      if (this.#ready && !this.#session.pending) this.#send({ action: "invokeAction", actionName: "save" });
    };
    this.#dark = this.#isDark();
    void this.#start();
  }

  #isDark() {
    const choice = this.#host.s.drawioTheme;
    return choice === "dark" || (choice !== "light" && this.containerEl.doc.body.hasClass("theme-dark"));
  }

  async #start() {
    this.#ready = false;
    this.#save.disabled = true;
    this.#status.textContent = "正在启动本地编辑器…";
    try {
      this.#check();
      const lease = await shareDrawio(this.#site, () => {
        if (this.#closed || this.#lease !== lease) return;
        this.#status.textContent = "本机服务断开，正在重新连接…";
        // Restore the last model snapshot if the renderer hosting the server exits.
        if (!this.#writing) this.#session.finish(false);
        this.#disposeFrame();
        void this.#start();
      });
      if (this.#closed) { lease.close(); return; }
      this.#lease = lease;
      const url = editorAddress(lease.baseUrl, this.#dark);
      const win = this.containerEl.win;
      const frame = this.#frame = this.contentEl.createEl("iframe", {
        cls: "xpkm-drawing-frame",
        attr: { sandbox: "allow-scripts allow-same-origin", title: "Draw.io 本机图形编辑器", referrerpolicy: "no-referrer" },
      });
      const origin = new URL(url).origin;
      const syncTheme = () => {
        const dark = this.#isDark();
        if (!this.#ready || dark === this.#dark) return;
        this.#dark = dark;
        this.#send({ action: "invokeAction", actionName: dark ? "darkMode" : "lightMode" });
      };
      const themeObserver = new MutationObserver(syncTheme);
      themeObserver.observe(win.document.body, { attributes: true, attributeFilter: ["class", "data-xpkm-drawio"] });
      let initialized = false;
      const receive = (event: MessageEvent) => {
        const m = editorMessage(event, frame.contentWindow, origin);
        if (!m || this.#closed || frame !== this.#frame) return;
        try {
          if (m.event === "init" && !initialized) {
            this.#check();
            initialized = true;
            this.#send({ action: "load", xml: this.#snapshot, autosave: 1, dark: this.#dark });
          } else if (m.event === "load" && initialized && !this.#ready) {
            if (m.error) throw Error("Draw.io 无法解析图数据，原图未修改");
            win.clearTimeout(this.#timer);
            this.#ready = true;
            syncTheme();
            this.#save.disabled = false;
            this.#status.textContent = this.#session.dirty ? "有未保存的修改" : "本机编辑";
          } else if (this.#ready && m.event === "autosave" && typeof m.xml === "string") {
            this.#snapshot = m.xml;
            this.#session.revision++;
            this.#discard.hidden = true;
            this.#status.textContent = "有未保存的修改";
          } else if (this.#ready && m.event === "save" && typeof m.xml === "string") {
            const action = this.#session.begin(m.xml, m.exit);
            if (!action) return;
            this.#snapshot = m.xml;
            this.#discard.hidden = true;
            this.#save.disabled = true;
            this.#status.textContent = "正在生成预览…";
            this.#timer = win.setTimeout(() => this.#fail(Error("导出超时，请重试")), 30000);
            this.#send(action);
          } else if (m.event === "export" && !this.#writing && m.message?.format === "xmlsvg") {
            const request = this.#session.accept(m.message.requestId);
            if (request) void this.#commit(m.data, request.xml);
          } else if (this.#ready && m.event === "exit") this.close();
        } catch (err) { this.#fail(err); }
      };
      win.addEventListener("message", receive);
      this.#unlisten = () => { win.removeEventListener("message", receive); themeObserver.disconnect(); };
      this.#timer = win.setTimeout(() => this.#fail(Error("启动超时，请检查本机 Web 资源后重试")), 35000);
      frame.src = url;
    } catch (err) { this.#fail(err); }
  }

  #send(data: object) {
    if (this.#frame && this.#lease) this.#frame.contentWindow?.postMessage(JSON.stringify(data), new URL(this.#lease.baseUrl).origin);
  }

  #fail(err: unknown) {
    this.containerEl.win.clearTimeout(this.#timer);
    this.#session.finish(false);
    if (this.#closed) return;
    this.#save.disabled = !this.#ready;
    this.#status.textContent = err instanceof Error ? err.message : "编辑失败，请重试";
    new Notice(this.#status.textContent);
    if (this.#ready) this.#send({ action: "status", modified: true, message: "未保存" });
  }

  async #commit(data: string | undefined, xml: string) {
    this.containerEl.win.clearTimeout(this.#timer);
    this.#writing = true;
    try {
      if (!data) throw Error("编辑器未返回可保存的图");
      const svg = decodeExport(data, xml);
      await this.#host.cfg.whenIdle();
      this.#check();
      await this.app.vault.process(this.#file, current => {
        this.#check();
        return replaceDrawing(current, this.#original, svg);
      });
      this.#original = svg;
      const exit = this.#session.finish(true);
      const src = this.app.vault.getResourcePath(this.#file);
      this.app.workspace.iterateAllLeaves(leaf => {
        leaf.view.containerEl.querySelectorAll<HTMLImageElement>("img").forEach(img => {
          if (img.src === this.#oldSrc) img.src = src;
        });
      });
      this.#oldSrc = src;
      if (this.#closed) return;
      this.#save.disabled = !this.#ready;
      this.#status.textContent = this.#session.dirty ? "仍有新修改" : "已保存到本地";
      this.#send({ action: "status", modified: this.#session.dirty, message: this.#status.textContent });
      if (exit) super.close();
    } catch (err) { this.#fail(err); }
    finally { this.#writing = false; }
  }

  close() {
    if (this.#writing || this.#session.pending) { new Notice("正在保存，请稍候"); return; }
    if (this.#session.dirty) {
      this.#discard.hidden = false;
      this.#status.textContent = "关闭前请保存，或放弃本次修改";
      return;
    }
    super.close();
  }
  #disposeFrame() {
    this.containerEl.win.clearTimeout(this.#timer);
    this.#unlisten?.();
    this.#frame?.remove();
    this.#frame = undefined;
    const lease = this.#lease;
    this.#lease = undefined;
    lease?.close();
  }
  unload() { super.close(); }
  onClose() {
    if (this.#closed) return;
    this.#closed = true;
    this.#onEnd();
    this.#disposeFrame();
  }
}
