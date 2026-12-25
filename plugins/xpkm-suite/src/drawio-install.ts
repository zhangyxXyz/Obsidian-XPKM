import { Unzip, UnzipInflate } from "fflate";

// Pin both the upstream download and the files we will actually serve. Never
// accept a digest supplied by the network or a writable cache manifest.
export const DRAWIO_VERSION = "33.0.9";
export const DRAWIO_URL = `https://codeload.github.com/jgraph/drawio/zip/refs/tags/v${DRAWIO_VERSION}`;
export const DRAWIO_SHA256 = "a2e2649cb04bd609b11a0d588019a985586fb100b1bd9d30f2856b26b6df9621";
const TREE_SHA256 = "f1e92d39c159b8c6e6ceef00351b92d28310835d78e253c85fc29f676d76900d";
const prefix = `drawio-${DRAWIO_VERSION}/`;
const web = prefix + "src/main/webapp/";

// Load desktop modules only on demand. In Obsidian the bundle is CommonJS;
// node --test runs this source as ESM.
function desktop() {
  const load = typeof require === "function" ? require : process.getBuiltinModule;
  return {
    fs: load("node:fs/promises") as typeof import("node:fs/promises"),
    path: load("node:path") as typeof import("node:path"),
    os: load("node:os") as typeof import("node:os"),
    crypto: load("node:crypto") as typeof import("node:crypto"),
  };
}

export function cacheRoot(): string {
  const { os, path } = desktop();
  const home = os.homedir();
  if (!path.isAbsolute(home)) throw Error("用户主目录无效");
  return path.join(home, ".xpkm", "drawio");
}

export function archiveTarget(name: string): string | null {
  if (name === prefix + "LICENSE" || name === prefix + "NOTICE") return name.slice(prefix.length);
  if (!name.startsWith(web) || name.endsWith("/")) return null;
  const rel = name.slice(web.length);
  if (rel.split("/").some(p => !p || /^\..*|[. ]$|[\\:%?#\x00-\x1f]|^(?:aux|nul|prn|con|com\d|lpt\d)(?:\.|$)/i.test(p))) {
    throw Error("Draw.io 资源路径不安全");
  }
  return "webapp/" + rel;
}

async function versionDir(root: string, create: boolean): Promise<string> {
  const { fs, path } = desktop();
  if (!path.isAbsolute(root)) throw Error("本机缓存路径无效");
  const version = path.join(root, DRAWIO_VERSION);
  for (const dir of [path.dirname(root), root, version]) {
    if (create) await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(dir)).isDirectory()) throw Error("不允许在链接目录中安装 Draw.io");
  }
  return fs.realpath(version);
}

async function validTree(dir: string): Promise<boolean> {
  const { fs, path, crypto } = desktop();
  const files: string[] = [];
  async function collect(rel: string) {
    const sub = path.join(dir, rel);
    if (!(await fs.lstat(sub)).isDirectory()) throw Error("Draw.io 缓存含有链接目录");
    for (const item of await fs.readdir(sub, { withFileTypes: true })) {
      const name = rel + item.name;
      if (item.isDirectory()) await collect(name + "/");
      else if (item.isFile()) files.push(name);
      else throw Error("Draw.io 缓存含有非常规文件");
    }
  }
  await collect("");
  if (!files.includes("webapp/index.html") || !files.includes("webapp/js/app.min.js")) return false;
  files.sort();
  // Canonical tree digest: SHA-256 of "file SHA-256  relative/path\n", sorted
  // by relative path. Bound concurrent reads on small machines.
  const tree = crypto.createHash("sha256");
  for (let i = 0; i < files.length; i += 12) {
    const lines = await Promise.all(files.slice(i, i + 12).map(async name => {
      const file = path.join(dir, name);
      const info = await fs.lstat(file);
      if (!info.isFile() || info.nlink !== 1 || info.size > 32 * 1024 * 1024) throw Error("Draw.io 资源无效");
      const digest = crypto.createHash("sha256").update(await fs.readFile(file)).digest("hex");
      return digest + "  " + name + "\n";
    }));
    tree.update(lines.join(""));
  }
  return tree.digest("hex") === TREE_SHA256;
}

export async function installedWebapp(root = cacheRoot()): Promise<string | null> {
  const { fs, path } = desktop();
  try {
    const version = await versionDir(root, false);
    const pointer = path.join(version, "current");
    const stat = await fs.lstat(pointer);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64) return null;
    const name = await fs.readFile(pointer, "utf8");
    if (!/^site-[A-Za-z0-9]{6}$/.test(name)) return null;
    const dir = path.join(version, name);
    return await validTree(dir) ? path.join(dir, "webapp") : null;
  } catch { return null; }
}

type Progress = (done: number, total: number) => void;

async function unpack(bytes: Uint8Array, dir: string, progress?: Progress) {
  const { fs, path } = desktop();
  const queue: { file: string; chunks: Uint8Array[] }[] = [];
  const zip = new Unzip(entry => {
    const name = archiveTarget(entry.name);
    if (!name) return;
    const chunks: Uint8Array[] = [];
    entry.ondata = (error, data, final) => {
      if (error) throw error;
      chunks.push(data);
      if (final) queue.push({ file: path.join(dir, name), chunks });
    };
    entry.start();
  });
  zip.register(UnzipInflate);
  // Feed bounded chunks and yield between batches without requiring web workers
  // or a CSP exception. Only regular, newly created files can be written.
  const step = 128 * 1024;
  for (let i = 0; i < bytes.length; i += step) {
    const end = Math.min(i + step, bytes.length);
    zip.push(bytes.subarray(i, end), end === bytes.length);
    while (queue.length) {
      await Promise.all(queue.splice(0, 12).map(async ({ file, chunks }) => {
        await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
        await fs.writeFile(file, chunks, { flag: "wx", mode: 0o600 });
      }));
    }
    progress?.(end, bytes.length);
    if (i % (4 * step) === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
}

// Obsidian windows run in separate processes. Serialize the check and the
// entire unpack, so two vaults installing from scratch publish only one site.
async function withInstallLock(version: string, install: () => Promise<string>) {
  const { fs, path } = desktop();
  const lock = path.join(version, ".installing");
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      await fs.mkdir(lock, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const state = await fs.lstat(lock).catch(() => null);
      if (state && !state.isDirectory()) throw Error("Draw.io 安装锁无效");
      // A crashed renderer may leave an empty lock. Never recurse into it.
      if (state && Date.now() - state.mtimeMs > 900_000) await fs.rmdir(lock).catch(() => {});
      if (Date.now() >= deadline) throw Error("其他窗口正在安装 Draw.io，请稍后重试");
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  try { return await install(); }
  finally { await fs.rmdir(lock).catch(() => {}); }
}

export async function installWebapp(bytes: Uint8Array, progress?: Progress, root = cacheRoot()): Promise<string> {
  const { crypto } = desktop();
  if (bytes.length > 80 * 1024 * 1024) throw Error("请选择对应版本的 Draw.io 下载包");
  // Work with a private copy across all awaits, including progress callbacks.
  const copy = new Uint8Array(bytes);
  const digest = await crypto.webcrypto.subtle.digest("SHA-256", copy);
  const hex = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
  if (hex !== DRAWIO_SHA256) throw Error("Draw.io 下载包校验失败");
  const version = await versionDir(root, true);
  return withInstallLock(version, async () => {
    const existing = await installedWebapp(root);
    if (existing) { progress?.(copy.length, copy.length); return existing; }
    return publishSite(version, copy, progress);
  });
}

async function publishSite(version: string, copy: Uint8Array, progress?: Progress) {
  const { fs, path } = desktop();
  const dir = await fs.mkdtemp(path.join(version, "site-"));
  const name = path.basename(dir);
  const temp = path.join(dir, "pointer.tmp");
  try {
    await unpack(copy, dir, progress);
    if (!await validTree(dir)) throw Error("Draw.io 解压结果不完整");
    // Commit a small pointer in one rename. Another window can continue to
    // serve the previous generation, even during a repair or concurrent install.
    await fs.writeFile(temp, name, { flag: "wx", mode: 0o600 });
    await fs.rename(temp, path.join(version, "current"));
    return path.join(dir, "webapp");
  } catch (error) {
    if (path.dirname(dir) === version && /^site-[A-Za-z0-9]{6}$/.test(name)
        && await fs.realpath(dir).catch(() => "") === dir) {
      await fs.rm(dir, { force: true, recursive: true }).catch(() => {});
    }
    throw error;
  }
}
