import type { TFile } from "obsidian";
import type { XpkmSuiteHost } from "./context.ts";
import { cardKind, matches, renderCard, setProgress, shelf, type Card, type Kind } from "./reading-model.ts";
import { formatDateISO } from "./utils/markdown.ts";

export type ReadingHost = Pick<XpkmSuiteHost, "app" | "blk" | "fc" | "mc" | "cfg">;

export function allowed(host: ReadingHost, path: string) {
  return host.cfg.isReady() && !host.fc() && !host.blk(path);
}

export async function saveCard(host: ReadingHost, card: Card) {
  const vault = host.app.vault;
  const folder = shelf + card.kind;
  const note = renderCard(card, formatDateISO());
  await host.cfg.whenIdle();
  if (!allowed(host, note.path) || !allowed(host, folder)) return;
  for (const file of vault.getMarkdownFiles()) {
    if (!file.path.startsWith(shelf) || !allowed(host, file.path)) continue;
    if (matches(card, file.path, host.mc(file)?.frontmatter ?? {})) return { path: file.path, existing: true };
  }
  let path = note.path;
  const id = card.isbn || card.source?.url.match(/\/subject\/(\d+)/)?.[1];
  if (id && vault.getAbstractFileByPath(path)) path = path.slice(0, -3) + "-" + id + ".md";
  if (!allowed(host, path)) return;
  if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
  if (!allowed(host, path) || vault.getAbstractFileByPath(path)) return;
  await vault.create(path, note.body);
  return { path, existing: false };
}

export async function updateCard(host: ReadingHost, file: TFile, path: string, kind: Kind, state: string) {
  await host.cfg.whenIdle();
  if (file.path !== path || !allowed(host, path)) throw Error("卡片不可用");
  await host.app.fileManager.processFrontMatter(file, (fm) => {
    if (file.path !== path || !allowed(host, path) || cardKind(path, fm) !== kind) throw Error("卡片已变更");
    setProgress(fm, kind, state);
  });
}
