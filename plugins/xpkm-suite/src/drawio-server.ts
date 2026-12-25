// Editors share one static origin with independently revocable URL prefixes.
// Diagram contents stay in the editor's postMessage channel and never use HTTP routes.
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".xml": "application/xml", ".json": "application/json", ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".gif": "image/gif", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".wasm": "application/wasm",
};

// The stock client contains inline bootstrapping and evaluates local shapes.
// Worker scripts are limited to blobs, excluding persisted service workers.
const CSP = [
  "default-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' data: blob:", "img-src 'self' data: blob:", "font-src 'self' data: blob:",
  "worker-src blob:",
].join("; ");

type DrawioSession = { baseUrl: string; close: () => void };

export async function serveDrawio(webRoot: string): Promise<DrawioSession & { addSession: () => DrawioSession }> {
  // Keep Node out of the mobile startup path. Native tests run as ES modules.
  const http: typeof import("node:http") = typeof require === "function" ? require("node:http") : await import("node:http");
  const fs: typeof import("node:fs/promises") = typeof require === "function" ? require("node:fs/promises") : await import("node:fs/promises");
  const path: typeof import("node:path") = typeof require === "function" ? require("node:path") : await import("node:path");
  const crypto: typeof import("node:crypto") = typeof require === "function" ? require("node:crypto") : await import("node:crypto");
  const { pipeline }: typeof import("node:stream/promises") = typeof require === "function" ? require("node:stream/promises") : await import("node:stream/promises");

  if (!path.isAbsolute(webRoot) || !(await fs.lstat(webRoot)).isDirectory()) throw Error("Draw.io 资源目录无效");
  const root = await fs.realpath(webRoot);
  const prefixes = new Set<string>();
  // Match the OS's path semantics (notably NTFS case folding), never apply
  // filesystem normalization to the case-sensitive HTTP session prefix.
  const canonical = async (file: string) => path.relative(file, await fs.realpath(file)) === "";
  const asset = async (name: string) => {
    const parts = name.split("/");
    let file = root;
    for (const [i, part] of parts.entries()) {
      if (!part || /^\..*|[. ]$|[\\:%?#\x00-\x1f]|^(?:aux|nul|prn|con|com\d|lpt\d)(?:\.|$)/i.test(part)) return;
      file = path.join(file, part);
      const info = await fs.lstat(file);
      if (i < parts.length - 1 ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) return;
    }
    if (!await canonical(file)) return;
    return file;
  };
  if (!await asset("index.html") || !await asset("js/app.min.js")) throw Error("Draw.io 资源不完整");

  let host = "";
  const server = http.createServer(async (req, res) => {
    const reject = () => { res.writeHead(404).end(); };
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", CSP);
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const url = req.url?.split("?", 1)[0] ?? "";
    const prefix = url.slice(0, url.indexOf("/", 1) + 1);
    const headers = req.headers;
    if (!host || headers.host !== host || !prefixes.has(prefix) ||
        (headers.origin !== undefined && headers.origin !== "http://" + host) ||
        headers.authorization !== undefined || headers["service-worker"] !== undefined ||
        (req.method !== "GET" && req.method !== "HEAD")) return reject();
    try {
      const name = decodeURIComponent(url.slice(prefix.length)) || "index.html";
      const mime = TYPES[path.extname(name).toLowerCase()];
      if (!mime || (mime === TYPES[".html"] && name !== "index.html")) return reject();
      const file = await asset(name);
      if (!file || res.destroyed || !prefixes.has(prefix)) return reject();
      const handle = await fs.open(file, "r");
      try {
        const info = await handle.stat();
        const current = await fs.lstat(file);
        if (!info.isFile() || info.nlink !== 1 || current.ino !== info.ino || current.dev !== info.dev ||
            !await canonical(file) || !prefixes.has(prefix)) return reject();
        res.writeHead(200, { "Content-Type": mime, "Content-Length": info.size });
        if (req.method === "HEAD") return res.end();
        await pipeline(handle.createReadStream({ autoClose: false }), res);
      } finally { await handle.close(); }
    } catch {
      if (res.headersSent) res.destroy();
      else reject();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        return reject(Error("无法启动 Draw.io 编辑器"));
      }
      host = "127.0.0.1:" + address.port;
      resolve();
    });
  });
  const addSession = (): DrawioSession => {
    if (!host) throw Error("Draw.io 服务已关闭");
    const prefix = "/" + crypto.randomBytes(24).toString("hex") + "/";
    prefixes.add(prefix);
    return {
      baseUrl: "http://" + host + prefix,
      close() { prefixes.delete(prefix); },
    };
  };
  return {
    baseUrl: addSession().baseUrl,
    addSession,
    close() {
      if (!host) return;
      host = "";
      prefixes.clear();
      server.close();
      server.closeAllConnections();
    },
  };
}
