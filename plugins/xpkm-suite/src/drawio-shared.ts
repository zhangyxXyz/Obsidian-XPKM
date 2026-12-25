import type { Socket } from "node:net";
import { serveDrawio } from "./drawio-server.ts";

type Client = { baseUrl: string; close(): void };
const wait = () => new Promise(resolve => setTimeout(resolve, 25));
const authError = () => Error("Draw.io 本机服务认证失败");

// A single bounded frame, including when IPC splits a write into several reads.
function frame(socket: Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    const closed = () => reject(authError());
    const receive = (chunk: Uint8Array) => {
      text += chunk.toString();
      if (text.length > 256 || /\n./s.test(text)) return socket.destroy();
      if (!text.endsWith("\n")) return;
      socket.off("data", receive);
      socket.off("close", closed);
      resolve(text.slice(0, -1));
    };
    socket.once("close", closed);
    socket.on("data", receive);
  });
}

/** Each editor leases a token on its own pipe, even in the owning renderer. */
export async function shareDrawio(webRoot: string, onLost: () => void): Promise<Client> {
  const load = typeof require === "function" ? require : process.getBuiltinModule;
  const net = load("node:net") as typeof import("node:net");
  const path = load("node:path") as typeof import("node:path");
  const crypto = load("node:crypto") as typeof import("node:crypto");
  const fs = load("node:fs/promises") as typeof import("node:fs/promises");
  const { Buffer } = load("node:buffer") as typeof import("node:buffer");
  const windows = process.platform === "win32";
  const dir = path.dirname(path.dirname(webRoot));
  if (!path.isAbsolute(webRoot) || !(await fs.lstat(dir)).isDirectory() ||
      !(await fs.lstat(path.dirname(webRoot))).isDirectory() || !(await fs.lstat(webRoot)).isDirectory()) {
    throw Error("Draw.io 资源目录无效");
  }

  // A per-user secret lives outside the verified site tree. Never send it, a
  // path, or any diagram to the service. A racing creator may still be writing.
  const keyFile = path.join(dir, ".session-key");
  try {
    await fs.writeFile(keyFile, crypto.randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  let stat = await fs.lstat(keyFile);
  for (let i = 0; i < 10 && stat.size < 32; i++) { await wait(); stat = await fs.lstat(keyFile); }
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== 32 || (!windows && (stat.mode & 0o077))) throw authError();
  const key = await fs.readFile(keyFile);
  const sign = (msg: string) => crypto.createHmac("sha256", key).update(msg).digest("hex");
  const verify = (msg: string, mac: string) => /^[a-f0-9]{64}$/.test(mac) &&
    crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(sign(msg)));
  const nonce = () => crypto.randomBytes(24).toString("hex");
  const name = "xpkm-drawio-" + sign("endpoint-v1").slice(0, 32);
  // Unix socket paths are limited to ~100 bytes, regardless of home path.
  const pipe = windows ? "\\\\.\\pipe\\" + name : "/tmp/" + name + ".sock";
  const guard = (socket: Socket) => {
    socket.on("error", () => socket.destroy());
    const timer = setTimeout(() => socket.destroy(), 5000);
    socket.once("close", () => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      socket.on("data", () => socket.destroy());
    };
  };

  async function becomeOwner() {
    const sockets = new Set<Socket>();
    let web: ReturnType<typeof serveDrawio> | undefined;
    let leases = 0;
    const stop = () => {
      if (!broker.listening) return;
      broker.close();
      for (const s of sockets) s.destroy();
      void web?.then(service => service.close(), () => {});
    };
    const broker = net.createServer(async socket => {
      sockets.add(socket);
      const ready = guard(socket);
      let session: Client | undefined;
      socket.once("close", () => {
        sockets.delete(socket);
        if (session) {
          session.close();
          if (--leases === 0) stop();
        }
      });
      try {
        const challenge = nonce();
        socket.write(challenge + "\n");
        const [client, mac] = (await frame(socket)).split(" ");
        const pair = challenge + client;
        if (!/^[a-f0-9]{48}$/.test(client) || !verify("lease:" + pair, mac)) return socket.destroy();
        const service = await (web ??= serveDrawio(webRoot));
        if (socket.destroyed || !broker.listening) return;
        session = service.addSession();
        leases++;
        ready();
        socket.write(session.baseUrl + " " + sign("url:" + pair + session.baseUrl) + "\n");
      } catch { socket.destroy(); }
    });
    await new Promise<void>((resolve, reject) => {
      broker.once("error", reject);
      broker.listen(pipe, resolve);
    });
    const startup = setTimeout(() => { if (!leases) stop(); }, 6000);
    broker.once("close", () => clearTimeout(startup));
  }

  async function lease(): Promise<Client> {
    const socket = net.connect(pipe);
    const ready = guard(socket);
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once("error", reject);
        socket.once("connect", resolve);
      });
      const challenge = await frame(socket);
      if (!/^[a-f0-9]{48}$/.test(challenge)) throw authError();
      const client = nonce();
      socket.write(client + " " + sign("lease:" + challenge + client) + "\n");
      const [baseUrl, mac] = (await frame(socket)).split(" ");
      if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/[a-f0-9]{48}\/$/.test(baseUrl)
          || !verify("url:" + challenge + client + baseUrl, mac)) throw authError();
      ready();
      let closed = false;
      socket.once("close", () => { if (!closed) onLost(); });
      return { baseUrl, close() { closed = true; socket.destroy(); } };
    } catch (error) {
      socket.destroy();
      throw error;
    }
  }

  for (let i = 0; i < 12; i++) {
    const previous = !windows && await fs.lstat(pipe).catch(() => null);
    try { return await lease(); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ECONNREFUSED") throw error;
      // An abrupt Unix process exit leaves a socket behind. Only remove the
      // same socket observed before the refused connection, never a file.
      if (code === "ECONNREFUSED" && previous && previous.isSocket()) {
        const current = await fs.lstat(pipe).catch(() => null);
        if (current?.isSocket() && current.ino === previous.ino && current.dev === previous.dev) {
          await fs.unlink(pipe).catch(() => {});
        }
      }
    }
    try { await becomeOwner(); }
    catch (error) {
      if (!["EADDRINUSE", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await wait();
    }
  }
  throw Error("无法连接 Draw.io 本机服务");
}
