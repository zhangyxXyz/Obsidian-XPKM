import { computeEncodedRelativeLink } from "./utils/markdown.ts";

export const drawingFolder = "@attachments/drawio";

// Check the visible SVG, not the encoded mxfile. Classic exports discard the
// starter's CSS and often draw dark labels on an otherwise transparent sheet.
export function fixedPaper(svg: string): boolean {
  const preview = svg.replace(/\scontent\s*=\s*(?:"[^"]*"|'[^']*')/i, "");
  return !/prefers-color-scheme|light-dark\s*\(|color-scheme\s*:/i.test(preview);
}

export function drawingDirectory(value: string): string | null {
  const path = value.trim().replaceAll("\\", "/").replace(/\/+$/, "");
  if (!value.trim()) return drawingFolder;
  if (!path || path.length > 200 || /^@(?!attachments(?:\/|$))/i.test(path)) return null;
  if (path.split("/").some(p => !p || p !== p.trim() || /^\.|[.]$|[:*?"<>|#%[\]\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(p))) return null;
  return path;
}

export function drawingPath(input: string, directory = drawingFolder): string | null {
  const folder = drawingDirectory(directory);
  if (!folder) return null;
  const name = input.trim().replace(/\.drawio(?:\.svg)?$/i, "").trim();
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,79}$/u.test(name)
      || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) return null;
  return `${folder}/${name}.drawio.svg`;
}

export function drawingEmbed(source: string, target: string, width = 0): string {
  const size = Number.isInteger(width) && width >= 80 && width <= 4096 ? "|" + width : "";
  return `![Draw.io${size}](${computeEncodedRelativeLink(source, target)})`;
}

export function drawingAt(line: string, cursor: number): string | null {
  for (const m of line.matchAll(/!\[[^\]]*\]\(([^)\s]+\.drawio\.svg)\)|!\[\[([^|\]]+\.drawio\.svg)(?:\|[^\]]*)?\]\]/gi)) {
    if (m.index! > cursor || cursor > m.index! + m[0].length) continue;
    try {
      const path = m[1] ? decodeURIComponent(m[1]) : m[2];
      if (!/[:\\\0]|^\//.test(path)) return path;
    } catch { return null; }
  }
  return null;
}

// A complete SVG for ordinary readers and a separate editable graph for diagrams.net.
// No external fonts, scripts, foreignObject, remote images or user-supplied XML.
export function starterSvg(): string {
  const nodes = [
    { id: "a", x: 24, label: "输入", fill: "#e0edff", stroke: "#2155a0" },
    { id: "b", x: 360, label: "输出", fill: "#d5f5e8", stroke: "#066650" },
  ];
  const xml = `<mxfile><diagram name="流程" id="flow"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>`
    + nodes.map(n => `<mxCell id="${n.id}" value="${n.label}" style="rounded=1;fillColor=${n.fill};strokeColor=${n.stroke};fontColor=#172b42;fontSize=20;strokeWidth=2;" vertex="1" parent="1"><mxGeometry x="${n.x}" y="24" width="152" height="64" as="geometry"/></mxCell>`).join("")
    + `<mxCell id="link" style="endArrow=block;strokeWidth=3;strokeColor=#354960;fontSize=16;fontColor=#172b42;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" y="17" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;
  const content = xml.replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="536" height="112" viewBox="0 0 536 112" content="${content}">
<style>@media screen and (prefers-color-scheme:dark){.xpkm-paper{fill:#18212d}.xpkm-arrow{stroke:#c3d4ed}.xpkm-a{fill:#183960;stroke:#88bbff}.xpkm-b{fill:#123e36;stroke:#70dfbf}.xpkm-label{fill:#f3f8ff}}</style>
<rect class="xpkm-paper" width="536" height="112" fill="#ffffff"/>
<path class="xpkm-arrow" d="M179 56H354m-13-10 13 10-13 10" stroke="#354960" fill="none" stroke-width="3" stroke-linejoin="round"/>
${nodes.map(n => `<rect class="xpkm-${n.id}" x="${n.x}" y="24" rx="10" width="152" height="64" fill="${n.fill}" stroke="${n.stroke}" stroke-width="2"/>
<text class="xpkm-label" x="${n.x + 76}" y="63" text-anchor="middle" font-family="sans-serif" font-size="20" fill="#172b42">${n.label}</text>`).join("\n")}
</svg>\n`;
}
