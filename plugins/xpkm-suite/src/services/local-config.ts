import type { App } from "obsidian";
import { DEFAULT_EXCLUDED_SYSTEM_DIRS } from "../types.ts";

export interface LocalInferenceSectionPatch {
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKey: string;
  apiKeyEnv: string;
  dimensions?: number;
  protocol?: string;
}

export interface LocalInferenceConfigSnapshot {
  embedding: LocalInferenceSectionPatch;
  judge: LocalInferenceSectionPatch;
}

function isLoopbackHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    const h = u.hostname.toLowerCase();
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
  } catch {
    return false;
  }
}

function escapeDoubleQuotedYaml(s: string): string {
  return `"${s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t")}"`;
}

function extractTopLevelScalarMap(yamlContent: string, sectionName: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = yamlContent.replace(/^\uFEFF/, "").split(/\r?\n/);
  let inSec = false;
  let secIndent = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (/^\s*#/.test(raw) || raw.trim() === "") continue;
    const ind = (raw.match(/^( *)/) ?? ["", ""])[1].length;
    const stripped = stripYamlInlineComment(raw.trim(), i + 1);
    if (!stripped || stripped === "---" || stripped === "...") continue;

    if (!inSec) {
      if (ind === 0 && stripped === `${sectionName}:`) {
        inSec = true;
        secIndent = ind;
      }
      continue;
    }

    if (ind <= secIndent) {
      inSec = false;
      continue;
    }
    if (stripped.startsWith("-")) continue;
    try {
      const { key, valuePart } = splitKeyColonValue(stripped, i + 1);
      if (valuePart && !valuePart.startsWith("[") && !valuePart.startsWith("{")) {
        if ((valuePart.startsWith('"') && valuePart.endsWith('"')) || (valuePart.startsWith("'") && valuePart.endsWith("'"))) {
          out[key] = parseYamlStringScalar(valuePart, i + 1, false);
        } else {
          out[key] = valuePart;
        }
      }
    } catch {
      // Ignore unparseable line during non-destructive UI snapshot read
    }
  }
  return out;
}

function stripTopLevelYamlSections(yamlContent: string, sectionNames: ReadonlySet<string>): string {
  const lines = yamlContent.replace(/^\uFEFF/, "").split(/\r?\n/);
  const kept: string[] = [];
  let skipping = false;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed === "" || /^\s*#/.test(raw)) {
      if (!skipping) kept.push(raw);
      continue;
    }
    const ind = (raw.match(/^( *)/) ?? ["", ""])[1].length;
    if (ind === 0) {
      const m = trimmed.match(/^([A-Za-z0-9_.-]+)\s*:/);
      skipping = Boolean(m && sectionNames.has(m[1]));
    }
    if (!skipping) kept.push(raw);
  }

  while (kept.length > 0 && kept[kept.length - 1].trim() === "") kept.pop();
  return kept.join("\n");
}

export interface ParsedVaultConfig {
  blockedPaths: string[];
  hasExplicitBlockedPaths: boolean;
  excludeDirs: string[];
  hasExplicitExcludeDirs: boolean;
  homeBrains: string[];
  hasExplicitHomeBrains: boolean;
  homeExcludeBrains: string[];
  layoutMode?: string;
}

export interface ConfigResolutionState {
  sharedConfigPresent?: boolean;
  blockedPaths: string[];
  excludeDirs: string[];
  homeBrains: string[];
  homeExcludeBrains: string[];
  layoutMode: string;
  failClosed: boolean;
  /** Safe error summary containing ONLY file + line + error kind (never raw path tokens). */
  errorMessage: string | null;
  localConfigPresent: boolean;
}

export class YamlConfigSyntaxError extends Error {
  readonly lineNumber: number;
  readonly safeReason: string;
  constructor(safeReason: string, lineNumber: number) {
    super(`Line ${lineNumber}: ${safeReason}`);
    this.name = "YamlConfigSyntaxError";
    this.lineNumber = lineNumber;
    this.safeReason = safeReason;
  }
}

function yamlErr(reason: string, lineNumber: number): never {
  throw new YamlConfigSyntaxError(reason, lineNumber);
}

export function stripYamlInlineComment(raw: string, lineNumber: number): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDouble) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      if (inSingle && raw[i + 1] === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(raw[i - 1])) {
        return raw.slice(0, i).trim();
      }
    }
  }

  if (inSingle || inDouble || escaped) yamlErr("unclosed quote", lineNumber);
  return raw.trim();
}

function decodeDoubleQuotedYaml(inner: string, lineNumber: number): string {
  let out = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    i++;
    if (i >= inner.length) yamlErr("trailing escape", lineNumber);
    const esc = inner[i];
    if (esc === '"' || esc === "\\" || esc === "/") out += esc;
    else if (esc === "n") out += "\n";
    else if (esc === "r") out += "\r";
    else if (esc === "t") out += "\t";
    else if (esc === "0") out += "\0";
    else if (esc === "x" || esc === "u" || esc === "U") {
      const len = esc === "x" ? 2 : esc === "u" ? 4 : 8;
      const hex = inner.slice(i + 1, i + 1 + len);
      if (hex.length !== len || !/^[0-9a-fA-F]+$/.test(hex)) yamlErr("bad hex escape", lineNumber);
      out += String.fromCodePoint(parseInt(hex, 16));
      i += len;
    } else {
      yamlErr("unsupported escape", lineNumber);
    }
  }
  return out;
}

const RESERVED_UNQUOTED_SCALARS = new Set([
  "~",
  "null",
  "true",
  "false",
  "yes",
  "no",
  "on",
  "off",
]);

export function parseYamlStringScalar(
  token: string,
  lineNumber: number,
  strictStringListItem = false,
): string {
  const trimmed = token.trim();
  if (!trimmed) yamlErr("empty scalar", lineNumber);
  if (trimmed.startsWith('"')) {
    if (!trimmed.endsWith('"') || trimmed.length < 2) yamlErr("bad double quote", lineNumber);
    return decodeDoubleQuotedYaml(trimmed.slice(1, -1), lineNumber);
  }
  if (trimmed.startsWith("'")) {
    if (!trimmed.endsWith("'") || trimmed.length < 2) yamlErr("bad single quote", lineNumber);
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (/[[\]{}]|^[!&*|>]/u.test(trimmed)) yamlErr("unsupported scalar", lineNumber);
  if (strictStringListItem) {
    if (RESERVED_UNQUOTED_SCALARS.has(trimmed.toLowerCase()) || /^-?\d+(\.\d+)?$/.test(trimmed)) {
      yamlErr("non-string list item", lineNumber);
    }
    if (/(?:^|\s):(?:\s|$)|^[A-Za-z0-9_.-]+\s*:/.test(trimmed)) yamlErr("nested map in list", lineNumber);
  }
  return trimmed;
}

function splitFlowCommaParts(inner: string, lineNumber: number): string[] {
  const parts: string[] = [];
  let buf = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let bDepth = 0;
  let cDepth = 0;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (escaped) {
      buf += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDouble) {
      buf += ch;
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      buf += ch;
      if (inSingle && inner[i + 1] === "'") {
        buf += "'";
        i++;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      buf += ch;
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === "[") bDepth++;
      else if (ch === "]") {
        if (--bDepth < 0) yamlErr("unbalanced flow bracket", lineNumber);
      } else if (ch === "{") cDepth++;
      else if (ch === "}") {
        if (--cDepth < 0) yamlErr("unbalanced flow brace", lineNumber);
      } else if (ch === "," && bDepth === 0 && cDepth === 0) {
        const part = buf.trim();
        if (!part) yamlErr("empty flow item", lineNumber);
        parts.push(part);
        buf = "";
        continue;
      }
    }
    buf += ch;
  }
  if (inSingle || inDouble || bDepth !== 0 || cDepth !== 0) yamlErr("unbalanced flow", lineNumber);
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

export function parseYamlInlineStringArray(rawValue: string, lineNumber: number): string[] {
  const cleaned = stripYamlInlineComment(rawValue, lineNumber);
  if (!cleaned.startsWith("[") || !cleaned.endsWith("]")) yamlErr("expected inline list", lineNumber);
  const inner = cleaned.slice(1, -1).trim();
  if (!inner) return [];
  return splitFlowCommaParts(inner, lineNumber).map((part) => parseYamlStringScalar(part, lineNumber, true));
}

export function normalizeBlockedPrefix(rawPrefix: string, lineNumber = 1): string {
  const trimmedRaw = rawPrefix.trim();
  if (!trimmedRaw || trimmedRaw.startsWith("/") || trimmedRaw.startsWith("\\") || /^[A-Za-z]:/.test(trimmedRaw)) {
    yamlErr("invalid relative prefix", lineNumber);
  }
  const rawSegments = trimmedRaw.replace(/\\/g, "/").split("/");
  const cleanSegments: string[] = [];
  for (let idx = 0; idx < rawSegments.length; idx++) {
    const seg = rawSegments[idx];
    if (seg === "" || (seg === "." && idx === 0)) continue;
    if (seg === "." || seg === "..") yamlErr("dot segment forbidden", lineNumber);
    cleanSegments.push(seg);
  }
  if (!cleanSegments.length) yamlErr("empty prefix", lineNumber);
  return cleanSegments.join("/");
}

function unquoteYamlKey(rawKey: string, lineNumber: number): string {
  const k = rawKey.trim();
  if (!k) yamlErr("empty key", lineNumber);
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    return parseYamlStringScalar(k, lineNumber, false);
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(k)) yamlErr("bad key", lineNumber);
  return k;
}

function splitKeyColonValue(strippedLine: string, lineNumber: number): { key: string; valuePart: string } {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < strippedLine.length; i++) {
    const ch = strippedLine[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDouble) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      if (inSingle && strippedLine[i + 1] === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === ":" && !inSingle && !inDouble) {
      const next = strippedLine[i + 1];
      if (next === undefined || /\s/.test(next)) {
        const key = unquoteYamlKey(strippedLine.slice(0, i), lineNumber);
        const valuePart = strippedLine.slice(i + 1).trim();
        return { key, valuePart };
      }
    }
  }
  yamlErr("malformed mapping", lineNumber);
}

function parseInlineFlowMapping(
  sectionPath: string,
  rawFlow: string,
  lineNumber: number,
  result: ParsedVaultConfig,
  seenKeyPaths: Set<string>,
): void {
  const cleaned = stripYamlInlineComment(rawFlow, lineNumber);
  if (!cleaned.startsWith("{") || !cleaned.endsWith("}")) yamlErr("malformed flow map", lineNumber);
  const inner = cleaned.slice(1, -1).trim();
  if (!inner) return;
  const pairs = splitFlowCommaParts(inner, lineNumber);

  for (const pair of pairs) {
    const { key, valuePart } = splitKeyColonValue(pair, lineNumber);
    const fullKey = `${sectionPath}.${key}`;
    if (seenKeyPaths.has(fullKey)) yamlErr("duplicate key", lineNumber);
    seenKeyPaths.add(fullKey);
    const parseArr = () => parseYamlInlineStringArray(valuePart, lineNumber).map((p) => normalizeBlockedPrefix(p, lineNumber));

    if (fullKey === "vault.blocked_paths") {
      if (result.hasExplicitBlockedPaths) yamlErr("duplicate blocked_paths", lineNumber);
      result.hasExplicitBlockedPaths = true;
      result.blockedPaths = parseArr();
    } else if (fullKey === "vault.exclude_dirs") {
      if (result.hasExplicitExcludeDirs) yamlErr("duplicate exclude_dirs", lineNumber);
      result.hasExplicitExcludeDirs = true;
      result.excludeDirs = parseArr();
    } else if (fullKey === "home.brains" || fullKey === "home.home_brains") {
      result.hasExplicitHomeBrains = true;
      result.homeBrains = parseArr();
    } else if (fullKey === "home.exclude_brains" || fullKey === "home.home_exclude_brains") {
      result.homeExcludeBrains = parseArr();
    } else if (fullKey === "vault.layout_mode") {
      result.layoutMode = parseYamlStringScalar(valuePart, lineNumber, false);
    } else if (valuePart.startsWith("[")) {
      parseYamlInlineStringArray(valuePart, lineNumber);
    } else if (valuePart.startsWith("{")) {
      parseInlineFlowMapping(fullKey, valuePart, lineNumber, result, seenKeyPaths);
    } else {
      parseYamlStringScalar(valuePart, lineNumber, false);
    }
  }
}

export function parseXpkmConfigYaml(yamlContent: string): ParsedVaultConfig {
  const result: ParsedVaultConfig = {
    blockedPaths: [],
    hasExplicitBlockedPaths: false,
    excludeDirs: [],
    hasExplicitExcludeDirs: false,
    homeBrains: [],
    hasExplicitHomeBrains: false,
    homeExcludeBrains: [],
  };

  const lines = yamlContent.replace(/^\uFEFF/, "").split(/\r?\n/);
  const scopeStack: { indent: number; key: string; path: string; line: number; hasChild: boolean }[] = [];
  const seenKeyPaths = new Set<string>();
  let sawContent = false;
  let documentEnded = false;

  let activeListTarget:
    | {
        keyPath: string;
        declaredLine: number;
        parentIndent: number;
        listIndent: number | null;
        items: string[];
        requireNonEmptyBlockList: boolean;
        normalizeFn: (v: string, line: number) => string;
      }
    | null = null;

  const finalizeBlockListIfOpen = () => {
    if (activeListTarget) {
      if (activeListTarget.requireNonEmptyBlockList && activeListTarget.items.length === 0) {
        yamlErr("empty block list", activeListTarget.declaredLine);
      }
      activeListTarget = null;
    }
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = idx + 1;
    const rawLine = lines[idx];
    if (/^\s*#/.test(rawLine) || rawLine.trim() === "") continue;
    if (/^[ \t]*\t/.test(rawLine)) yamlErr("tab indent", lineNo);

    const indent = (rawLine.match(/^( *)/) ?? ["", ""])[1].length;
    const stripped = stripYamlInlineComment(rawLine.trim(), lineNo);
    if (!stripped) continue;

    if (stripped === "---") {
      if (sawContent || documentEnded) yamlErr("multi-doc yaml", lineNo);
      sawContent = true;
      continue;
    }
    if (stripped === "...") {
      finalizeBlockListIfOpen();
      documentEnded = true;
      continue;
    }
    if (documentEnded) yamlErr("trailing content", lineNo);
    sawContent = true;

    if (/(?:^|\s)[&*][A-Za-z0-9_-]+/.test(stripped) || stripped.startsWith("<<:")) {
      yamlErr("unsupported anchor", lineNo);
    }

    // Support top-level empty YAML flow mapping `{}` (e.g. from `xpkm init` or empty YAML stubs)
    if (indent === 0 && stripped === "{}" && scopeStack.length === 0 && !activeListTarget) {
      if (seenKeyPaths.size > 0) yamlErr("malformed mapping", lineNo);
      continue;
    }

    if (activeListTarget) {
      if ((stripped === "-" || stripped.startsWith("- ")) && indent >= activeListTarget.parentIndent) {
        if (activeListTarget.listIndent === null) activeListTarget.listIndent = indent;
        else if (indent !== activeListTarget.listIndent) yamlErr("inconsistent list indent", lineNo);
        const afterDash = stripped.slice(1).trim();
        if (!afterDash) yamlErr("empty list item", lineNo);
        activeListTarget.items.push(activeListTarget.normalizeFn(parseYamlStringScalar(afterDash, lineNo, true), lineNo));
        continue;
      }
      if (indent <= activeListTarget.parentIndent) finalizeBlockListIfOpen();
      else yamlErr("expected list item", lineNo);
    }

    if (stripped === "-" || stripped.startsWith("- ")) {
      if (scopeStack.length === 0) yamlErr("unexpected root list", lineNo);
      const parentScope = scopeStack[scopeStack.length - 1];
      if (parentScope.path === "vault" || parentScope.path === "home") yamlErr("section must be mapping", lineNo);
      parentScope.hasChild = true;
      const afterDash = stripped.slice(1).trim();
      if (afterDash) parseYamlStringScalar(afterDash, lineNo, false);
      continue;
    }

    const { key, valuePart } = splitKeyColonValue(stripped, lineNo);

    while (scopeStack.length > 0 && scopeStack[scopeStack.length - 1].indent >= indent) {
      const popped = scopeStack.pop()!;
      if (!popped.hasChild && (popped.path === "vault" || popped.path === "home")) yamlErr("empty section", popped.line);
    }
    if (scopeStack.length > 0) scopeStack[scopeStack.length - 1].hasChild = true;

    const currentPath = [...scopeStack.map((s) => s.key), key].join(".");
    if (seenKeyPaths.has(currentPath)) yamlErr("duplicate key", lineNo);
    seenKeyPaths.add(currentPath);

    if ((valuePart.startsWith("[") && !valuePart.endsWith("]")) || (valuePart.startsWith("{") && !valuePart.endsWith("}"))) {
      yamlErr("unclosed flow value", lineNo);
    }

    if (currentPath === "vault" || currentPath === "home") {
      if (valuePart === "") {
        scopeStack.push({ indent, key, path: currentPath, line: lineNo, hasChild: false });
        continue;
      }
      if (valuePart.startsWith("{")) {
        parseInlineFlowMapping(currentPath, valuePart, lineNo, result, seenKeyPaths);
        continue;
      }
      yamlErr("section must be mapping", lineNo);
    }

    const isBlockedPathsKey = currentPath === "vault.blocked_paths" || currentPath === "blocked_paths";
    const isExcludeDirsKey = currentPath === "vault.exclude_dirs" || currentPath === "exclude_dirs";
    const isHomeBrainsKey =
      currentPath === "home_brains" ||
      currentPath === "home.brains" ||
      currentPath === "home.home_brains";
    const isHomeExcludeBrainsKey =
      currentPath === "home_exclude_brains" ||
      currentPath === "home.exclude_brains" ||
      currentPath === "home.home_exclude_brains";

    if (isBlockedPathsKey || isExcludeDirsKey || isHomeBrainsKey || isHomeExcludeBrainsKey) {
      if (isBlockedPathsKey) {
        if (result.hasExplicitBlockedPaths) yamlErr("duplicate blocked_paths", lineNo);
        result.hasExplicitBlockedPaths = true;
      } else if (isExcludeDirsKey) {
        if (result.hasExplicitExcludeDirs) yamlErr("duplicate exclude_dirs", lineNo);
        result.hasExplicitExcludeDirs = true;
      } else if (isHomeBrainsKey) {
        result.hasExplicitHomeBrains = true;
      }

      const targetArr: string[] = [];
      if (valuePart === "") {
        activeListTarget = {
          keyPath: currentPath,
          declaredLine: lineNo,
          parentIndent: indent,
          listIndent: null,
          items: targetArr,
          requireNonEmptyBlockList: !isHomeBrainsKey && !isHomeExcludeBrainsKey,
          normalizeFn: normalizeBlockedPrefix,
        };
      } else if (valuePart.startsWith("[")) {
        for (const p of parseYamlInlineStringArray(valuePart, lineNo)) targetArr.push(normalizeBlockedPrefix(p, lineNo));
      } else {
        yamlErr("expected list", lineNo);
      }

      if (isBlockedPathsKey) result.blockedPaths = targetArr;
      else if (isExcludeDirsKey) result.excludeDirs = targetArr;
      else if (isHomeBrainsKey) result.homeBrains = targetArr;
      else result.homeExcludeBrains = targetArr;
      continue;
    }

    if (currentPath === "vault.layout_mode" && valuePart !== "") {
      result.layoutMode = parseYamlStringScalar(valuePart, lineNo, false);
      continue;
    }

    if (valuePart === "") {
      scopeStack.push({ indent, key, path: currentPath, line: lineNo, hasChild: false });
    } else if (valuePart.startsWith("{")) {
      parseInlineFlowMapping(currentPath, valuePart, lineNo, result, seenKeyPaths);
    }
  }

  finalizeBlockListIfOpen();
  while (scopeStack.length > 0) {
    const popped = scopeStack.pop()!;
    if (!popped.hasChild && (popped.path === "vault" || popped.path === "home")) yamlErr("empty section", popped.line);
  }
  return result;
}

function formatSafeError(fileLabel: string, err: unknown): string {
  if (err instanceof YamlConfigSyntaxError) {
    return `${fileLabel} syntax error (line ${err.lineNumber}: ${err.safeReason})`;
  }
  return `${fileLabel} parse/read failure`;
}

export function resolveVaultConfigs(input: {
  sharedExists?: boolean;
  sharedYaml?: string | null;
  sharedReadError?: string | null;
  localExists: boolean;
  localYaml?: string | null;
  localReadError?: string | null;
}): ConfigResolutionState {
  const defaultState: ConfigResolutionState = {
    sharedConfigPresent: !!input.sharedExists,
    blockedPaths: [],
    excludeDirs: [...DEFAULT_EXCLUDED_SYSTEM_DIRS],
    homeBrains: [],
    homeExcludeBrains: [],
    layoutMode: "compat",
    failClosed: false,
    errorMessage: null,
    localConfigPresent: input.localExists,
  };

  if (input.sharedReadError) {
    defaultState.failClosed = true;
    defaultState.errorMessage = "@config/config.yaml read failure";
    return defaultState;
  }

  const applyParsed = (parsed: ParsedVaultConfig) => {
    if (parsed.hasExplicitBlockedPaths) defaultState.blockedPaths = parsed.blockedPaths;
    if (parsed.hasExplicitExcludeDirs) defaultState.excludeDirs = parsed.excludeDirs;
    if (parsed.hasExplicitHomeBrains) defaultState.homeBrains = parsed.homeBrains;
    if (parsed.homeExcludeBrains.length > 0) defaultState.homeExcludeBrains = parsed.homeExcludeBrains;
    if (parsed.layoutMode) defaultState.layoutMode = parsed.layoutMode;
  };

  if (input.sharedYaml != null && (input.sharedExists || input.sharedYaml.trim() !== "")) {
    try {
      applyParsed(parseXpkmConfigYaml(input.sharedYaml));
    } catch (err) {
      defaultState.failClosed = true;
      defaultState.errorMessage = formatSafeError("@config/config.yaml", err);
      return defaultState;
    }
  }

  if (input.localExists) {
    if (input.localReadError) {
      defaultState.failClosed = true;
      defaultState.errorMessage = "@local/config.yaml read failure";
      return defaultState;
    }
    try {
      applyParsed(parseXpkmConfigYaml(input.localYaml ?? ""));
    } catch (err) {
      defaultState.failClosed = true;
      defaultState.errorMessage = formatSafeError("@local/config.yaml", err);
      return defaultState;
    }
  }

  return defaultState;
}

/**
 * Canonicalize a vault path eliminating all `.` segments and rejecting `..`, drive letters, or UNC paths.
 * Returns `null` if the path contains invalid traversal or non-relative syntax.
 */
export function canonicalizeRelativeVaultPath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  if (/^[A-Za-z]:/.test(trimmed) || trimmed.startsWith("//") || trimmed.startsWith("\\\\")) {
    return null;
  }
  const parts = trimmed.replace(/\\/g, "/").split("/");
  const clean: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === ".") continue;
    if (seg === "..") return null;
    clean.push(seg);
  }
  return clean.join("/");
}

export function isPathBlockedByState(
  rawPath: string,
  state: Pick<ConfigResolutionState, "blockedPaths" | "failClosed">,
): boolean {
  const canonical = canonicalizeRelativeVaultPath(rawPath);
  if (canonical === null) return true;
  if (!canonical) return state.failClosed;

  const lower = canonical.toLowerCase();

  // Sync history and transient copies can contain material outside today's scope.
  if (/(^|\/)(?:\.stversions|\.stfolder)(?:\/|$)|\.~#\d+$|(?:^|\/)(?:\.syncthing\.|~syncthing~)[^/]*\.tmp$/.test(lower)) return true;
  if (state.blockedPaths.length && /^[@_]local\/backups(?:\/|$)/.test(lower)) return true;

  if (state.failClosed) {
    if (
      lower === "@local/config.yaml" ||
      lower === "@config/config.yaml" ||
      lower === "_local/config.yaml" ||
      lower === "_config/config.yaml" ||
      lower.startsWith(".obsidian/") ||
      lower === ".obsidian"
    ) {
      return false;
    }
    return true;
  }

  if (state.blockedPaths.length === 0) return false;

  const candidates = [lower];
  const attachment = lower.startsWith("@attachments/") ? lower.slice("@attachments/".length) : "";
  if (attachment) candidates.push(attachment);
  if (lower.startsWith("@raw/") || lower.startsWith("_raw/")) {
    const sub = lower.slice(5);
    if (sub) candidates.push(sub);
    const slash = sub.indexOf("/");
    if (slash > 0) {
      const bucket = sub.slice(0, slash);
      if (bucket === "clips" || bucket === "files" || bucket === "legacy") {
        const rest = sub.slice(slash + 1);
        if (rest) candidates.push(rest);
      }
    }
  }

  for (const rawPrefix of state.blockedPaths) {
    const prefixCanonical = canonicalizeRelativeVaultPath(rawPrefix);
    if (!prefixCanonical) continue;
    const prefix = prefixCanonical.toLowerCase();
    // M9 saves illustration.png for topic/note.md in @attachments/topic/note/.
    if (attachment && prefix.endsWith(".md")) {
      const folder = prefix.slice(0, -3);
      if (attachment === folder || attachment.startsWith(`${folder}/`)) return true;
    }
    for (const candidate of candidates) {
      if (candidate === prefix || candidate.startsWith(`${prefix}/`)) {
        return true;
      }
    }
  }

  return false;
}

async function readVaultConfigPair(
  adapter: App["vault"]["adapter"],
): Promise<[ConfigResolutionState, string]> {
  const readOne = async (p: string): Promise<[boolean, string | null, string | null]> => {
    try {
      const ex = await adapter.exists(p);
      return [ex, ex ? await adapter.read(p) : null, null];
    } catch {
      return [true, null, "read_error"];
    }
  };
  const readWithLegacyFallback = async (
    primaryPath: string,
    legacyPath: string,
  ): Promise<[boolean, string | null, string | null]> => {
    const res = await readOne(primaryPath);
    if (res[0] || res[2]) return res;
    return readOne(legacyPath);
  };
  const [[sharedExists, sharedYaml, sharedReadError], [localExists, localYaml, localReadError]] =
    await Promise.all([
      readWithLegacyFallback("@config/config.yaml", "_config/config.yaml"),
      readWithLegacyFallback("@local/config.yaml", "_local/config.yaml"),
    ]);

  return [
    resolveVaultConfigs({
      sharedExists,
      sharedYaml,
      sharedReadError,
      localExists,
      localYaml,
      localReadError,
    }),
    `${sharedExists}|${sharedReadError ?? ""}|${sharedYaml ?? ""}\0${localExists}|${localReadError ?? ""}|${localYaml ?? ""}`,
  ];
}

/** Both badges describe this vault's effective policy, never its presentation settings. */
export function privacyStatus(state: Pick<ConfigResolutionState, "blockedPaths" | "failClosed">, ready: boolean): string {
  if (!ready) return "核对阻断中";
  if (state.failClosed) return "配置异常，已阻断";
  return state.blockedPaths.length ? `已阻断 ${state.blockedPaths.length} 项` : "全域";
}

const INIT_CONFIG_STATE: ConfigResolutionState = {
  blockedPaths: [],
  excludeDirs: [...DEFAULT_EXCLUDED_SYSTEM_DIRS],
  homeBrains: [],
  homeExcludeBrains: [],
  layoutMode: "compat",
  failClosed: false,
  errorMessage: null,
  localConfigPresent: false,
};

export class LocalConfigService {
  #app: App;
  #ntf?: (message: string) => void;
  #rdy = false;
  #pend = 0;
  #ver = 0;
  #chain: Promise<ConfigResolutionState> = Promise.resolve(INIT_CONFIG_STATE);
  #st: ConfigResolutionState = { ...INIT_CONFIG_STATE, excludeDirs: [...DEFAULT_EXCLUDED_SYSTEM_DIRS] };
  #err: string | null = null;
  #sig = "";
  #subs = new Set<(state: ConfigResolutionState) => void>();

  constructor(app: App, notify?: (message: string) => void) {
    this.#app = app;
    this.#ntf = notify;
  }

  isReady(): boolean {
    return this.#rdy && this.#pend === 0;
  }

  isReloading(): boolean {
    return this.#pend > 0;
  }

  whenIdle(): Promise<ConfigResolutionState> {
    return this.#chain;
  }

  getPolicyVersion(): number {
    return this.#ver;
  }

  #emit(state: ConfigResolutionState): void {
    for (const fn of this.#subs) {
      try {
        fn(state);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  reload(forceAlert = false): Promise<ConfigResolutionState> {
    const wasIdle = this.#pend === 0;
    this.#pend++;
    this.#ver++;
    if (wasIdle) this.#emit(this.#st);

    const nextRun = this.#chain
      .catch(() => this.#st)
      .then(async () => {
        const [next, sig] = await readVaultConfigPair(this.#app.vault.adapter);
        this.#st = next;
        this.#sig = sig;
        this.#rdy = true;
        this.#ver++;

        if (next.failClosed && next.errorMessage) {
          if (forceAlert || this.#err !== next.errorMessage) {
            this.#err = next.errorMessage;
            this.#ntf?.(
              `⚠️ XPKM 隐私保护保守阻断 (Fail-Closed)：${next.errorMessage}，已暂时隐藏所有知识域`,
            );
          }
        } else {
          this.#err = null;
        }
        return next;
      })
      .finally(() => {
        this.#pend = Math.max(0, this.#pend - 1);
        if (this.#pend === 0) this.#emit(this.#st);
      });
    this.#chain = nextRun;
    return nextRun;
  }

  async check(): Promise<boolean> {
    if (!this.#rdy || this.#pend > 0) return false;
    const [, sig] = await readVaultConfigPair(this.#app.vault.adapter);
    return sig !== this.#sig;
  }

  getState(): ConfigResolutionState {
    return this.#st;
  }

  getBlockedPaths(): string[] {
    return [...this.#st.blockedPaths];
  }

  isFailClosed(): boolean {
    return this.#st.failClosed;
  }

  isPathBlocked(relPath: string): boolean {
    if (!this.#rdy || this.#pend > 0) {
      return isPathBlockedByState(relPath, { blockedPaths: [], failClosed: true });
    }
    return isPathBlockedByState(relPath, this.#st);
  }

  containsBlockedReference(freeText: string): boolean {
    if (!this.#rdy || this.#pend > 0 || this.#st.failClosed) return true;
    if (this.#st.blockedPaths.length === 0) return false;
    // A literal percentage elsewhere in the snippet must not hide an encoded link.
    const decoded = freeText.replace(/(?:%[0-9a-f]{2})+/gi, run => {
      try { return decodeURIComponent(run); } catch { return run; }
    });
    const normText = `${freeText}\n${decoded}`.replace(/\\/g, "/").toLowerCase();
    return this.#st.blockedPaths.some((p) => {
      const low = p.toLowerCase();
      if (
        (low.endsWith(".md") && normText.includes(`@attachments/${low.slice(0, -3)}/`)) ||
        normText.includes(`${low}/`) ||
        normText.includes(`'${low}'`) ||
        normText.includes(`"${low}"`) ||
        normText.includes(`\`${low}\``)
      ) {
        return true;
      }
      const esc = low.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (low.includes("/") || low.includes(".")) {
        return new RegExp(`(?:^|[\\s(['"<:\`/])(?:\\./|\\.\\./)*${esc}(?:$|[/#'"?)\\]\\s>:\`])`, "i").test(normText);
      }
      return new RegExp(
        `(?:\\((?:\\./|\\.\\./)*${esc}(?:[#?)]|$)|^#+\\s+${esc}\\s*$|(?:@raw|_raw)/(?:clips/|files/|legacy/)?${esc}(?:$|[/#'"?)\\]\\s]))`,
        "im",
      ).test(normText);
    });
  }

  onChange(cb: (state: ConfigResolutionState) => void): () => void {
    this.#subs.add(cb);
    return () => this.#subs.delete(cb);
  }

  async readInferenceSnapshot(): Promise<LocalInferenceConfigSnapshot> {
    const adapter = this.#app.vault.adapter;
    const readIf = async (p: string): Promise<string> => {
      try {
        return (await adapter.exists(p)) ? await adapter.read(p) : "";
      } catch {
        return "";
      }
    };
    const sharedText = (await readIf("@config/config.yaml")) || (await readIf("_config/config.yaml"));
    const localText = (await readIf("@local/config.yaml")) || (await readIf("_local/config.yaml"));

    const sEmb = extractTopLevelScalarMap(sharedText, "embedding");
    const lEmb = extractTopLevelScalarMap(localText, "embedding");
    const sJdg = extractTopLevelScalarMap(sharedText, "judge");
    const lJdg = extractTopLevelScalarMap(localText, "judge");

    const pickStr = (a: Record<string, string>, b: Record<string, string>, k: string, fb: string) =>
      (a[k] !== undefined ? a[k] : b[k] !== undefined ? b[k] : fb).trim();
    const pickBool = (a: Record<string, string>, b: Record<string, string>, k: string, fb: boolean) => {
      const v = (a[k] ?? b[k] ?? "").trim().toLowerCase();
      if (v === "true" || v === "yes") return true;
      if (v === "false" || v === "no") return false;
      return fb;
    };

    const dimNum = Number(pickStr(lEmb, sEmb, "dimensions", "2560"));
    return {
      embedding: {
        enabled: pickBool(lEmb, sEmb, "enabled", true),
        baseUrl: pickStr(lEmb, sEmb, "base_url", "http://127.0.0.1:19292"),
        model: pickStr(lEmb, sEmb, "model", "qwen3-embedding-4b"),
        dimensions: Number.isFinite(dimNum) && dimNum > 0 ? Math.floor(dimNum) : 2560,
        apiKey: (lEmb.api_key ?? "").trim(),
        apiKeyEnv: pickStr(lEmb, sEmb, "api_key_env", "XPKM_EMBEDDING_API_KEY"),
      },
      judge: {
        enabled: pickBool(lJdg, sJdg, "enabled", true),
        baseUrl: pickStr(lJdg, sJdg, "base_url", "http://127.0.0.1:19292"),
        model: pickStr(lJdg, sJdg, "model", "d3-nano"),
        protocol: pickStr(lJdg, sJdg, "protocol", "auto") || "auto",
        apiKey: (lJdg.api_key ?? "").trim(),
        apiKeyEnv: pickStr(lJdg, sJdg, "api_key_env", "XPKM_JUDGE_API_KEY"),
      },
    };
  }

  async saveLocalInferenceSnapshot(snapshot: LocalInferenceConfigSnapshot): Promise<void> {
    const adapter = this.#app.vault.adapter;
    if (!(await adapter.exists("@local"))) {
      try {
        await this.#app.vault.createFolder("@local");
      } catch {
        // Ignore if already exists
      }
    }
    const targetPath = "@local/config.yaml";
    let existing = "";
    if (await adapter.exists(targetPath)) {
      existing = await adapter.read(targetPath);
    } else {
      existing = [
        "# Active local machine override (excluded from Git / FnOS sync via @local/)",
        "vault:",
        "  blocked_paths: []",
      ].join("\n");
    }

    const baseStripped = stripTopLevelYamlSections(existing, new Set(["embedding", "judge"]));
    const emb = snapshot.embedding;
    const jdg = snapshot.judge;
    const embUrl = emb.baseUrl.trim() || "http://127.0.0.1:19292";
    const jdgUrl = jdg.baseUrl.trim() || "http://127.0.0.1:19292";

    const embLines = [
      "embedding:",
      `  enabled: ${emb.enabled ? "true" : "false"}`,
      `  base_url: ${escapeDoubleQuotedYaml(embUrl)}`,
      `  model: ${escapeDoubleQuotedYaml(emb.model.trim() || "qwen3-embedding-4b")}`,
      `  dimensions: ${Math.max(16, Math.floor(Number(emb.dimensions) || 2560))}`,
      `  api_key_env: ${escapeDoubleQuotedYaml(emb.apiKeyEnv.trim() || "XPKM_EMBEDDING_API_KEY")}`,
      ...(emb.apiKey.trim() ? [`  api_key: ${escapeDoubleQuotedYaml(emb.apiKey.trim())}`] : []),
      ...(!isLoopbackHttpUrl(embUrl) ? ["  allow_remote: true"] : []),
    ];

    const jdgLines = [
      "judge:",
      `  enabled: ${jdg.enabled ? "true" : "false"}`,
      `  base_url: ${escapeDoubleQuotedYaml(jdgUrl)}`,
      `  model: ${escapeDoubleQuotedYaml(jdg.model.trim() || "d3-nano")}`,
      `  protocol: ${escapeDoubleQuotedYaml(jdg.protocol?.trim() || "auto")}`,
      `  api_key_env: ${escapeDoubleQuotedYaml(jdg.apiKeyEnv.trim() || "XPKM_JUDGE_API_KEY")}`,
      ...(jdg.apiKey.trim() ? [`  api_key: ${escapeDoubleQuotedYaml(jdg.apiKey.trim())}`] : []),
      ...(!isLoopbackHttpUrl(jdgUrl) ? ["  allow_remote: true"] : []),
    ];

    const nextYaml = [baseStripped, "", ...embLines, "", ...jdgLines, ""].filter((l, idx) => idx > 0 || l !== "").join("\n");
    // Strict pre-write validation so @local/config.yaml can never be corrupted!
    parseXpkmConfigYaml(nextYaml);
    await adapter.write(targetPath, nextYaml);
    await this.reload(false);
  }

  /**
   * Non-destructively sync non-secret `diary:` architecture settings into shared `@config/config.yaml`
   * so Python `xpkm.py` (`lint` / `index` / `stats`) shares the exact same diary shard & exemption rules,
   * while strictly filtering out any path protected by machine-local `blocked_paths`.
   */
  async syncSharedDiaryConfig(opts: {
    enabled: boolean;
    splitPeriod: string;
    templatePath?: string;
    diaryRoots: readonly string[];
    onlyDiaryRoots: readonly string[];
    exemptPaths: readonly string[];
  }): Promise<boolean> {
    if (!this.isReady() || this.isFailClosed()) return false;
    const adapter = this.#app.vault.adapter;
    const targetPath = "@config/config.yaml";
    if (!(await adapter.exists(targetPath))) return false;

    const cleanSafeList = (items: readonly string[]): string[] => {
      const out: string[] = [];
      const seen = new Set<string>();
      for (const raw of items) {
        const clean = raw.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim();
        if (!clean || seen.has(clean.toLowerCase())) continue;
        if (this.isPathBlocked(clean) || this.containsBlockedReference(clean)) continue;
        seen.add(clean.toLowerCase());
        out.push(clean);
      }
      return out;
    };

    const safeRoots = cleanSafeList(opts.diaryRoots);
    const safeOnlyRoots = cleanSafeList(opts.onlyDiaryRoots);
    const safeExempt = cleanSafeList(opts.exemptPaths);
    const rawTpl = (opts.templatePath ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim();
    const safeTpl =
      rawTpl && !this.isPathBlocked(rawTpl) && !this.containsBlockedReference(rawTpl)
        ? rawTpl
        : "@templates/diary.md";

    const fmtList = (key: string, arr: string[]): string[] =>
      arr.length === 0
        ? [`  ${key}: []`]
        : [`  ${key}:`, ...arr.map((v) => `    - ${escapeDoubleQuotedYaml(v)}`)];

    const diaryLines = [
      "diary:",
      `  enabled: ${opts.enabled ? "true" : "false"}`,
      '  dir_name: "diary"',
      `  split_period: ${escapeDoubleQuotedYaml(opts.splitPeriod || "month")}`,
      `  template: ${escapeDoubleQuotedYaml(safeTpl)}`,
      ...fmtList("roots", safeRoots),
      ...fmtList("only_diary_roots", safeOnlyRoots),
      ...fmtList("exempt_paths", safeExempt),
    ];

    const existing = await adapter.read(targetPath);
    const baseStripped = stripTopLevelYamlSections(existing, new Set(["diary"]));
    const nextYaml = `${[baseStripped, "", ...diaryLines].filter((l, idx) => idx > 0 || l !== "").join("\n")}\n`;
    if (nextYaml.replace(/\r\n/g, "\n").trim() === existing.replace(/\r\n/g, "\n").trim()) {
      return false;
    }
    parseXpkmConfigYaml(nextYaml);
    await adapter.write(targetPath, nextYaml);
    return true;
  }
}
