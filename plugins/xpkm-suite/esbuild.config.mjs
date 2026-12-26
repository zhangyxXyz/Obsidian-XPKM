import esbuild from "esbuild";
import fs from "node:fs";
import process from "node:process";
import builtins from "node:module";
import { createHash } from "node:crypto";

const prod = process.argv[2] === "production";
// Includes the verified ZIP installer and shared editor service. Web assets stay outside the vault.
const MAX_BUNDLE_BYTES = 558000;

// Pin the exact engine shipped with this plugin. A newer engine installed
// independently can also be verified against Setup's local receipt.
const engine = "../../engine/xpkm";
const digest = createHash("sha256");
if (fs.existsSync(engine)) {
  const files = fs.readdirSync(engine + "/xpkm_core").filter(f => f.endsWith(".py")).sort();
  for (const name of ["xpkm.py", ...files.map(f => "xpkm_core/" + f)]) {
    digest.update(name + "\0").update(fs.readFileSync(engine + "/" + name, "utf8").replace(/\r\n/g, "\n")).update("\0");
  }
}
const builtinExternals = [
  ...builtins.builtinModules,
  ...builtins.builtinModules.map((m) => `node:${m}`),
];

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  define: {
    __XPKM_ENGINE_DIGEST__: JSON.stringify(digest.digest("hex")),
    __XPKM_INDEX_BOOTSTRAP__: JSON.stringify(fs.readFileSync("src/services/verified-index.py", "utf8").replace(/\r\n/g, "\n")),
  },
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtinExternals,
  ],
  format: "cjs",
  target: "es2022",
  charset: "utf8",
  legalComments: "none",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: "main.js",
});

if (prod) {
  await context.rebuild();
  await context.dispose();
  const bytes = fs.statSync("main.js").size;
  if (bytes >= MAX_BUNDLE_BYTES) {
    throw new Error(`Bundle size ${bytes} B exceeds budget ${MAX_BUNDLE_BYTES} B`);
  }
  console.log(`[xpkm-suite] main.js verified: ${bytes} B (< ${MAX_BUNDLE_BYTES} B)`);
} else {
  await context.watch();
}
