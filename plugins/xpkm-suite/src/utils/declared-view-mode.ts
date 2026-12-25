import type { CachedMetadata, MarkdownView, WorkspaceLeaf } from "obsidian";
import { extractDeclaredViewMode, type DeclaredNoteViewMode } from "./module-logic.ts";

interface OpenNote {
  view: MarkdownView;
  path: string;
  declared: DeclaredNoteViewMode | null;
  restoreDefault: boolean;
  applying: boolean;
  waiting: boolean;
  settled: boolean;
  attempts: number;
}

// Obsidian can emit file-open while the outer setViewState is still busy. During
// that interval a nested setViewState resolves successfully but changes nothing.
const RETRY_DELAYS = [80, 160, 320, 640];

function matches(view: MarkdownView, state: Record<string, unknown> | undefined, desired: DeclaredNoteViewMode): boolean {
  const mode = view.getMode();
  if (state?.mode && state.mode !== mode) return false;
  if (desired === "preview") return mode === "preview";
  return mode === "source" && Boolean(state?.source) === (desired === "source");
}

/** Apply a note's initial mode once. Later layout or metadata events must not undo Ctrl+E. */
export class DeclaredViewModeSync {
  #notes = new WeakMap<WorkspaceLeaf, OpenNote>();
  #retry: (resume: () => void, delay: number) => void;

  constructor(retry: (resume: () => void, delay: number) => void) {
    this.#retry = retry;
  }

  async sync(
    leaf: WorkspaceLeaf,
    view: MarkdownView,
    cache: CachedMetadata | null,
    getDefault: () => DeclaredNoteViewMode,
    explicitOpen = false,
  ): Promise<void> {
    const path = view.file?.path;
    if (!path || leaf.view !== view) return;
    let note = this.#notes.get(leaf);
    if (!note || note.view !== view || note.path !== path || (explicitOpen && !note.applying)) {
      note = {
        view, path, declared: null, applying: false, waiting: false, settled: false, attempts: 0,
        restoreDefault: !!note && note.path !== path && (note.declared !== null || note.restoreDefault),
      };
      this.#notes.set(leaf, note);
    }
    if (!cache || note.applying || note.waiting) return;
    const declared = extractDeclaredViewMode(cache.frontmatter);
    // An initially empty cache can gain frontmatter on "changed" or "resolved".
    if (note.settled && (note.declared || !declared)) return;
    const state = leaf.getViewState();
    if (state.type !== "markdown" || state.state?.file !== path) return;
    note.declared = declared;
    const desired = declared ?? (note.restoreDefault ? getDefault() : null);
    if (!desired || matches(view, state.state, desired)) {
      note.settled = true;
      note.restoreDefault = false;
      return;
    }
    if (note.attempts > RETRY_DELAYS.length) return;
    note.attempts++;
    note.applying = true;
    note.settled = false;
    try {
      const next: Record<string, unknown> = { ...state.state, mode: desired === "preview" ? "preview" : "source" };
      if (desired !== "preview") next.source = desired === "source";
      await leaf.setViewState({ ...state, state: next });
      if (leaf.view !== view || view.file?.path !== path || this.#notes.get(leaf) !== note) return;
      note.settled = matches(view, leaf.getViewState().state, desired);
      if (note.settled) note.restoreDefault = false;
    } catch {
      // The leaf may have been closed or replaced during navigation.
    } finally {
      note.applying = false;
      const delay = RETRY_DELAYS[note.attempts - 1];
      if (!note.settled && delay !== undefined && this.#notes.get(leaf) === note) {
        note.waiting = true;
        this.#retry(() => { note.waiting = false; }, delay);
      }
    }
  }
}
