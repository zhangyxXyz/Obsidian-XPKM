import { Modal, Notice, requestUrl, Setting } from "obsidian";
import type { XpkmSuiteHost } from "./context.ts";
import { desktopRuntime } from "./utils/ui.ts";
import { cacheRoot, DRAWIO_URL, DRAWIO_VERSION, installedWebapp, installWebapp } from "./drawio-install.ts";

let installing: Promise<string> | undefined;

/** Shared by settings and the first edit. Opening a vault never initiates a download. */
class ResourceDialog extends Modal {
  closed = false;
  result: string | null = null;
  resolve: (site: string | null) => void;
  constructor(host: XpkmSuiteHost, resolve: (site: string | null) => void) {
    super(host.app);
    this.resolve = resolve;
  }

  async onOpen() {
    this.setTitle("Draw.io 离线编辑器");
    const body = this.contentEl;
    body.createEl("p", { text: `XPKM 配套版本 ${DRAWIO_VERSION} · 约 55 MiB 下载，解压后约 130 MiB。使用 GitHub 官方发布的网页资源，两库共用本机缓存。` });
    const status = body.createEl("p", { text: "正在检查本机资源…" });
    body.createEl("code", { text: cacheRoot(), cls: "xpkm-drawio-path" });
    const source = body.createEl("p");
    source.createEl("a", { text: "官方 ZIP 下载地址", href: DRAWIO_URL });
    source.appendText(" · 可从另一台设备取回同版本原始压缩包，导入时会核对 SHA-256。");
    const site = await installedWebapp().catch(() => null);
    if (this.closed) return;
    status.textContent = site ? "当前版本可用，日常编辑无需联网。" : "本机尚未就绪。请选择下载或导入 ZIP，安装只需一次。";
    const row = new Setting(body);
    const progress = body.createEl("progress", { cls: "xpkm-drawio-progress" });
    progress.hidden = true;
    const install = async (file?: File) => {
      if (installing) { new Notice("已有安装正在进行"); return; }
      row.setDisabled(true);
      progress.hidden = false;
      progress.removeAttribute("value");
      status.textContent = file ? "正在读取 ZIP…" : "正在从 GitHub 下载 Draw.io…";
      try {
        installing = (async () => {
          if (file && file.size > 80 * 1024 * 1024) throw Error("请选择对应版本的 ZIP");
          const data = file ? await file.arrayBuffer() : (await requestUrl({ url: DRAWIO_URL, method: "GET" })).arrayBuffer;
          status.textContent = "正在校验并安装网页资源…";
          return installWebapp(new Uint8Array(data), (done, total) => {
            progress.max = total;
            progress.value = done;
          });
        })();
        this.result = await installing;
        new Notice(`Draw.io ${DRAWIO_VERSION} 已就绪`);
        if (!this.closed) this.close();
      } catch (error) {
        const msg = error instanceof Error ? error.message.slice(0, 130) : "";
        status.textContent = `安装失败。请检查网络或导入对应版本的 ZIP。${msg}`;
        if (this.closed) new Notice("Draw.io 安装失败，请从设置重试");
      } finally {
        installing = undefined;
        progress.hidden = true;
        row.setDisabled(false);
      }
    };
    const picker = body.createEl("input", { type: "file", attr: { accept: ".zip" } });
    picker.hidden = true;
    picker.onchange = () => {
      const file = picker.files?.[0];
      picker.value = "";
      if (file) void install(file);
    };
    row.addButton(btn => btn.setButtonText("导入 ZIP").onClick(() => picker.click()));
    row.addButton(btn => btn.setButtonText(site ? "重新下载校验" : "下载并安装").setCta().onClick(() => install()));
    if (site) row.addButton(btn => btn.setButtonText("完成").onClick(() => { this.result = site; this.close(); }));
  }
  onClose() { this.closed = true; this.resolve(this.result); }
}

export function manageDrawio(host: XpkmSuiteHost): Promise<string | null> {
  if (!desktopRuntime(host.app)) {
    new Notice("请在桌面版安装和编辑 Draw.io 图，手机可直接看图");
    return Promise.resolve(null);
  }
  if (installing) { new Notice("Draw.io 正在安装"); return Promise.resolve(null); }
  return new Promise(resolve => new ResourceDialog(host, resolve).open());
}

export async function getEditor(host: XpkmSuiteHost) {
  return (await installedWebapp().catch(() => null)) ?? manageDrawio(host);
}
