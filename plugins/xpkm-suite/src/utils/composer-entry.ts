import { parseEntryMarker, parseStandaloneTimestampLine } from "../services/timeline-store.ts";

export type ComposerKind = "todo" | "memo";

/** Keep the native hashtag links visible beside the clock widget. */
export function clockPrefix(text: string, date?: string) {
  const clock = text.replace(/(?:[ \t]+#[\p{L}\p{N}_/-]+)+[ \t]*$/u, "");
  const hit = parseStandaloneTimestampLine(clock, date);
  return hit ? { hit, length: clock.length } : null;
}

const modeTag = /^#(todo|memo)$/i;
const placeholder = /^\s*(?:[-*+](?:\s+\[[ xX/!?-]\])?)?\s*$/;

export function inspectComposer(text: string, selection: number, date: string, fallback: ComposerKind) {
  const lines = text.split("\n");
  const line = text.slice(0, selection).split("\n").length - 1;
  let hasBody = false;
  let hasMemo = false;
  let wrongDay = false;
  let header = -1;
  let tags: string[] = [];
  let stamp = "";
  let kind = fallback;
  for (let i = 0; i < lines.length; i++) {
    const meta = parseEntryMarker(lines[i], date);
    if (!meta) {
      if (!placeholder.test(lines[i])) hasBody = true;
      continue;
    }
    if (meta.stamp && meta.stamp.dateISO !== date) wrongDay = true;
    const mode = meta.tags.filter(t => modeTag.test(t)).at(-1)?.slice(1).toLowerCase() as ComposerKind | undefined;
    if (mode === "memo") hasMemo = true;
    if (i > line) continue;
    header = i;
    kind = mode ?? fallback;
    tags = meta.tags.filter(t => !modeTag.test(t));
    stamp = meta.stamp?.normalizedStamp ?? "";
  }
  return { lines, line, header, stamp, kind, tags, hasBody, hasMemo, wrongDay };
}

type DraftAction = { kind: ComposerKind } | { tag: string } | { clock: true };

/** Edit the active group's metadata only. Never turn a pasted, populated checklist into empty bullets. */
export function editComposer(
  text: string, selection: number, now: string, fallback: ComposerKind, action: DraftAction,
): { value: string; cursor: number } {
  const { lines, line, header, stamp, kind, tags } = inspectComposer(text, selection, now.slice(0, 10), fallback);
  const mode = "kind" in action ? action.kind : kind;
  const prefix = mode === "todo" ? "- [ ] " : "- ";
  const head = header < 0 ? 0 : header;
  const body = header + 1;
  const cursorLine = lines[line];
  const blank = placeholder.test(cursorLine);
  const clock = "clock" in action;

  // A clock after a populated entry starts a fresh group. Refresh an unfilled header in place.
  if (clock && line !== header && lines.slice(body, line + 1).some(l => !placeholder.test(l))) {
    const start = blank ? line : line + 1;
    const entry = ["", now + " #" + mode, "", prefix];
    lines.splice(start, blank ? 1 : 0, ...entry);
    return { value: lines.join("\n"), cursor: lines.slice(0, start + entry.length).join("\n").length };
  }

  if ("tag" in action) {
    const i = tags.indexOf(action.tag);
    if (i < 0) tags.push(action.tag);
    else tags.splice(i, 1);
  }
  // The tag picker alone must not force a time on an otherwise untimed submission.
  const time = clock ? now : stamp || ("kind" in action ? now : "");
  const label = [time, "#" + mode, ...tags].filter(Boolean).join(" ");
  const first = lines.slice(body).findIndex(l => l.trim() !== "");
  const firstLine = first < 0 ? lines.length : first + body;
  const startOffset = lines.slice(0, head).join("\n").length + (head ? 1 : 0);
  if (first < 0 || placeholder.test(lines[firstLine])) {
    const block = label + "\n\n" + prefix;
    lines.splice(head, firstLine - head + 1, block);
    return { value: lines.join("\n"), cursor: startOffset + block.length };
  }
  const beforeBody = header < 0 ? label + "\n" : label;
  lines.splice(head, header < 0 ? 0 : 1, beforeBody);
  const value = lines.join("\n");
  const cursor = line === header ? startOffset + label.length : selection + (value.length - text.length);
  return { value, cursor };
}
