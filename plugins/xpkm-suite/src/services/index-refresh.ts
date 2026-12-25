import type { XpkmSuiteHost } from "../context.ts";

interface CombinedRefresh {
  directory(): Promise<number | undefined> | undefined;
  search(signal: AbortSignal): Promise<{ exitCode: number; stdout: string }>;
}

/** One lock per vault, shared by dashboard, settings and command palette. */
export class IndexRefresh {
  phase: XpkmSuiteHost["indexRefreshPhase"] = null;
  #controller?: AbortController;

  cancel() {
    this.#controller?.abort();
  }

  async run(
    host: XpkmSuiteHost,
    notify: (text: string) => void,
    job: CombinedRefresh | (() => Promise<void>),
  ): Promise<void> {
    if (this.phase) return notify("索引正在刷新");
    const phase = (value: XpkmSuiteHost["indexRefreshPhase"]) => {
      this.phase = value;
      host.emit("indexes");
    };
    const controller = this.#controller = new AbortController();
    const { signal } = controller;
    let unsubscribe: (() => void) | undefined;
    let prefix = "";
    try {
      if (typeof job === "function") {
        phase("search");
        return await job();
      }
      phase("directory");
      await host.cfg.whenIdle();
      if (!host.cfg.isReady() || host.fc() || signal.aborted) return notify("隐私配置未就绪，已停止刷新");
      if (!host.on("editor-qol")) return notify("请先启用 M8 编辑器体验与导航增强");
      unsubscribe = host.cfg.onChange(() => controller.abort());
      const count = await job.directory();
      if (count === undefined || signal.aborted) return notify("目录未完成，已跳过检索索引");
      prefix = `@INDEX.md 更新 ${count} 份 · `;
      if (!host.canCli()) return notify(prefix + "CLI 不可用，未刷新全文与向量");
      phase("search");
      const res = await job.search(signal);
      if (signal.aborted) return notify("配置已变更，请重新刷新索引");
      if (res.exitCode) throw new Error();
      const { ok, total_pages, pending_vectors, embed_warning } = JSON.parse(res.stdout);
      if (ok !== true || !Number.isSafeInteger(total_pages) || total_pages < 0 ||
          !Number.isSafeInteger(pending_vectors) || pending_vectors < 0) throw new Error();
      const status = pending_vectors ? `待补向量 ${pending_vectors} 个`
        : embed_warning ? "向量服务异常" : "向量已同步";
      notify(prefix + `全文 ${total_pages} 页 · ${status}`);
    } catch {
      notify(prefix + (this.phase === "directory" ? "目录刷新失败" : "检索索引刷新失败，请运行 XPKM 体检"));
    } finally {
      unsubscribe?.();
      this.#controller = undefined;
      phase(null);
    }
  }
}
