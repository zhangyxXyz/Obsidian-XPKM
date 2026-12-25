import esbuild from "esbuild";
import fs from "node:fs";
import process from "node:process";
import builtins from "node:module";

const prod = process.argv[2] === "production";
// Includes the verified ZIP installer and shared editor service. Web assets stay outside the vault.
const MAX_BUNDLE_BYTES = 545000;
const builtinExternals = [
  ...builtins.builtinModules,
  ...builtins.builtinModules.map((m) => `node:${m}`),
];

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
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
