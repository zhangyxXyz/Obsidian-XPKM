/** diagrams.net's embed protocol. The host only accepts messages from its own frame. */
export function editorAddress(base: string, dark: boolean): string {
  const url = new URL(base);
  if (url.hostname !== "127.0.0.1" || url.protocol !== "http:" || !url.port || url.pathname === "/")
    throw Error("Draw.io 本机地址无效");
  url.search = new URLSearchParams({
    embed: "1", proto: "json", lang: "zh", ui: "kennedy", dark: dark ? "1" : "0",
    offline: "1", stealth: "1", plugins: "0", gapi: "0", db: "0", gl: "0", gh: "0",
    od: "0", tr: "0", libraries: "1", spin: "1", pages: "1", saveAndExit: "0",
    keepmodified: "1", noExitBtn: "1", splash: "0", enableSW: "0",
  }).toString();
  return url.href;
}

export function editorMessage(event: Pick<MessageEvent, "source" | "origin" | "data">, frame: Window | null, origin: string) {
  if (!frame || event.source !== frame || event.origin !== origin || typeof event.data !== "string" ||
      event.data.length > 128 * 1024 * 1024) return;
  try {
    const data = JSON.parse(event.data);
    if (data && typeof data.event === "string") return data as {
      event: string; error?: string; data?: string; xml?: string; exit?: boolean;
      message?: { requestId?: number; format?: string };
    };
  } catch { /* Ignore non-protocol events from the frame. */ }
}

export class SaveSession {
  revision = 0;
  saved = 0;
  #id = 0;
  pending?: { requestId: number; xml: string; revision: number; exit: boolean };
  get dirty() { return this.revision !== this.saved; }
  begin(xml: string, exit = false) {
    if (this.pending || !xml.trim()) return;
    const requestId = ++this.#id;
    this.pending = { requestId, xml, revision: ++this.revision, exit };
    return { action: "export", format: "xmlsvg", theme: "auto", border: 12, embedImages: true, requestId };
  }
  accept(requestId?: number) {
    if (this.pending && this.pending.requestId === requestId) return this.pending;
  }
  finish(success: boolean) {
    const request = this.pending;
    if (request && success) this.saved = request.revision;
    this.pending = undefined;
    return !!(success && request?.exit && !this.dirty);
  }
}
