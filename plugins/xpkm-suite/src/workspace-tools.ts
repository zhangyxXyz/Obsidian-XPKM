import { FileView, FuzzySuggestModal, MarkdownView, Notice, Platform, type Plugin } from "obsidian";
import type { XpkmSuiteHost } from "./context.ts";
import { canvasText, csvText, openCopilot, tableRows } from "./workspace-tools-core.ts";

export function registerWorkspaceTools(plugin: Plugin): void {
  const { app } = plugin;
  const { workspace } = app;
  const host = plugin as Plugin & Pick<XpkmSuiteHost, "blk" | "ref" | "fc">;
  const blocked = (path: string, text = "") => {
    if (!host.fc() && !host.blk(path) && !host.ref(text)) return false;
    new Notice("隐私策略已阻止此操作");
    return true;
  };

  plugin.addCommand({
    id: "canvas-copy-selection",
    name: "复制白板选中文本",
    async callback() {
      const view = workspace.getActiveViewOfType(FileView);
      if (view?.getViewType() !== "canvas" || !view.file) {
        new Notice("请在白板中选中文本卡片");
        return;
      }
      try {
        const { path } = view.file;
        if (blocked(path)) return;
        const canvas = (view as { canvas?: { selection?: Parameters<typeof canvasText>[0] } }).canvas;
        const text = canvasText(canvas?.selection);
        if (!text) {
          new Notice("未找到选中的文本卡片");
          return;
        }
        if (blocked(path, text)) return;
        await view.containerEl.win.navigator.clipboard.writeText(text);
        new Notice("已复制白板选中文本");
      } catch {
        new Notice("复制失败，请检查白板版本和剪贴板权限");
      }
    },
  });

  let opening = false;
  plugin.addCommand({
    id: "copilot-split",
    name: "打开 Copilot 分屏",
    async callback() {
      if (opening) return;
      opening = true;
      try {
        const { plugins } = app as { plugins?: { plugins?: { copilot?: unknown } } };
        if (!await openCopilot(workspace, !!plugins?.plugins?.copilot, Platform.isMobile)) {
          new Notice("未启用 Copilot，请先安装并启用该社区插件");
        }
      } catch {
        new Notice("无法打开 Copilot，请检查插件版本");
      } finally {
        opening = false;
      }
    },
  });

  plugin.addCommand({
    id: "table-export-csv",
    name: "导出当前笔记的表格为 CSV",
    callback() {
      const view = workspace.getActiveViewOfType(MarkdownView);
      const file = view?.file;
      if (!view || !file) {
        new Notice("请打开含表格的笔记");
        return;
      }
      if (blocked(file.path)) return;
      const tables = Array.from(view.containerEl.querySelectorAll("table")).filter(table =>
        table.rows.length && table.getClientRects().length &&
        !table.parentElement?.closest("table, .internal-embed, .markdown-embed"),
      );
      if (!tables.length) {
        new Notice("未找到已渲染的表格，请切换到阅读视图");
        return;
      }
      const save = async (table: HTMLTableElement) => {
        try {
          if (!table.isConnected || view.file !== file || !view.containerEl.contains(table)) {
            new Notice("表格已变化，请重新选择");
            return;
          }
          if (blocked(file.path)) return;
          const csv = csvText(tableRows(table));
          if (blocked(file.path, csv)) return;
          const name = file.basename + "-table-" + (tables.indexOf(table) + 1) + ".csv";
          const path = await app.fileManager.getAvailablePathForAttachment(name, file.path);
          if (blocked(path) || blocked(file.path, csv)) return;
          await app.vault.create(path, csv);
          new Notice("已导出 " + path);
        } catch {
          new Notice("导出失败，请检查附件目录和写入权限");
        }
      };
      if (tables.length === 1) return void save(tables[0]);
      new class extends FuzzySuggestModal<HTMLTableElement> {
        getItems() { return tables; }
        getItemText(table: HTMLTableElement) {
          return (tables.indexOf(table) + 1) + " · " + table.rows[0].innerText.slice(0, 90);
        }
        onChooseItem(table: HTMLTableElement) { void save(table); }
      }(app).open();
    },
  });
}
