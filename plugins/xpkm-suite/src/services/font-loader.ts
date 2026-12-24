import type { WorkspaceBgPreset } from "../types.ts";

export const VAULT_FONT_STYLE_ID = "xpkm-vault-fonts";
export const WORKSPACE_BG_CUSTOM_VAR = "--xpkm-custom-bg-image";
export const WORKSPACE_BG_MASTER_CLASS = "xpkm-bg-art";
export const WORKSPACE_BG_CLASSES = [
  "xpkm-bg-waves",
  "xpkm-bg-waves-anim",
  "xpkm-bg-mountain",
  "xpkm-bg-custom",
  "xpkm-bg-none",
] as const;
const ALL_MANAGED_BG_TOKENS = [WORKSPACE_BG_MASTER_CLASS, ...WORKSPACE_BG_CLASSES] as const;

export interface VaultFontSpec {
  readonly family: string;
  readonly fileName: string;
  readonly weight: string;
  readonly style: "normal" | "italic";
  readonly locals: readonly string[];
  readonly sizeAdjust?: string;
}

const F_PR = "0xProto Nerd Font Mono";
const F_GS = "GenSenMaruGothic TW TTF";
const S_PR = "0xProtoNerdFontMono";
const S_GS = "GenSenMaruGothicTW";

export const VAULT_FONT_SPECS: readonly VaultFontSpec[] = (
  [
    [F_PR, `${S_PR}-Regular`, "400", "normal", [F_PR], "91%"],
    [F_PR, `${S_PR}-Bold`, "700", "normal", [`${F_PR} Bold`], "91%"],
    [F_PR, `${S_PR}-Italic`, "400", "italic", [`${F_PR} Italic`], "91%"],
    [F_GS, `${S_GS}-Regular`, "400", "normal", [`${F_GS} Regular`, F_GS], undefined],
    [F_GS, `${S_GS}-Medium`, "500 600", "normal", [`${F_GS} Medium`], undefined],
    [F_GS, `${S_GS}-Bold`, "700 800", "normal", [`${F_GS} Bold`], undefined],
  ] as const
).map(([family, stem, weight, style, locals, sizeAdjust]) => ({
  family,
  fileName: `${stem}.woff2`,
  weight,
  style,
  locals,
  ...(sizeAdjust ? { sizeAdjust } : {}),
}));

export interface ResolvedVaultFont {
  readonly spec: VaultFontSpec;
  readonly resourceUrl: string;
}

export interface VaultFontAdapter {
  exists(normalizedPath: string): Promise<boolean>;
  getResourcePath(normalizedPath: string): string;
  getBasePath?(): string;
  mkdir?(normalizedPath: string): Promise<void>;
  writeBinary?(normalizedPath: string, data: ArrayBuffer): Promise<void>;
}

export interface FontStyleElementLike {
  id: string;
  textContent: string | null;
  remove(): void;
}

export interface BodyElementLike {
  classList: {
    add(...tokens: string[]): void;
    remove(...tokens: string[]): void;
    contains?(token: string): boolean;
  };
  style: {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): void;
    getPropertyValue?(name: string): string;
  };
}

export interface FontStyleDocumentLike {
  head: { appendChild(el: FontStyleElementLike): unknown } | null;
  body?: BodyElementLike | null;
  getElementById(id: string): FontStyleElementLike | null;
  createElement(tagName: "style"): FontStyleElementLike;
}

const ALLOWED_BG_EXTS = new Set("png,jpg,jpeg,webp,gif,svg,avif,bmp".split(","));

/**
 * Escapes quotes, backslashes, angle brackets, and ASCII control characters per CSS Syntax Level 3
 * so vault paths / custom configDirs can never break out of `url("...")`, `'...'`, or `<style>` blocks.
 */
export function escapeCssString(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    const code = value.charCodeAt(i);
    if (ch === "\\") out += "\\\\";
    else if (ch === '"') out += '\\"';
    else if (ch === "'") out += "\\'";
    else if (ch === "<") out += "\\3c ";
    else if (ch === ">") out += "\\3e ";
    else if (code <= 0x1f || code === 0x7f) out += `\\${code.toString(16)} `;
    else out += ch;
  }
  return out;
}

function normalizeConfigDir(configDir: string): string {
  const normDir = configDir.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (
    !normDir ||
    /[\u0000-\u001f\u007f]/.test(normDir) ||
    normDir.split("/").some((seg) => !seg || seg === "." || seg === "..")
  ) {
    throw new Error(`Invalid vault configDir: ${configDir}`);
  }
  return normDir;
}

/**
 * Resolves `<vaultConfigDir>/fonts/<fileName>` strictly from `vault.configDir` without hardcoding,
 * rejecting empty values, control characters, or path traversal segments.
 */
export function resolveVaultFontPath(configDir: string, fileName: string): string {
  const normDir = normalizeConfigDir(configDir);
  const normFile = fileName.trim().replace(/\\/g, "/");
  if (!normFile || normFile.includes("/") || normFile === "." || normFile === "..") {
    throw new Error(`Invalid font fileName: ${fileName}`);
  }
  return `${normDir}/fonts/${normFile}`;
}

export function sanitizeBgFileName(rawName: string): string {
  const baseName = rawName.trim().replace(/\\/g, "/").split("/").pop() ?? "";
  const dotIdx = baseName.lastIndexOf(".");
  const rawStem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
  const rawExt = dotIdx > 0 ? baseName.slice(dotIdx + 1).toLowerCase() : "";
  const ext = ALLOWED_BG_EXTS.has(rawExt) ? rawExt : "png";
  const safeStem = rawStem
    .replace(/[^A-Za-z0-9._\-\u4e00-\u9fff]+/g, "-")
    .replace(/\.{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return `${safeStem || "wallpaper"}.${ext}`;
}

export function resolveVaultBgPath(configDir: string, rawPathOrName: string): string {
  const normDir = normalizeConfigDir(configDir);
  const normInput = rawPathOrName.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normInput || /[\u0000-\u001f\u007f]/.test(normInput) || normInput.split("/").includes("..")) {
    throw new Error(`Invalid background image path: ${rawPathOrName}`);
  }
  const stripped = normInput.startsWith(`${normDir}/`)
    ? normInput.slice(normDir.length + 1)
    : normInput;
  const filePart = stripped.startsWith("backgrounds/")
    ? stripped.slice("backgrounds/".length)
    : stripped;
  if (!filePart || filePart.includes("/") || filePart === "." || filePart === "..") {
    throw new Error(`Invalid background fileName: ${rawPathOrName}`);
  }
  return `${normDir}/backgrounds/${filePart}`;
}

export function buildVaultFontFaceCss(
  fonts: readonly ResolvedVaultFont[],
  options?: { includeLocal?: boolean },
): string {
  if (fonts.length === 0) return "";
  const useLocal = options?.includeLocal !== false;
  return fonts
    .map(({ spec, resourceUrl }) => {
      const localSrc = useLocal
        ? spec.locals.map((name) => `local('${escapeCssString(name)}')`).join(", ")
        : "";
      const urlSrc = `url("${escapeCssString(resourceUrl)}") format("woff2")`;
      const lines = [
        "@font-face {",
        `  font-family: '${escapeCssString(spec.family)}';`,
        `  font-style: ${spec.style};`,
        `  font-weight: ${spec.weight};`,
        "  font-display: swap;",
      ];
      if (spec.sizeAdjust) lines.push(`  size-adjust: ${spec.sizeAdjust};`);
      lines.push(`  src: ${localSrc ? `${localSrc}, ${urlSrc}` : urlSrc};`, "}");
      return lines.join("\n");
    })
    .join("\n\n");
}

function loadNodeFsPath(): {
  fs: typeof import("node:fs");
  path: typeof import("node:path");
} {
  if (typeof require === "function") {
    return {
      fs: require("node:fs") as typeof import("node:fs"),
      path: require("node:path") as typeof import("node:path"),
    };
  }
  const getBuiltin = (
    globalThis as unknown as {
      process?: { getBuiltinModule?: (id: string) => unknown };
    }
  ).process?.getBuiltinModule;
  if (typeof getBuiltin === "function") {
    const fs = getBuiltin("node:fs") as typeof import("node:fs") | undefined;
    const path = getBuiltin("node:path") as typeof import("node:path") | undefined;
    if (fs && path) return { fs, path };
  }
  throw new Error("Filesystem realpath verification unavailable");
}

const realVaultPathCache = new Map<string, string>();

export function clearRealpathBoundaryCache(): void {
  realVaultPathCache.clear();
}

export function assertVaultRealpathBoundary(
  basePath: string,
  relPath: string,
  isPathBlocked?: (rel: string) => boolean,
): void {
  const normRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normRel || normRel.split("/").some((s) => !s || s === "." || s === "..")) {
    throw new Error(`Unsafe vault target path: ${relPath}`);
  }
  if (isPathBlocked?.(normRel)) {
    throw new Error(`Target path is protected by blocked_paths: ${normRel}`);
  }
  const { fs, path } = loadNodeFsPath();
  let realVault = realVaultPathCache.get(basePath);
  if (!realVault) {
    realVault = fs.realpathSync(basePath);
    realVaultPathCache.set(basePath, realVault);
  }
  const fullTarget = path.resolve(basePath, normRel);

  if (fs.existsSync(fullTarget) && fs.lstatSync(fullTarget).isSymbolicLink()) {
    throw new Error(`Refusing symlink background target: ${normRel}`);
  }

  let cur = fullTarget;
  const tail: string[] = [];
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  if (!fs.existsSync(cur)) {
    throw new Error(`Vault base path does not exist: ${basePath}`);
  }

  const realTarget = path.join(fs.realpathSync(cur), ...tail);
  const relResolved = path.relative(realVault, realTarget);
  if (!relResolved || relResolved.startsWith("..") || path.isAbsolute(relResolved)) {
    throw new Error(`Target escapes vault realpath boundary: ${normRel}`);
  }
  const normResolved = relResolved.replace(/\\/g, "/");
  if (isPathBlocked?.(normResolved)) {
    throw new Error(`Resolved target is protected by blocked_paths: ${normResolved}`);
  }
}

export class VaultFontLoader {
  #ad: VaultFontAdapter;
  #cfg: () => string;
  #blk?: (relPath: string) => boolean;
  #doc?: FontStyleDocumentLike;
  #gen = 0;
  #bgGen = 0;
  #bgOver = false;
  #extBg: string[] = [];
  #appBg: string[] = [];
  #bgVar = false;
  #dead = false;

  constructor(opts: {
    adapter: VaultFontAdapter;
    getConfigDir: () => string;
    isPathBlocked?: (relPath: string) => boolean;
    doc?: FontStyleDocumentLike;
  }) {
    this.#ad = opts.adapter;
    this.#cfg = opts.getConfigDir;
    this.#blk = opts.isPathBlocked;
    this.#doc =
      opts.doc ??
      (typeof document !== "undefined" ? (document as unknown as FontStyleDocumentLike) : undefined);
  }

  async sync(enabled: boolean): Promise<number> {
    const seq = ++this.#gen;
    if (!enabled || this.#dead || !this.#doc?.head) {
      this.#rm();
      return 0;
    }

    let entries: { spec: VaultFontSpec; relPath: string }[];
    try {
      const dir = this.#cfg();
      entries = VAULT_FONT_SPECS.map((spec) => ({
        spec,
        relPath: resolveVaultFontPath(dir, spec.fileName),
      }));
    } catch {
      this.#rm();
      return 0;
    }

    const checks = await Promise.all(
      entries.map(async (e) => ({
        ...e,
        ok: await this.#ad.exists(e.relPath).catch(() => false),
      })),
    );
    if (this.#dead || seq !== this.#gen || !this.#doc?.head) return 0;

    const resolved: ResolvedVaultFont[] = [];
    for (const item of checks) {
      if (!item.ok) continue;
      try {
        const resourceUrl = this.#ad.getResourcePath(item.relPath);
        if (resourceUrl && resourceUrl.trim()) {
          resolved.push({ spec: item.spec, resourceUrl: resourceUrl.trim() });
        }
      } catch {
        // Skip unreadable resource URL without blocking remaining fonts
      }
    }

    if (resolved.length === 0) {
      this.#rm();
      return 0;
    }

    const css = buildVaultFontFaceCss(resolved);
    let el = this.#doc.getElementById(VAULT_FONT_STYLE_ID);
    if (!el) {
      el = this.#doc.createElement("style");
      el.id = VAULT_FONT_STYLE_ID;
      this.#doc.head.appendChild(el);
    }
    el.textContent = css;
    return resolved.length;
  }

  #guardWrite(relPath: string): void {
    if (this.#blk?.(relPath)) {
      throw new Error(`Target path is protected by blocked_paths: ${relPath}`);
    }
    const basePath = typeof this.#ad.getBasePath === "function" ? this.#ad.getBasePath() : null;
    if (basePath) {
      assertVaultRealpathBoundary(basePath, relPath, this.#blk);
    }
  }

  #syncExt(body: BodyElementLike): void {
    if (!this.#bgOver || typeof body.classList.contains !== "function") return;
    if (this.#appBg.length > 0) {
      const removedExternally = new Set(
        this.#appBg.filter((t) => !body.classList.contains!(t)),
      );
      if (removedExternally.size > 0) {
        this.#extBg = this.#extBg.filter((t) => !removedExternally.has(t));
      }
    }
    const externalNewPresets = WORKSPACE_BG_CLASSES.filter(
      (t) => !this.#appBg.includes(t) && body.classList.contains!(t),
    );
    if (externalNewPresets.length > 0) {
      this.#extBg = [
        ...(this.#extBg.includes(WORKSPACE_BG_MASTER_CLASS) ||
        body.classList.contains(WORKSPACE_BG_MASTER_CLASS)
          ? [WORKSPACE_BG_MASTER_CLASS]
          : []),
        ...externalNewPresets,
      ];
    }
  }

  async importBackgroundImage(rawFileName: string, data: ArrayBuffer): Promise<string> {
    if (typeof this.#ad.writeBinary !== "function") {
      throw new Error("Vault adapter does not support binary writes");
    }
    const normDir = normalizeConfigDir(this.#cfg());
    const bgFolder = `${normDir}/backgrounds`;
    const safeName = sanitizeBgFileName(rawFileName);
    const fullRel = `${bgFolder}/${safeName}`;

    this.#guardWrite(bgFolder);
    if (!(await this.#ad.exists(bgFolder).catch(() => false)) && typeof this.#ad.mkdir === "function") {
      await this.#ad.mkdir(bgFolder);
    }
    this.#guardWrite(fullRel);
    await this.#ad.writeBinary(fullRel, data);
    return `backgrounds/${safeName}`;
  }

  async syncBackground(preset: WorkspaceBgPreset, customPath: string): Promise<boolean> {
    const seq = ++this.#bgGen;
    const body = this.#doc?.body;
    if (this.#dead || !body) return false;

    if (preset === "default") {
      this.clearBackground();
      return true;
    }

    let resolvedCssUrl: string | null = null;
    if (preset === "xpkm-bg-custom") {
      const trimmed = customPath.trim();
      if (trimmed) {
        if (/^(?:https?|app|capacitor|file):\/\//i.test(trimmed)) {
          resolvedCssUrl = `url("${escapeCssString(trimmed)}")`;
        } else {
          try {
            const relBg = resolveVaultBgPath(this.#cfg(), trimmed);
            this.#guardWrite(relBg);
            const exists = await this.#ad.exists(relBg).catch(() => false);
            if (this.#dead || seq !== this.#bgGen || !this.#doc?.body) return false;
            if (exists) {
              const resUrl = this.#ad.getResourcePath(relBg)?.trim();
              if (resUrl) resolvedCssUrl = `url("${escapeCssString(resUrl)}")`;
            }
          } catch {
            resolvedCssUrl = null;
          }
        }
      }
    }

    if (this.#dead || seq !== this.#bgGen || !this.#doc?.body) return false;

    const hasStyleSettings =
      typeof body.classList.contains === "function" &&
      body.classList.contains("css-settings-manager");

    if (!this.#bgOver) {
      this.#extBg =
        hasStyleSettings && typeof body.classList.contains === "function"
          ? ALL_MANAGED_BG_TOKENS.filter((t) => body.classList.contains!(t))
          : [];
      this.#bgOver = true;
    } else {
      this.#syncExt(body);
    }

    const nextTokens =
      preset === "xpkm-bg-none" ? ["xpkm-bg-none"] : [WORKSPACE_BG_MASTER_CLASS, preset];

    if (hasStyleSettings) {
      body.classList.remove(...ALL_MANAGED_BG_TOKENS);
    } else if (this.#appBg.length > 0) {
      body.classList.remove(...this.#appBg);
    }
    body.classList.add(...nextTokens);
    this.#appBg = nextTokens;

    if (preset === "xpkm-bg-custom" && resolvedCssUrl) {
      body.style.setProperty(WORKSPACE_BG_CUSTOM_VAR, resolvedCssUrl);
      this.#bgVar = true;
    } else if (this.#bgVar) {
      body.style.removeProperty(WORKSPACE_BG_CUSTOM_VAR);
      this.#bgVar = false;
    }
    return true;
  }

  clearBackground(): void {
    this.#bgGen++;
    const body = this.#doc?.body;
    if (!body) return;
    if (this.#bgOver) {
      this.#syncExt(body);
      const hasStyleSettings =
        typeof body.classList.contains === "function" &&
        body.classList.contains("css-settings-manager");
      if (this.#appBg.length > 0) {
        body.classList.remove(...this.#appBg);
      }
      if (hasStyleSettings && this.#extBg.length > 0) {
        body.classList.add(...this.#extBg);
      }
      this.#appBg = [];
      this.#extBg = [];
      this.#bgOver = false;
    }
    if (this.#bgVar) {
      body.style.removeProperty(WORKSPACE_BG_CUSTOM_VAR);
      this.#bgVar = false;
    }
  }

  unmount(): void {
    this.#gen++;
    this.#rm();
  }

  dispose(): void {
    this.#dead = true;
    this.unmount();
    this.clearBackground();
  }

  #rm(): void {
    this.#doc?.getElementById(VAULT_FONT_STYLE_ID)?.remove();
  }
}
