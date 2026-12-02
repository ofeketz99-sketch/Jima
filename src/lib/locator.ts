import { parse } from "@babel/parser";
import type { Node } from "@babel/types";
import type { ElementSnapshot, MatchKind, SourceCandidate, SourceHint } from "../shared/types";

interface LocateInput {
  path: string;
  sha: string;
  source: string;
  snapshot: ElementSnapshot;
  hint?: SourceHint;
}

interface RawMatch {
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

function normalize(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function offsetToLocation(source: string, offset: number): { line: number; column: number } {
  const before = source.slice(0, offset);
  const lines = before.split("\n");
  return { line: lines.length, column: lines.at(-1)?.length ?? 0 };
}

function contextAt(source: string, offset: number): string {
  const lines = source.split("\n");
  const { line } = offsetToLocation(source, offset);
  return lines.slice(Math.max(0, line - 2), Math.min(lines.length, line + 1)).join("\n").trim();
}

function literalContentRange(source: string, start: number, end: number): [number, number] {
  const first = source[start];
  const last = source[end - 1];
  if ((first === '"' || first === "'" || first === "`") && last === first) return [start + 1, end - 1];
  return [start, end];
}

function collectAstMatches(source: string, value: string): RawMatch[] {
  const matches: RawMatch[] = [];
  const wanted = normalize(value);
  let ast: Node;
  try {
    ast = parse(source, { sourceType: "unambiguous", plugins: [...PARSER_PLUGINS], errorRecovery: true });
  } catch {
    return matches;
  }

  const seen = new WeakSet<object>();
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object" || seen.has(node as object)) return;
    seen.add(node as object);
    const current = node as Node & { value?: unknown; start?: number | null; end?: number | null };
    if (typeof current.start === "number" && typeof current.end === "number") {
      if (current.type === "StringLiteral" && typeof current.value === "string" && normalize(current.value) === wanted) {
        const [start, end] = literalContentRange(source, current.start, current.end);
        matches.push({ start, end, nodeStart: current.start, kind: "string-literal", value: current.value });
      } else if (current.type === "JSXText" && typeof current.value === "string" && normalize(current.value) === wanted) {
        const raw = source.slice(current.start, current.end);
        const leading = raw.match(/^\s*/u)?.[0].length ?? 0;
        const trailing = raw.match(/\s*$/u)?.[0].length ?? 0;
        matches.push({ start: current.start + leading, end: current.end - trailing, nodeStart: current.start, kind: "jsx-text", value: current.value.trim() });
      } else if (current.type === "TemplateElement") {
        const templateValue = (current as Node & { value?: { cooked?: string | null } }).value?.cooked;
        if (typeof templateValue === "string" && normalize(templateValue) === wanted) {
          matches.push({ start: current.start, end: current.end, nodeStart: current.start, kind: "template", value: templateValue });
        }
      }
    }
    for (const [key, child] of Object.entries(current)) {
      if (key === "loc" || key === "extra" || key === "tokens" || key === "comments") continue;
      if (Array.isArray(child)) child.forEach(visit);
      else visit(child);
    }
  };
  visit(ast);
  return matches;
}

function collectJsonMatches(source: string, value: string): RawMatch[] {
  try {
    JSON.parse(source);
  } catch {
    return [];
  }
  const encoded = JSON.stringify(value);
  const matches: RawMatch[] = [];
  let from = 0;
  while (from < source.length) {
    const index = source.indexOf(encoded, from);
    if (index < 0) break;
    matches.push({ start: index + 1, end: index + encoded.length - 1, nodeStart: index, kind: "json-string", value });
    from = index + encoded.length;
  }
  return matches;
}

function collectHtmlMatches(source: string, snapshot: ElementSnapshot): RawMatch[] {
  const wanted = snapshot.value;
  const matches: RawMatch[] = [];
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const attributeName = snapshot.kind === "label" ? "aria-label" : snapshot.kind;
  const patterns = snapshot.kind === "text"
    ? [{ regex: new RegExp(`>(\\s*)(${escaped})(\\s*)<`, "gu"), groupOffset: 1, kind: "html-text" as const }]
    : [{ regex: new RegExp(`\\b${attributeName}=(['\"])(?:${escaped})\\1`, "gu"), groupOffset: 0, kind: "html-attribute" as const }];
  for (const pattern of patterns) {
    let result: RegExpExecArray | null;
    while ((result = pattern.regex.exec(source))) {
      const relative = result[0].indexOf(wanted);
      matches.push({ start: result.index + relative, end: result.index + relative + wanted.length, nodeStart: result.index, kind: pattern.kind, value: wanted });
    }
  }
  return matches;
}

function score(path: string, source: string, match: RawMatch, snapshot: ElementSnapshot, hint?: SourceHint): number {
  let result = 0.72;
  const { line } = offsetToLocation(source, match.nodeStart);
  if (hint && path === hint.file) result += 0.22;
  if (hint && path === hint.file && Math.abs(line - hint.line) <= 2) result += 0.05;
  if (snapshot.id && contextAt(source, match.nodeStart).includes(snapshot.id)) result += 0.08;
  if (snapshot.classes.some((name) => name.length > 2 && contextAt(source, match.nodeStart).includes(name))) result += 0.04;
  if (snapshot.tagName && contextAt(source, match.nodeStart).toLowerCase().includes(`<${snapshot.tagName.toLowerCase()}`)) result += 0.04;
  if (match.kind === "html-text" || match.kind === "html-attribute") result += 0.02;
  return Math.min(1, result);
}

export function locateInSource(input: LocateInput): SourceCandidate[] {
  const { path, sha, source, snapshot, hint } = input;
  const extension = path.split(".").pop()?.toLowerCase();
  let raw: RawMatch[];
  if (extension === "json") raw = collectJsonMatches(source, snapshot.value);
  else if (extension === "html" || extension === "htm") raw = collectHtmlMatches(source, snapshot);
  else raw = collectAstMatches(source, snapshot.value);

  return raw.map((match, index) => {
    const { line, column } = offsetToLocation(source, match.start);
    const confidence = score(path, source, match, snapshot, hint);
    return {
      id: `${sha}:${match.start}:${index}`,
      path,
      line,
      column,
      start: match.start,
      end: match.end,
      kind: match.kind,
      confidence,
      context: contextAt(source, match.nodeStart),
      original: snapshot.value,
      fileSha: sha,
      source,
      explicit: Boolean(hint && path === hint.file && Math.abs(line - hint.line) <= 2),
    };
  });
}

export function rankCandidates(candidates: SourceCandidate[]): SourceCandidate[] {
  return [...candidates].sort((a, b) => b.confidence - a.confidence || a.path.localeCompare(b.path) || a.line - b.line);
}
