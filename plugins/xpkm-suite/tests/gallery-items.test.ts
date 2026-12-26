import assert from "node:assert/strict";
import test from "node:test";
import type { XpkmSuiteHost } from "../src/context.ts";
import { collectGallery, trackGallerySection } from "../src/utils/gallery-items.ts";

// A pane can render just a few of the note's image lines at a time.
function pane(links: string[] = []) {
  let text = "";
  const embeds = links.map((link, line) => {
    const original = `![图${line}|left|50%](${link})`;
    const start = { line, offset: text.length };
    text += original + "\n";
    return { link, position: { start, end: { offset: text.length - 1 } }, displayText: `图${line}|left|50%`, original };
  });
  const rendered: HTMLImageElement[] = [];
  const root = {
    closest: () => null,
    matches: () => true,
    querySelectorAll: () => rendered,
  };
  const resource = (path: string) => `app://vault/${path}?123`;
  const view = {
    file: { path: "article.md" },
    containerEl: { contains: (node: unknown) => node === root },
    getViewData: () => text,
  };
  const workspace = {
    getLeavesOfType: () => [{ view }],
    getActiveFile: (): { path: string } | null => ({ path: "private.md" }),
  };
  const host = {
    fc: () => false,
    blk: (path: string) => path.startsWith("private"),
    ref: (text: string) => decodeURIComponent(text).includes("private/"),
    mc: () => ({ embeds }),
    app: {
      workspace,
      metadataCache: {
        getFirstLinkpathDest(path: string) {
          assert.ok(!path.startsWith("http"), "never resolve remote embeds through the vault");
          return { path, extension: path.split(".").pop() };
        },
      },
      vault: { getResourcePath: ({ path }: { path: string }) => resource(path) },
    },
  } as unknown as XpkmSuiteHost;
  function render(path: string, line?: number, ignore?: string) {
    const section = { parentElement: root } as unknown as HTMLElement;
    if (line !== undefined) trackGallerySection(section, {
      sourcePath: view.file.path,
      getSectionInfo: () => ({ text: "", lineStart: line, lineEnd: line }),
    });
    const remote = path.startsWith("https:");
    const img = {
      src: remote ? path : resource(path),
      alt: "图片|right|320",
      parentElement: section,
      closest(selector: string) {
        if (selector.includes(".markdown-preview-view")) return root;
        if (!remote && selector === ".internal-embed.image-embed") {
          return { getAttribute: (key: string) => key === "src" ? path : "插图|center|75%" };
        }
        return ignore && selector.split(", ").includes(ignore) ? section : null;
      },
    } as unknown as HTMLImageElement;
    rendered.push(img);
    return img;
  }
  return { host, workspace, render, resource, view };
}

test("assemble virtualized local images in pane order, preserving duplicate occurrences and alt text", () => {
  const { host, render, resource } = pane(["a.png", "b.svg", "a.png", "c.webp"]);
  const clicked = render("a.png", 2);
  assert.deepEqual(collectGallery(host, clicked), {
    index: 2,
    items: [
      { src: resource("a.png"), alt: "图0" },
      { src: resource("b.svg"), alt: "图1" },
      { src: resource("a.png"), alt: "插图" },
      { src: resource("c.webp"), alt: "图3" },
    ],
  });
});

test("mix visible external images with local embeds, skipping media, protected and unrendered external targets", () => {
  const visible = "https://example.org/visible.png";
  const { host, render, resource } = pane(["a.jpg", "clip.mp4", "private.png", "https://example.org/hidden.png", "b.png"]);
  render("a.jpg");
  render("private.png");
  const clicked = render(visible);
  render("b.png");
  assert.deepEqual(collectGallery(host, clicked), {
    index: 1,
    items: [
      { src: resource("a.jpg"), alt: "插图" },
      { src: visible, alt: "图片" },
      { src: resource("b.png"), alt: "插图" },
    ],
  });
});

test("ignore stale cache entries after an edit and match rendered attachments across resource versions", () => {
  const { host, render, view } = pane(["a.jpg", "b.svg", "old.png"]);
  const before = view.getViewData();
  view.getViewData = () => before.replace("old.png", "new.png");
  const clicked = render("b.svg", 1);
  clicked.src = "app://vault/b.svg?456";
  render("new.png", 2);
  const gallery = collectGallery(host, clicked);
  assert.equal(gallery?.index, 1);
  assert.deepEqual(gallery?.items.map(i => i.src), ["app://vault/a.jpg?123", clicked.src, "app://vault/new.png?123"]);
});

test("standalone renders use DOM order and ignore non-article images", () => {
  const { host, render, workspace } = pane(["unrelated.png"]);
  workspace.getLeavesOfType = () => [];
  workspace.getActiveFile = () => null;
  render("same.png");
  for (const selector of ["a", "code", "button", ".emoji", ".xpkm-note-banner-wrap", ".xpkm-suite", ".xpkm-suppressed-media-img"]) {
    assert.equal(collectGallery(host, render("ignored.png", undefined, selector)), null);
  }
  const gallery = collectGallery(host, render("same.png"));
  assert.equal(gallery?.index, 1);
  assert.equal(gallery?.items.length, 2);
});

test("deny protected attachments, protected panes and fail-closed mode", () => {
  const { host, render, view } = pane();
  assert.equal(collectGallery(host, render("private.png")), null);
  const clicked = render("public.svg");
  view.file.path = "private.md";
  assert.equal(collectGallery(host, clicked), null);
  view.file.path = "article.md";
  host.fc = () => true;
  assert.equal(collectGallery(host, clicked), null);
});

test("filter blocked local URLs when wrappers are missing or stale, including mobile", () => {
  const { host, render } = pane();
  // A standalone DOM image has no internal-embed wrapper.
  const bare = render("https://example.org/placeholder.png");
  bare.src = "app://local/vault/%40attachments/private%2Fdiagram.png?456";
  assert.equal(collectGallery(host, bare), null);
  const recycled = render("visible.png");
  recycled.src = "https://localhost/_capacitor_file_/vault/@attachments/private/diagram.png";
  assert.equal(collectGallery(host, recycled), null);
  const remote = render("https://example.org/private/public.png");
  const clicked = render("allowed.svg");
  remote.alt = "private/diagram.png";
  const snapshot = collectGallery(host, clicked);
  assert.equal(snapshot?.index, 1);
  assert.equal(snapshot?.items[0].alt, "");
  assert.deepEqual(snapshot?.items.map(item => item.src), [remote.src, clicked.src]);
});
