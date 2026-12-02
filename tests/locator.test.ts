import { describe, expect, it } from "vitest";
import { locateInSource, rankCandidates } from "../src/lib/locator";
import { applyChanges, lineDiff, validateSyntax } from "../src/lib/patcher";
import type { ElementSnapshot, StagedChange } from "../src/shared/types";

const snapshot = (value: string, overrides: Partial<ElementSnapshot> = {}): ElementSnapshot => ({
  tagName: "h1",
  kind: "text",
  value,
  classes: ["hero-title"],
  attributes: {},
  domPath: "main > h1",
  ...overrides,
});

describe("source locator", () => {
  it("returns every JSX occurrence instead of guessing when Hebrew text is duplicated", () => {
    const source = `export function Page(){return <><h1 className="hero-title">המחשבות שלך – מסודרות</h1><footer>המחשבות שלך – מסודרות</footer></>}`;
    const found = locateInSource({ path: "src/Page.tsx", sha: "abc", source, snapshot: snapshot("המחשבות שלך – מסודרות") });
    expect(found).toHaveLength(2);
    expect(found.every((item) => item.kind === "jsx-text")).toBe(true);
    expect(source.slice(found[0].start, found[0].end)).toBe("המחשבות שלך – מסודרות");
  });

  it("uses an explicit build hint to rank the matching file", () => {
    const source = `export const Page = () => <main>\n  <h1>Readable title</h1>\n</main>`;
    const direct = locateInSource({ path: "src/Page.tsx", sha: "a", source, snapshot: snapshot("Readable title"), hint: { file: "src/Page.tsx", line: 2, column: 2 } });
    const other = locateInSource({ path: "src/Other.tsx", sha: "b", source, snapshot: snapshot("Readable title") });
    expect(rankCandidates([...other, ...direct])[0].path).toBe("src/Page.tsx");
    expect(rankCandidates([...other, ...direct])[0].explicit).toBe(true);
  });

  it("finds string values in variables, attributes, and translation JSON", () => {
    const tsx = `const label = "Save & continue <now>"; export const A=()=> <button title="Save & continue <now>">{label}</button>`;
    const json = `{\n  "cta": "Save & continue <now>"\n}`;
    expect(locateInSource({ path: "src/A.tsx", sha: "a", source: tsx, snapshot: snapshot("Save & continue <now>") })).toHaveLength(2);
    expect(locateInSource({ path: "src/en.json", sha: "b", source: json, snapshot: snapshot("Save & continue <now>") })[0].kind).toBe("json-string");
  });

  it("returns no match for dynamic content that is not in source", () => {
    const source = `export const Greeting = ({name}:{name:string}) => <h1>{name}</h1>`;
    expect(locateInSource({ path: "src/Greeting.tsx", sha: "a", source, snapshot: snapshot("Ada Lovelace") })).toEqual([]);
  });
});

describe("minimal patcher", () => {
  it("applies multiple changes from the end so offsets remain stable", () => {
    const source = `export const copy = { first: "Alpha", second: "Beta" }`;
    const alpha = locateInSource({ path: "copy.ts", sha: "s", source, snapshot: snapshot("Alpha") })[0];
    const beta = locateInSource({ path: "copy.ts", sha: "s", source, snapshot: snapshot("Beta") })[0];
    const makeChange = (candidate: typeof alpha, nextValue: string): StagedChange => ({ id: crypto.randomUUID(), bindingId: "b", pageUrl: "https://example.test", snapshot: snapshot(candidate.original), candidate, nextValue, createdAt: 1 });
    const updated = applyChanges(source, [makeChange(alpha, "First"), makeChange(beta, "Second")]);
    expect(updated).toContain(`first: "First"`);
    expect(updated).toContain(`second: "Second"`);
    expect(() => validateSyntax("copy.ts", updated)).not.toThrow();
    expect(lineDiff(source, updated, "copy.ts")).toContain("+++ b/copy.ts");
  });

  it("escapes quotes without reformatting the file", () => {
    const source = `export const message = 'Don\\'t stop'`;
    const candidate = locateInSource({ path: "message.ts", sha: "s", source, snapshot: snapshot("Don't stop") })[0];
    const change: StagedChange = { id: "1", bindingId: "b", pageUrl: "x", snapshot: snapshot("Don't stop"), candidate, nextValue: "It's ready", createdAt: 1 };
    const updated = applyChanges(source, [change]);
    expect(updated).toBe(`export const message = 'It\\'s ready'`);
  });
});
