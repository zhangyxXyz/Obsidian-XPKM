import test from "node:test";
import assert from "node:assert/strict";
import { renderLocalHome } from "../src/services/local-navigation.ts";

test("Home normalizes nonbreaking spaces and runs of whitespace like the CLI without editing metadata", () => {
  const fm = { title: "Example   note", summary: "One\u00a0\u00a0two\t three | four" };
  const h = {
    cfg: { getState: () => ({ blockedPaths: ["infra/hidden"] }) },
    blk: (path: string) => path.startsWith("infra/hidden"),
    ref: () => false, af: () => null, mc: () => ({ frontmatter: fm }),
  } as unknown as Parameters<typeof renderLocalHome>[0];
  const files = [{ path: "infra/note.md", name: "note.md" }] as Parameters<typeof renderLocalHome>[1];
  const home = renderLocalHome(h, files);
  assert.ok(home.includes("| [Example note](infra/note.md) | One two three \\| four | — |"));
  assert.equal(fm.summary, "One\u00a0\u00a0two\t three | four");
  fm.summary = "[hidden](hidden/secret.md)";
  assert.ok(!renderLocalHome(h, files).includes("secret.md"));
});
