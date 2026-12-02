import { parse } from "@babel/parser";
import type { SourceCandidate, StagedChange } from "../shared/types";

const PARSER_PLUGINS = ["jsx", "typescript", "classProperties", "decorators-legacy", "dynamicImport", "topLevelAwait"] as const;

function escapeFor(candidate: SourceCandidate, value: string): string {
  if (candidate.kind === "json-string") return JSON.stringify(value).slice(1, -1);
  if (candidate.kind === "string-literal") {
    const quote = candidate.source[candidate.start - 1];
    return value
      .replace(/\\/g, "\\\\")
      .replace(new RegExp(quote === "'" ? "'" : '"', "g"), `\\${quote}`)
      .replace(/\n/g, "\\n");
  }
  if (candidate.kind === "template") return value.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
  if (candidate.kind === "html-attribute") {
    // Keep the attribute well-formed when the new value contains its quote character.
    const quote = candidate.source[candidate.start - 1];
    return quote === "'" ? value.replace(/'/g, "&#39;") : value.replace(/"/g, "&quot;");
  }
  if (candidate.kind === "jsx-text") return value.replace(/[{}<>]/g, (char) => `{${JSON.stringify(char)}}`);
  return value;
}

export function applyCandidate(source: string, candidate: SourceCandidate, nextValue: string): string {
  if (source.slice(candidate.start, candidate.end) !== candidate.source.slice(candidate.start, candidate.end)) {
    throw new Error("SOURCE_RANGE_CHANGED");
  }
  return `${source.slice(0, candidate.start)}${escapeFor(candidate, nextValue)}${source.slice(candidate.end)}`;
}

export function applyChanges(source: string, changes: StagedChange[]): string {
  let output = source;
  const sorted = [...changes].sort((a, b) => b.candidate.start - a.candidate.start);
  for (const change of sorted) output = applyCandidate(output, change.candidate, change.nextValue);
  return output;
}

export function validateSyntax(path: string, source: string): void {
  const extension = path.split(".").pop()?.toLowerCase();
  if (extension === "json") {
    JSON.parse(source);
    return;
  }
  if (["js", "jsx", "ts", "tsx", "mjs", "cjs"].includes(extension ?? "")) {
    parse(source, { sourceType: "unambiguous", plugins: [...PARSER_PLUGINS] });
  }
}

export function lineDiff(before: string, after: string, path: string): string {
  if (before === after) return "";
  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start += 1;
  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  const contextStart = Math.max(0, start - 2);
  const contextOldEnd = Math.min(oldLines.length - 1, oldEnd + 2);
  const contextNewEnd = Math.min(newLines.length - 1, newEnd + 2);
  const lines = [`--- a/${path}`, `+++ b/${path}`, `@@ -${contextStart + 1},${contextOldEnd - contextStart + 1} +${contextStart + 1},${contextNewEnd - contextStart + 1} @@`];
  for (let index = contextStart; index <= Math.max(contextOldEnd, contextNewEnd); index += 1) {
    const oldLine = oldLines[index];
    const newLine = newLines[index];
    if (oldLine === newLine && oldLine !== undefined) lines.push(` ${oldLine}`);
    else {
      if (oldLine !== undefined && index <= contextOldEnd) lines.push(`-${oldLine}`);
      if (newLine !== undefined && index <= contextNewEnd) lines.push(`+${newLine}`);
    }
  }
  return lines.join("\n");
}
