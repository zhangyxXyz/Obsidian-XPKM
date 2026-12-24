import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  VAULT_FONT_SPECS,
  VAULT_FONT_STYLE_ID,
  WORKSPACE_BG_CLASSES,
  WORKSPACE_BG_CUSTOM_VAR,
  VaultFontLoader,
  assertVaultRealpathBoundary,
  buildVaultFontFaceCss,
  escapeCssString,
  resolveVaultBgPath,
  resolveVaultFontPath,
  sanitizeBgFileName,
  type BodyElementLike,
  type FontStyleDocumentLike,
  type FontStyleElementLike,
} from "../src/services/font-loader.ts";

function createMockDocument() {
  const headChildren: FontStyleElementLike[] = [];
  const bodyClasses = new Set<string>();
  const bodyProps = new Map<string, string>();
  const body: BodyElementLike = {
    classList: {
      add(...tokens: string[]) {
        for (const t of tokens) if (t) bodyClasses.add(t);
      },
      remove(...tokens: string[]) {
        for (const t of tokens) bodyClasses.delete(t);
      },
      contains(token: string) {
        return bodyClasses.has(token);
      },
    },
    style: {
      setProperty(name: string, value: string) {
        bodyProps.set(name, value);
      },
      removeProperty(name: string) {
        bodyProps.delete(name);
      },
      getPropertyValue(name: string) {
        return bodyProps.get(name) ?? "";
      },
    },
  };
  const doc: FontStyleDocumentLike & {
    headChildren: FontStyleElementLike[];
    bodyClasses: Set<string>;
    bodyProps: Map<string, string>;
  } = {
    headChildren,
    bodyClasses,
    bodyProps,
    body,
    head: {
      appendChild(el: FontStyleElementLike) {
        if (!headChildren.includes(el)) headChildren.push(el);
        return el;
      },
    },
    getElementById(id: string) {
      return headChildren.find((el) => el.id === id) ?? null;
    },
    createElement(_tagName: "style"): FontStyleElementLike {
      const el: FontStyleElementLike = {
        id: "",
        textContent: "",
        remove() {
          const idx = headChildren.indexOf(el);
          if (idx >= 0) headChildren.splice(idx, 1);
        },
      };
      return el;
    },
  };
  return doc;
}

test("buildVaultFontFaceCss generates exact @font-face rules for all 6 bundled open-source fonts", () => {
  assert.equal(VAULT_FONT_SPECS.length, 6);

  const resolved = VAULT_FONT_SPECS.map((spec) => ({
    spec,
    resourceUrl: `app://local/vault/.obsidian/fonts/${spec.fileName}?1734912000`,
  }));
  const css = buildVaultFontFaceCss(resolved);

  assert.equal((css.match(/@font-face\s*\{/g) ?? []).length, 6);
  assert.equal((css.match(/size-adjust:\s*91%;/g) ?? []).length, 3);
  assert.match(
    css,
    /font-family: '0xProto Nerd Font Mono';\s+font-style: normal;\s+font-weight: 400;\s+font-display: swap;\s+size-adjust: 91%;\s+src: local\('0xProto Nerd Font Mono'\), url\("app:\/\/local\/vault\/\.obsidian\/fonts\/0xProtoNerdFontMono-Regular\.woff2\?1734912000"\) format\("woff2"\);/,
  );
  assert.match(
    css,
    /font-family: '0xProto Nerd Font Mono';\s+font-style: italic;\s+font-weight: 400;\s+font-display: swap;\s+size-adjust: 91%;\s+src: local\('0xProto Nerd Font Mono Italic'\), url\("app:\/\/local\/vault\/\.obsidian\/fonts\/0xProtoNerdFontMono-Italic\.woff2\?1734912000"\) format\("woff2"\);/,
  );
  assert.match(
    css,
    /font-family: '0xProto Nerd Font Mono';\s+font-style: normal;\s+font-weight: 700;\s+font-display: swap;\s+size-adjust: 91%;\s+src: local\('0xProto Nerd Font Mono Bold'\), url\("app:\/\/local\/vault\/\.obsidian\/fonts\/0xProtoNerdFontMono-Bold\.woff2\?1734912000"\) format\("woff2"\);/,
  );
  assert.match(
    css,
    /font-family: 'GenSenMaruGothic TW TTF';\s+font-style: normal;\s+font-weight: 400;\s+font-display: swap;\s+src: local\('GenSenMaruGothic TW TTF Regular'\), local\('GenSenMaruGothic TW TTF'\), url\("app:\/\/local\/vault\/\.obsidian\/fonts\/GenSenMaruGothicTW-Regular\.woff2\?1734912000"\) format\("woff2"\);/,
  );
  assert.match(css, /font-weight: 500 600;/);
  assert.match(css, /font-weight: 700 800;/);

  const noLocalCss = buildVaultFontFaceCss([resolved[0]], { includeLocal: false });
  assert.doesNotMatch(noLocalCss, /local\(/);
  assert.match(noLocalCss, /src: url\("app:\/\/local\/vault\/\.obsidian\/fonts\/0xProtoNerdFontMono-Regular\.woff2\?1734912000"\) format\("woff2"\);/);
});

test("resolveVaultFontPath and escapeCssString handle custom configDir normalization and CSS injection attempts", () => {
  assert.equal(
    resolveVaultFontPath(".obsidian-mobile", "0xProtoNerdFontMono-Regular.woff2"),
    ".obsidian-mobile/fonts/0xProtoNerdFontMono-Regular.woff2",
  );
  assert.equal(
    resolveVaultFontPath("\\custom\\cfg-dir\\", "0xProtoNerdFontMono-Bold.woff2"),
    "custom/cfg-dir/fonts/0xProtoNerdFontMono-Bold.woff2",
  );

  assert.throws(() => resolveVaultFontPath("", "0xProtoNerdFontMono-Regular.woff2"), /Invalid vault configDir/);
  assert.throws(() => resolveVaultFontPath("../escape", "0xProtoNerdFontMono-Regular.woff2"), /Invalid vault configDir/);
  assert.throws(() => resolveVaultFontPath(".obsidian/../../etc", "0xProtoNerdFontMono-Regular.woff2"), /Invalid vault configDir/);
  assert.throws(() => resolveVaultFontPath(".obsidian", "../evil.woff2"), /Invalid font fileName/);

  const hostileUrl = 'app://local/F:\\My "Vault"\n</style><script>alert(1)</script>/.obsidian-dev/fonts/0xProtoNerdFontMono-Regular.woff2';
  const escaped = escapeCssString(hostileUrl);
  assert.ok(!escaped.includes('"') || escaped.includes('\\"'));
  assert.ok(!escaped.includes("\n"));
  assert.ok(!escaped.includes("</style>"));

  const css = buildVaultFontFaceCss([{ spec: VAULT_FONT_SPECS[0], resourceUrl: hostileUrl }]);
  assert.doesNotMatch(css, /<\/style>/i);
  assert.equal((css.match(/@font-face/g) ?? []).length, 1);
});

test("VaultFontLoader mounts, updates in-place, and removes #xpkm-vault-fonts cleanly on disable, dispose, and in-flight races", async () => {
  const doc = createMockDocument();
  let configDir = ".obsidian-custom";
  const presentFiles = new Set([
    ".obsidian-custom/fonts/0xProtoNerdFontMono-Regular.woff2",
    ".obsidian-custom/fonts/GenSenMaruGothicTW-Regular.woff2",
  ]);

  let gateResolve: () => void = () => undefined;
  let gatePromise: Promise<void> | null = null;

  const loader = new VaultFontLoader({
    getConfigDir: () => configDir,
    doc,
    adapter: {
      async exists(relPath: string) {
        if (gatePromise) {
          await gatePromise;
        }
        return presentFiles.has(relPath);
      },
      getResourcePath(relPath: string) {
        return `capacitor://localhost/_capacitor_file_/vault/${relPath}`;
      },
    },
  });

  // 1. Mounts only existing font files under dynamic configDir
  const count = await loader.sync(true);
  assert.equal(count, 2);
  assert.equal(doc.headChildren.length, 1);
  const styleEl = doc.getElementById(VAULT_FONT_STYLE_ID);
  assert.ok(styleEl);
  assert.match(styleEl.textContent ?? "", /\.obsidian-custom\/fonts\/0xProtoNerdFontMono-Regular\.woff2/);
  assert.match(styleEl.textContent ?? "", /\.obsidian-custom\/fonts\/GenSenMaruGothicTW-Regular\.woff2/);
  assert.doesNotMatch(styleEl.textContent ?? "", /0xProtoNerdFontMono-Bold/);

  // 2. Re-sync reuses existing <style id="xpkm-vault-fonts"> without duplicates
  presentFiles.add(".obsidian-custom/fonts/0xProtoNerdFontMono-Bold.woff2");
  const count2 = await loader.sync(true);
  assert.equal(count2, 3);
  assert.equal(doc.headChildren.length, 1);
  assert.strictEqual(doc.getElementById(VAULT_FONT_STYLE_ID), styleEl);

  // 3. Disabling setting immediately removes <style id="xpkm-vault-fonts">
  const countOff = await loader.sync(false);
  assert.equal(countOff, 0);
  assert.equal(doc.getElementById(VAULT_FONT_STYLE_ID), null);
  assert.equal(doc.headChildren.length, 0);

  // 4. In-flight sync(true) aborted by dispose() (onunload) never re-injects style tag
  gatePromise = new Promise<void>((r) => {
    gateResolve = r;
  });
  const inflight = loader.sync(true);
  await Promise.resolve();
  loader.dispose();
  assert.equal(doc.getElementById(VAULT_FONT_STYLE_ID), null);
  gateResolve?.();
  const countAborted = await inflight;
  assert.equal(countAborted, 0);
  assert.equal(doc.getElementById(VAULT_FONT_STYLE_ID), null);
});

test("VaultFontLoader imports local background images and manages Style Settings-compatible positive classes", async () => {
  assert.equal(sanitizeBgFileName('../../My "Wave" 壁纸!.JPG'), "My-Wave-壁纸.jpg");
  assert.equal(
    resolveVaultBgPath(".obsidian-mobile", "backgrounds/aurora.webp"),
    ".obsidian-mobile/backgrounds/aurora.webp",
  );
  assert.throws(() => resolveVaultBgPath(".obsidian", "../secret.png"), /Invalid background/);
  assert.ok(!WORKSPACE_BG_CLASSES.some((c) => c.includes("xpkm-off-")));

  const doc = createMockDocument();
  // Simulate obsidian-style-settings having pre-populated .css-settings-manager + .xpkm-bg-art + .xpkm-bg-waves
  doc.body!.classList.add("css-settings-manager", "xpkm-bg-art", "xpkm-bg-waves");

  const storedFiles = new Map<string, number>();
  const createdDirs: string[] = [];

  const loader = new VaultFontLoader({
    getConfigDir: () => ".obsidian",
    doc,
    adapter: {
      async exists(relPath: string) {
        return storedFiles.has(relPath) || createdDirs.includes(relPath);
      },
      async mkdir(relPath: string) {
        createdDirs.push(relPath);
      },
      async writeBinary(relPath: string, data: ArrayBuffer) {
        storedFiles.set(relPath, data.byteLength);
      },
      getResourcePath(relPath: string) {
        return `app://local/vault/${relPath}?1734912999`;
      },
    },
  });

  // 1. Import local background image into <configDir>/backgrounds/<safeName>
  const relSaved = await loader.importBackgroundImage("Aurora Night (4K).webp", new Uint8Array(128).buffer);
  assert.equal(relSaved, "backgrounds/Aurora-Night-4K.webp");
  assert.deepEqual(createdDirs, [".obsidian/backgrounds"]);
  assert.equal(storedFiles.get(".obsidian/backgrounds/Aurora-Night-4K.webp"), 128);

  // 2. Apply custom background: activates xpkm-bg-art + xpkm-bg-custom and sets --xpkm-custom-bg-image
  await loader.syncBackground("xpkm-bg-custom", relSaved);
  assert.equal(doc.bodyClasses.has("xpkm-bg-art"), true);
  assert.equal(doc.bodyClasses.has("xpkm-bg-custom"), true);
  assert.equal(doc.bodyClasses.has("xpkm-bg-waves"), false);
  assert.equal(
    doc.bodyProps.get(WORKSPACE_BG_CUSTOM_VAR),
    'url("app://local/vault/.obsidian/backgrounds/Aurora-Night-4K.webp?1734912999")',
  );

  // 3. Switching to xpkm-bg-none removes xpkm-bg-art (disabling background even with .css-settings-manager!)
  await loader.syncBackground("xpkm-bg-none", relSaved);
  assert.equal(doc.bodyClasses.has("xpkm-bg-art"), false);
  assert.equal(doc.bodyClasses.has("xpkm-bg-none"), true);
  assert.equal(doc.bodyProps.has(WORKSPACE_BG_CUSTOM_VAR), false);

  // 4. Resetting to "default" restores Style Settings' original xpkm-bg-art + xpkm-bg-waves classes
  await loader.syncBackground("default", "");
  assert.equal(doc.bodyClasses.has("xpkm-bg-art"), true);
  assert.equal(doc.bodyClasses.has("xpkm-bg-waves"), true);
  assert.equal(doc.bodyClasses.has("xpkm-bg-none"), false);

  // 5. Dispose() cleans up any active custom background class & CSS variable on plugin unload
  await loader.syncBackground("xpkm-bg-mountain", "");
  assert.equal(doc.bodyClasses.has("xpkm-bg-mountain"), true);
  loader.dispose();
  assert.equal(doc.bodyClasses.has("xpkm-bg-mountain"), false);
  assert.equal(doc.bodyClasses.has("xpkm-bg-waves"), true);
});

test("VaultFontLoader blocks junction/blocked_paths escape on importBackgroundImage and respects Style Settings turn-off", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xpkm-bg-boundary-"));
  const vaultDir = path.join(tmpRoot, "vault");
  const outsideDir = path.join(tmpRoot, "outside");
  fs.mkdirSync(path.join(vaultDir, ".obsidian"), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  try {
    // Valid inside-vault target passes
    assert.doesNotThrow(() =>
      assertVaultRealpathBoundary(vaultDir, ".obsidian/backgrounds/safe.png", (p) => p.startsWith("life")),
    );
    // Blocked path is rejected
    assert.throws(
      () => assertVaultRealpathBoundary(vaultDir, "life/secret.png", (p) => p.startsWith("life")),
      /blocked_paths/,
    );

    // Create directory junction (Windows-safe without elevation) pointing outside the vault
    const junctionBg = path.join(vaultDir, ".obsidian", "backgrounds");
    fs.symlinkSync(outsideDir, junctionBg, process.platform === "win32" ? "junction" : "dir");

    const doc = createMockDocument();
    const loader = new VaultFontLoader({
      getConfigDir: () => ".obsidian",
      doc,
      adapter: {
        getBasePath: () => vaultDir,
        async exists(relPath: string) {
          return fs.existsSync(path.join(vaultDir, relPath));
        },
        async writeBinary(relPath: string, data: ArrayBuffer) {
          fs.writeFileSync(path.join(vaultDir, relPath), Buffer.from(data));
        },
        getResourcePath(relPath: string) {
          return `app://local/${relPath}`;
        },
      },
    });

    await assert.rejects(
      () => loader.importBackgroundImage("escape.png", new Uint8Array([1, 2, 3]).buffer),
      /escapes vault realpath boundary|Refusing symlink/,
    );
    assert.equal(fs.existsSync(path.join(outsideDir, "escape.png")), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // Case A: When css-settings-manager is absent, clearBackground() removes ONLY classes added by VaultFontLoader
  const plainDoc = createMockDocument();
  plainDoc.body!.classList.add("xpkm-bg-waves");
  const plainLoader = new VaultFontLoader({
    getConfigDir: () => ".obsidian",
    doc: plainDoc,
    adapter: { async exists() { return false; }, getResourcePath(p) { return p; } },
  });
  await plainLoader.syncBackground("xpkm-bg-mountain", "");
  assert.equal(plainDoc.bodyClasses.has("xpkm-bg-mountain"), true);
  assert.equal(plainDoc.bodyClasses.has("xpkm-bg-waves"), true); // untouched when css-settings-manager is absent
  plainLoader.clearBackground();
  assert.equal(plainDoc.bodyClasses.has("xpkm-bg-mountain"), false);
  assert.equal(plainDoc.bodyClasses.has("xpkm-bg-art"), false);
  assert.equal(plainDoc.bodyClasses.has("xpkm-bg-waves"), true);

  // Case B: When Style Settings turns xpkm-bg-art OFF mid-session, clearBackground() never re-adds stale xpkm-bg-art
  const ssDoc = createMockDocument();
  ssDoc.body!.classList.add("css-settings-manager", "xpkm-bg-art", "xpkm-bg-waves");
  const ssLoader = new VaultFontLoader({
    getConfigDir: () => ".obsidian",
    doc: ssDoc,
    adapter: { async exists() { return false; }, getResourcePath(p) { return p; } },
  });
  await ssLoader.syncBackground("xpkm-bg-mountain", "");
  assert.equal(ssDoc.bodyClasses.has("xpkm-bg-art"), true);
  // Simulate user toggling xpkm-bg-art OFF inside Style Settings while mountain override is active
  ssDoc.body!.classList.remove("xpkm-bg-art");
  ssLoader.clearBackground();
  assert.equal(ssDoc.bodyClasses.has("xpkm-bg-art"), false, "Must not re-add stale xpkm-bg-art after Style Settings turned it off");
  assert.equal(ssDoc.bodyClasses.has("xpkm-bg-mountain"), false);
});
