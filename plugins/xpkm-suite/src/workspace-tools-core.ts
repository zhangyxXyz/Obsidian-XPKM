import type { Workspace } from "obsidian";

// Canvas selection is not part of the public API. Only take the selected
// text nodes, never resolve a selected file, group, edge or web bookmark.
type CanvasItem = { type?: unknown; text?: unknown; getData?: () => CanvasItem };

export function canvasText(selection?: Iterable<CanvasItem>): string {
  const blocks: string[] = [];
  for (const item of selection ?? []) {
    const node = item.getData?.() ?? item;
    if ((!node.type || node.type === "text") && typeof node.text === "string" && node.text.trim()) {
      blocks.push(node.text);
    }
  }
  return blocks.join("\n\n");
}

function csvField(value: string): string {
  // Quoting alone does not stop spreadsheets interpreting a cell as a formula.
  const unsafe = /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠\t\r\n]/u.test(value);
  return '"' + (unsafe ? "'" : "") + value.replaceAll('"', '""') + '"';
}

export function csvText(rows: string[][]): string {
  return "\ufeff" + rows.map(row => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}

export function tableRows(table: HTMLTableElement): string[][] {
  return Array.from(table.rows, row => Array.from(row.cells, cell => {
    const boxes = cell.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    return Array.from(boxes, box => box.checked ? "[x] " : "[ ] ").join("") + cell.innerText;
  }));
}

const CHAT = "copilot-chat-view";

export async function openCopilot(workspace: Workspace, enabled: boolean, mobile: boolean): Promise<boolean> {
  let [leaf] = workspace.getLeavesOfType(CHAT);
  if (!leaf) {
    if (!enabled) return false;
    leaf = mobile ? workspace.getLeaf("tab") : workspace.getLeaf("split", "vertical");
    try {
      await leaf.setViewState({ type: CHAT, active: true });
      if (leaf.view.getViewType() !== CHAT) throw new Error(CHAT);
    } catch (err) {
      // Never remove existing panes, or a tab repurposed while opening.
      if (leaf.view.getViewType() === "empty") leaf.detach();
      throw err;
    }
  }
  await workspace.revealLeaf(leaf);
  workspace.setActiveLeaf(leaf, { focus: true });
  return true;
}
