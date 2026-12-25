// Keep the original XML and preview bytes. Expanding a compressed diagram is
// for validation only, never for reserializing the editor's multipage document.
const limit = 32 * 1024 * 1024;
const invalid = () => new Error("Draw.io 图数据不完整或格式无效，原图未修改");
const unsafe = () => new Error("图中包含脚本或外部资源，请先移除或将图片嵌入");

function parse(xml: string): Element {
  // Remove the standard diagrams.net SVG 1.1 preamble before parsing. Never
  // resolve arbitrary DTDs, entity definitions or external stylesheets.
  xml = xml.replace(/<!DOCTYPE svg PUBLIC "-\/\/W3C\/\/DTD SVG 1\.1\/\/EN" "http:\/\/www\.w3\.org\/Graphics\/SVG\/1\.1\/DTD\/svg11\.dtd">/, "");
  if (/<!DOCTYPE|<!ENTITY|<\?(?!xml\s)/i.test(xml)) throw unsafe();
  try {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (!doc.documentElement || doc.getElementsByTagName("parsererror").length) throw invalid();
    return doc.documentElement;
  } catch { throw invalid(); }
}

function checkCss(value: string) {
  if (/\\|@import|image-set\s*\(|expression\s*\(/i.test(value)) throw unsafe();
  for (const m of value.matchAll(/url\s*\(\s*["']?([^)"']*)/gi)) {
    if (!/^(?:#|data:(?:image\/(?:png|jpeg|gif|webp)|font\/woff2?);base64,)/i.test(m[1])) throw unsafe();
  }
}

function checkMarkup(root: Element, preview: boolean, depth = 0) {
  for (const el of [root, ...Array.from(root.getElementsByTagName("*"))]) {
    const tag = el.localName.toLowerCase();
    if (/^(script|iframe|frame|embed|base|link|meta|form|audio|video|animate.*|set|discard)$/.test(tag)
        || (preview && tag === "object")) throw unsafe();
    if (tag === "style") checkCss(el.textContent || "");
    for (const attr of Array.from(el.attributes)) {
      const key = attr.localName.toLowerCase();
      const value = attr.value.trim();
      if (/^(?:on[a-z]+|srcset|srcdoc|ping|base|action|formaction)$/.test(key)) throw unsafe();
      if (preview) {
        if (key === "content" && el === root) continue;
        if (key === "href" || key === "src" || key === "background" || key === "poster") {
          // diagrams.net includes a plain <a> to the SVG text fallback FAQ.
          // No external images, fonts, scripts or linked SVG fragments.
          if (tag === "a" && key === "href" && /^(?:https?:|mailto:|data:page\/id,)/i.test(value)) continue;
          if ((tag === "image" || tag === "img") && /^data:image\/svg\+xml/i.test(value)) {
            if (depth >= 2) throw unsafe();
            const nested = parse(svgData(value));
            if (nested.tagName !== "svg") throw invalid();
            checkMarkup(nested, true, depth + 1);
            continue;
          }
          if (!/^(?:#|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(value)) throw unsafe();
        }
        if (key === "style" || /url\s*\(/i.test(value)) checkCss(value);
      } else if ((/^(?:href|link|src)$/.test(key) && /^(?:javascript:|vbscript:|file:|data:(?!page\/id,))/i.test(value))
          || /<(?:script|iframe|object|embed)\b|<[^>]+\son\w+\s*=|(?:^|;)image=(?:https?:|file:|\/\/)/i.test(value)) {
        throw unsafe();
      }
    }
  }
}

function fromBase64(raw: string): Uint8Array {
  const binary = atob(raw);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function expand(data: string, maxOutputLength: number): string {
  try {
    const zlib: typeof import("node:zlib") = typeof require === "function"
      ? require("node:zlib") : process.getBuiltinModule("node:zlib");
    const buf = zlib.inflateRawSync(fromBase64(data), { maxOutputLength });
    return decodeURIComponent(buf.toString("utf8"));
  } catch { throw invalid(); }
}

function pages(xml: string): number {
  if (!xml || xml.length > limit) throw invalid();
  const doc = parse(xml);
  const models = doc.tagName === "mxfile" ? Array.from(doc.children) : [doc];
  if (!models.length) throw invalid();
  let remaining = limit;
  for (const item of models) {
    let model = item;
    if (doc.tagName === "mxfile") {
      if (item.tagName !== "diagram" || item.children.length > 1) throw invalid();
      if (item.children.length) {
        if (Array.from(item.childNodes).some(n => (n.nodeType === 3 || n.nodeType === 4) && n.nodeValue?.trim())) {
          throw invalid();
        }
        model = item.children[0];
      } else {
        const expanded = expand(item.textContent || "", remaining);
        remaining -= expanded.length;
        model = parse(expanded);
      }
    }
    if (model.tagName !== "mxGraphModel" || model.children[0]?.tagName !== "root"
        || !model.children[0].getElementsByTagName("mxCell").length) throw invalid();
    checkMarkup(model, false);
  }
  return models.length;
}

function inspect(svg: string) {
  if (typeof svg !== "string" || svg.length > limit) throw invalid();
  const root = parse(svg);
  if (root.tagName !== "svg" || root.namespaceURI !== "http://www.w3.org/2000/svg") throw invalid();
  const content = root.getAttribute("content")?.trim();
  if (!content) throw new Error("普通 SVG 缺少可编辑的 Draw.io 图数据");
  checkMarkup(root, true);
  let xml = content;
  try {
    if (!/^[<%]/.test(xml)) xml = new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(xml));
    if (xml.startsWith("%")) xml = decodeURIComponent(xml);
  } catch { throw invalid(); }
  return { xml, count: pages(xml) };
}

export function readDrawing(svg: string): string {
  return inspect(svg).xml;
}

function svgData(data: string): string {
  if (typeof data !== "string" || data.length > limit * 3) throw invalid();
  const prefix = /^data:image\/svg\+xml(?:;charset=utf-8|;utf8)?(;base64)?,/i.exec(data);
  if (!prefix) throw invalid();
  try {
    const payload = data.slice(prefix[0].length);
    return prefix[1] ? new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(payload))
      : decodeURIComponent(payload);
  } catch { throw invalid(); }
}

export function decodeExport(data: string, expectedXml?: string): string {
  const svg = svgData(data);
  const output = inspect(svg);
  if (expectedXml !== undefined && pages(expectedXml) !== output.count) {
    throw new Error("导出的图页数与编辑器不一致，原图未修改");
  }
  return svg;
}

export function replaceDrawing(current: string, expected: string, next: string): string {
  if (current !== expected) throw new Error("图文件已在其他位置修改，请另存或重新打开");
  return next;
}
