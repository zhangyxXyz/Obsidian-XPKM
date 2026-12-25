import { Modal, Notice, requestUrl, Setting, type Plugin } from "obsidian";
import { cardKind, identify, lookup, progress, shelf, type Kind } from "./reading-model.ts";
import { allowed, saveCard, updateCard, type ReadingHost } from "./reading-store.ts";
import type { XpkmSuiteHost } from "./context.ts";

type Host = Plugin & ReadingHost & Pick<XpkmSuiteHost, "go">;

function capture(host: Host) {
  const dialog = new Modal(host.app);
  dialog.setTitle("采集书影音卡片");
  const root = dialog.contentEl;
  function field(name: string) {
    const label = root.createEl("label", { text: name });
    const input = label.createEl("input", { type: "text" });
    input.setCssProps({ width: "100%", "margin-block": "4px 12px" });
    return input;
  }

  const input = field("ISBN 或豆瓣条目链接（可留空）");
  const network = new Setting(root).setDesc("仅点击预填时联网。ISBN 发往 Open Library，豆瓣只查询公开条目编号。");
  let kind: Kind = "books";
  const category = new Setting(root).setName("类别");
  const title = field("书名或片名");
  const creator = field("作者或导演（可留空）");
  const hint = root.createEl("p", { cls: "setting-item-description" });
  function select(value: Kind) {
    kind = value;
    hint.setText("保存到 " + shelf + kind + "/，默认标为 #待阅读");
  }
  select(kind);

  let result: Awaited<ReturnType<typeof lookup>> | undefined;
  category.addDropdown((list) => {
    list.addOptions({ books: "图书", screen: "影视" }).onChange((value) => select(value as Kind));
    input.oninput = () => {
      if (result?.title === title.value) title.value = "";
      if (result?.creator === creator.value) creator.value = "";
      result = undefined;
      const source = identify(input.value);
      list.setDisabled(!!source);
      if (source) {
        list.setValue(source.kind);
        select(source.kind);
      }
    };
  });

  network.addButton((button) => button.setButtonText("联网预填").onClick(async () => {
    const raw = input.value.trim();
    const src = identify(raw);
    if (!src) return void new Notice("请输入有效 ISBN 或豆瓣图书、影视条目 HTTPS 链接");
    if (!allowed(host, shelf + src.kind)) return void new Notice("此目录当前不可用");
    button.setDisabled(true).setButtonText("查询中…");
    try {
      const info = await lookup(raw, async (url) => (await requestUrl(url)).text);
      if (input.value.trim() !== raw || !root.isConnected) return;
      if (!info.title) throw Error();
      result = info;
      if (!title.value.trim()) title.value = info.title;
      if (!creator.value.trim()) creator.value = info.creator;
    } catch {
      if (root.isConnected) new Notice("未能获取条目信息，可手动填写后创建");
    } finally {
      button.setDisabled(false).setButtonText("联网预填");
    }
  }));
  new Setting(root).addButton((button) => button.setButtonText("创建卡片").setCta().onClick(async () => {
    const source = identify(input.value);
    if (input.value.trim() && !source) return void new Notice("请检查 ISBN 或链接，也可清空后手填");
    if (!title.value.trim()) return void new Notice("请填写书名或片名");
    button.setDisabled(true);
    try {
      const saved = await saveCard(host, { source, title: title.value, creator: creator.value, kind,
        isbn: source?.isbn || result?.isbn || "" });
      if (saved) {
        if (saved.existing) new Notice("已存在这张卡片，打开原笔记");
        await host.go(saved.path);
        dialog.close();
        return;
      }
    } catch { /* Never put vault paths or network errors in a notification. */ }
    button.setDisabled(false);
    new Notice("无法创建或打开卡片，请检查目录权限、同名文件与标题");
  }));
  dialog.open();
}

function update(host: Host) {
  const file = host.app.workspace.getActiveFile();
  const path = file?.path;
  const kind = path && allowed(host, path) && cardKind(path, host.mc(file!)?.frontmatter ?? {});
  if (!file || !kind) return void new Notice("请打开 study/reading 中的书影音卡片");
  const dialog = new Modal(host.app);
  dialog.setTitle(file.basename);
  const setting = new Setting(dialog.contentEl).setDesc("选择进度标签，保留其他标签和正文");
  for (const state of progress[kind]) {
    setting.addButton((button) => button.setButtonText(state).onClick(async () => {
      dialog.close();
      try {
        await updateCard(host, file, path, kind, state);
      } catch {
        new Notice("无法更新进度，请检查文件位置、标签与写入权限");
      }
    }));
  }
  dialog.open();
}

export function registerReading(plugin: Host) {
  plugin.addCommand({ id: "reading-capture", name: "采集书影音卡片", callback: () => capture(plugin) });
  plugin.addCommand({ id: "reading-status", name: "更新阅读或观影状态", callback: () => update(plugin) });
}
