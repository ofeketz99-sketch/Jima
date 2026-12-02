import { parse, parseExpression } from "@babel/parser";
import type { Node } from "@babel/types";
import type { ElementSnapshot, MatchKind, SourceCandidate, SourceHint } from "../shared/types";

interface LocateInput {
  path: string;
  sha: string;
  source: string;
  snapshot: ElementSnapshot;
  hint?: SourceHint;
}

const HIDDEN_TEXT_TAGS = new Set(["title", "script", "style", "noscript", "template"]);

interface RawMatch {
  /** Enclosing tag for markup text, when known. */
  tag?: string;
  start: number;
  end: number;
  kind: MatchKind;
  value: string;
  nodeStart: number;
}

const PARSER_PLUGINS = [
  "jsx",
  "typescript",
  "classProperties",
  "decorators-legacy",
  "dynamicImport",
  "topLevelAwait",
] as const;

/** File types whose markup is matched as HTML (text between tags and quoted attributes). */
const MARKUP_EXTENSIONS = new Set(["html", "htm", "vue", "svelte", "astro", "php", "hbs", "handlebars", "njk", "liquid", "erb", "ejs"]);
/** File types matched as plain prose (whitespace-tolerant exact text). */
const TEXT_EXTENSIONS = new Set(["md", "mdx", "markdown", "yml", "yaml", "txt"]);
const SCRIPT_EXTENSIONS = new Set(["js", "jsx", "ts", "tsx", "mjs", "cjs", "mts", "cts"]);

export const SEARCHABLE_EXTENSIONS = new Set([...SCRIPT_EXTENSIONS, ...MARKUP_EXTENSIONS, ...TEXT_EXTENSIONS, "json"]);

/**
 * Canonical form used on both sides of a comparison: Unicode NFC, no invisible
 * bidi/zero-width marks (frequent around Hebrew), collapsed whitespace.
 */
export function normalize(value: string): string {
  return value.normalize("NFC").replace(/[​-‏⁦-⁩﻿]/gu, "").replace(/\s+/gu, " ").trim();
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", copy: "©", reg: "®", trade: "™",
  shy: "­", middot: "·", bull: "•", times: "×", euro: "€", shekel: "₪", lrm: "‎", rlm: "‏",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

function lineStarts(source: string): number[] {
  const starts = [0];
  for (let index = source.indexOf("\n"); index >= 0; index = source.indexOf("\n", index + 1)) starts.push(index + 1);
  return starts;
}

function offsetToLocation(starts: number[], offset: number): { line: number; column: number } {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return { line: low + 1, column: offset - starts[low] };
}

function contextAt(source: string, starts: number[], offset: number): string {
  const { line } = offsetToLocation(starts, offset);
  const from = starts[Math.max(0, line - 2)];
  const to = line + 1 < starts.length ? starts[line + 1] : source.length;
  return source.slice(from, to).trim();
}

function literalContentRange(source: string, start: number, end: number): [number, number] {
  const first = source[start];
  const last = source[end - 1];
  if ((first === '"' || first === "'" || first === "`") && last === first) return [start + 1, end - 1];
  return [start, end];
}

function trimmedRange(source: string, start: number, end: number): [number, number] {
  const raw = source.slice(start, end);
  const leading = raw.match(/^\s*/u)?.[0].length ?? 0;
  const trailing = raw.match(/\s*$/u)?.[0].length ?? 0;
  return [start + leading, Math.max(start + leading, end - trailing)];
}

type Walkable = Node & { value?: unknown; start?: number | null; end?: number | null; expressions?: unknown[]; quasis?: Array<Node & { value?: { cooked?: string | null }; start?: number | null; end?: number | null }> };

function walkStrings(ast: unknown, wanted: string, offset: number, source: string, kind: "string-literal" | "json-string"): RawMatch[] {
  const matches: RawMatch[] = [];
  const seen = new WeakSet<object>();
  const visit = (node: unknown, key: string, parentType: string | undefined): void => {
    if (!node || typeof node !== "object" || seen.has(node as object)) return;
    seen.add(node as object);
    const current = node as Walkable;
    if (typeof current.start === "number" && typeof current.end === "number") {
      const start = current.start + offset;
      const end = current.end + offset;
      // Object keys and module specifiers are identifiers, not visible copy.
      const isKey = key === "key" && /Property|Method/u.test(parentType ?? "");
      const isModuleSource = key === "source" && /Import|Export/u.test(parentType ?? "");
      if (current.type === "StringLiteral" && typeof current.value === "string" && !isKey && !isModuleSource && normalize(current.value) === wanted) {
        const [from, to] = literalContentRange(source, start, end);
        matches.push({ start: from, end: to, nodeStart: start, kind, value: current.value });
      } else if (current.type === "JSXText" && typeof current.value === "string" && normalize(current.value) === wanted) {
        const [from, to] = trimmedRange(source, start, end);
        matches.push({ start: from, end: to, nodeStart: start, kind: "jsx-text", value: current.value.trim() });
      } else if (current.type === "TemplateLiteral" && current.expressions?.length === 0 && current.quasis?.length === 1) {
        // Only expression-free templates are a single editable string.
        const quasi = current.quasis[0];
        const cooked = quasi.value?.cooked;
        if (typeof cooked === "string" && normalize(cooked) === wanted && typeof quasi.start === "number" && typeof quasi.end === "number") {
          matches.push({ start: quasi.start + offset, end: quasi.end + offset, nodeStart: start, kind: "template", value: cooked });
        }
      }
    }
    for (const [childKey, child] of Object.entries(current)) {
      if (childKey === "loc" || childKey === "extra" || childKey === "tokens" || childKey === "comments" || childKey === "leadingComments" || childKey === "trailingComments") continue;
      if (Array.isArray(child)) child.forEach((item) => visit(item, childKey, current.type));
      else visit(child, childKey, current.type);
    }
  };
  visit(ast, "", undefined);
  return matches;
}

function collectAstMatches(source: string, wanted: string, offset = 0, fullSource = source): RawMatch[] {
  let ast: Node;
  try {
    ast = parse(source, { sourceType: "unambiguous", plugins: [...PARSER_PLUGINS], errorRecovery: true });
  } catch {
    try {
      // Plain JS that is not valid TypeScript (e.g. `<T>` casts, legacy syntax).
      ast = parse(source, { sourceType: "unambiguous", plugins: ["jsx", "decorators-legacy"], errorRecovery: true });
    } catch {
      return [];
    }
  }
  return walkStrings(ast, wanted, offset, fullSource, "string-literal");
}

function collectJsonMatches(source: string, wanted: string): RawMatch[] {
  // Parse instead of searching for JSON.stringify(value): files may escape
  // characters differently (א, \/), wrap long lines, or contain a BOM.
  const body = source.replace(/^﻿/u, "");
  const shift = source.length - body.length;
  try {
    const ast = parseExpression(body, { plugins: [] });
    return walkStrings(ast, wanted, shift, source, "json-string");
  } catch {
    return [];
  }
}

function attributeNameFor(kind: ElementSnapshot["kind"]): string | null {
  if (kind === "text") return null;
  if (kind === "label") return "aria-label";
  return kind;
}

function collectMarkupMatches(source: string, snapshot: ElementSnapshot, wanted: string): RawMatch[] {
  const matches: RawMatch[] = [];
  const attribute = attributeNameFor(snapshot.kind);
  if (!attribute) {
    // Text between tags, compared after entity decoding and whitespace collapsing,
    // so indentation, line breaks and &amp;/&nbsp; in the file no longer block a match.
    const text = />([^<>]+)</gu;
    let result: RegExpExecArray | null;
    while ((result = text.exec(source))) {
      const rawStart = result.index + 1;
      const rawEnd = rawStart + result[1].length;
      if (normalize(decodeEntities(result[1])) !== wanted) continue;
      // The tag whose `>` opens this text, e.g. "p" for `<p class="x">text`.
      const opening = source.slice(source.lastIndexOf("<", result.index), result.index + 1).match(/^<([a-z][\w-]*)/iu);
      const tag = opening?.[1].toLowerCase();
      // <title>, <script>, <style> text is never what was clicked on the page
      // (a click on "מחשבונים פיננסיים" once patched a <title> in a backup file).
      if (tag && HIDDEN_TEXT_TAGS.has(tag) && tag !== snapshot.tagName.toLowerCase()) continue;
      const [start, end] = trimmedRange(source, rawStart, rawEnd);
      matches.push({ start, end, nodeStart: result.index, kind: "html-text", value: source.slice(start, end), tag });
      text.lastIndex = rawEnd;
    }
  } else {
    // `attribute` is one of a fixed set of plain names, safe inside a pattern.
    const pattern = new RegExp(`(?<![\\w:@.-])${attribute}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "giu");
    let result: RegExpExecArray | null;
    while ((result = pattern.exec(source))) {
      if (normalize(decodeEntities(result[2])) !== wanted) continue;
      const start = result.index + result[0].length - 1 - result[2].length;
      matches.push({ start, end: start + result[2].length, nodeStart: result.index, kind: "html-attribute", value: result[2] });
    }
  }

  // Strings inside <script> blocks and Astro front matter (Vue/Svelte/Astro/HTML).
  const scripts = /<script\b[^>]*>([\s\S]*?)<\/script>/giu;
  let script: RegExpExecArray | null;
  while ((script = scripts.exec(source))) {
    const bodyStart = script.index + script[0].indexOf(">") + 1;
    matches.push(...collectAstMatches(script[1], wanted, bodyStart, source));
  }
  const frontMatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---/u);
  if (frontMatter) matches.push(...collectAstMatches(frontMatter[1], wanted, frontMatter[0].indexOf(frontMatter[1]), source));
  return matches;
}

function collectTextMatches(source: string, wanted: string): RawMatch[] {
  if (!wanted) return [];
  const words = wanted.split(" ").map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${words.join("\\s+")}(?![\\p{L}\\p{N}])`, "gu");
  const normalizedSource = source.normalize("NFC");
  if (normalizedSource.length !== source.length) return [];
  const matches: RawMatch[] = [];
  let result: RegExpExecArray | null;
  while ((result = pattern.exec(normalizedSource))) {
    matches.push({ start: result.index, end: result.index + result[0].length, nodeStart: result.index, kind: "text", value: result[0] });
  }
  return matches;
}

function score(path: string, source: string, starts: number[], match: RawMatch, snapshot: ElementSnapshot, hint?: SourceHint): number {
  let result = match.kind === "text" ? 0.62 : 0.72;
  const { line } = offsetToLocation(starts, match.nodeStart);
  const hinted = Boolean(hint && pathMatchesHint(path, hint.file));
  if (hinted) result += 0.22;
  if (hinted && hint && Math.abs(line - hint.line) <= 2) result += 0.05;
  const context = contextAt(source, starts, match.nodeStart);
  if (snapshot.id && context.includes(snapshot.id)) result += 0.08;
  if (snapshot.classes.some((name) => name.length > 2 && context.includes(name))) result += 0.04;
  if (snapshot.tagName && context.toLowerCase().includes(`<${snapshot.tagName.toLowerCase()}`)) result += 0.04;
  if (match.kind === "html-text" || match.kind === "html-attribute") result += 0.02;
  if (match.tag && snapshot.tagName) result += match.tag === snapshot.tagName.toLowerCase() ? 0.06 : -0.06;
  return Math.min(1, result);
}

/** A build hint may be relative to a sub-project root (e.g. `src/App.tsx` for `web/src/App.tsx`). */
export function pathMatchesHint(path: string, hintFile: string): boolean {
  const clean = hintFile.replace(/^\.?\//u, "");
  return path === clean || path.endsWith(`/${clean}`);
}

export function locateInSource(input: LocateInput): SourceCandidate[] {
  const { path, sha, source, snapshot, hint } = input;
  const wanted = normalize(snapshot.value);
  if (!wanted) return [];
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  let raw: RawMatch[];
  if (extension === "json") raw = collectJsonMatches(source, wanted);
  else if (MARKUP_EXTENSIONS.has(extension)) raw = collectMarkupMatches(source, snapshot, wanted);
  else if (TEXT_EXTENSIONS.has(extension)) raw = snapshot.kind === "text" ? collectTextMatches(source, wanted) : [];
  else raw = collectAstMatches(source, wanted);

  // The same range can be reached twice (e.g. a script block that is also scanned as markup).
  const unique = [...new Map(raw.map((match) => [`${match.start}:${match.end}`, match])).values()];
  const starts = lineStarts(source);
  return unique.map((match, index) => {
    const { line, column } = offsetToLocation(starts, match.start);
    const { line: nodeLine } = offsetToLocation(starts, match.nodeStart);
    const confidence = score(path, source, starts, match, snapshot, hint);
    return {
      id: `${sha}:${match.start}:${index}`,
      path,
      line,
      column,
      start: match.start,
      end: match.end,
      kind: match.kind,
      confidence,
      context: contextAt(source, starts, match.nodeStart),
      original: snapshot.value,
      fileSha: sha,
      source,
      explicit: Boolean(hint && pathMatchesHint(path, hint.file) && Math.abs(nodeLine - hint.line) <= 2),
    };
  });
}

/**
 * Many sites commit a build output next to its sources (A.NAV concatenates
 * scripts/src/*.js into scripts/app.js). Editing the output is overwritten by
 * the next build, so when the same text is also found under a `src/` folder,
 * output files of the same type in that folder's parent rank lower.
 */
export function demoteGeneratedCopies(candidates: SourceCandidate[]): SourceCandidate[] {
  const extension = (path: string) => path.split(".").pop()?.toLowerCase() ?? "";
  const sourceRoots: Array<{ parent: string; extension: string }> = [];
  for (const item of candidates) {
    const found = item.path.match(/^(.*?\/)?src\//u);
    if (found) sourceRoots.push({ parent: found[1] ?? "", extension: extension(item.path) });
  }
  if (!sourceRoots.length) return candidates;
  return candidates.map((item) => {
    if (/^(.*?\/)?src\//u.test(item.path)) return item;
    const generated = sourceRoots.some((root) => root.extension === extension(item.path) && item.path.startsWith(root.parent));
    return generated ? { ...item, confidence: Math.max(0, item.confidence - 0.3) } : item;
  });
}

export function rankCandidates(candidates: SourceCandidate[]): SourceCandidate[] {
  return [...candidates].sort((a, b) => b.confidence - a.confidence || a.path.localeCompare(b.path) || a.line - b.line);
}
