import { afterEach, describe, expect, it, vi } from "vitest";
import { GithubClient, searchablePaths } from "../src/lib/github";
import { decodeEntities, locateInSource, pathMatchesHint } from "../src/lib/locator";
import { applyChanges, validateSyntax } from "../src/lib/patcher";
import { contrast, sanitizeTheme, themeCss } from "../src/shared/theme";
import type { ElementSnapshot, RepositoryBinding, StagedChange } from "../src/shared/types";

afterEach(() => vi.unstubAllGlobals());

const snapshot = (value: string, overrides: Partial<ElementSnapshot> = {}): ElementSnapshot => ({
  tagName: "p",
  kind: "text",
  value,
  classes: [],
  attributes: {},
  domPath: "main > p",
  ...overrides,
});

const change = (candidate: ReturnType<typeof locateInSource>[number], nextValue: string): StagedChange => ({
  id: crypto.randomUUID(), bindingId: "b", pageUrl: "https://site.test", snapshot: snapshot(candidate.original), candidate, nextValue, createdAt: 1,
});

describe("locator: cases that used to return no match", () => {
  it("matches HTML text that wraps across lines and uses entities", () => {
    const source = `<section>\n  <p class="lead">\n    Save &amp; continue&nbsp;today\n  </p>\n</section>`;
    const [found] = locateInSource({ path: "index.html", sha: "s", source, snapshot: snapshot("Save & continue today") });
    expect(found?.kind).toBe("html-text");
    expect(source.slice(found.start, found.end)).toBe("Save &amp; continue&nbsp;today");
  });

  it("matches HTML attributes with spaces around = and entities", () => {
    const source = `<input type="email" placeholder = "name&#64;example.com">`;
    const [found] = locateInSource({ path: "index.html", sha: "s", source, snapshot: snapshot("name@example.com", { kind: "placeholder", tagName: "input" }) });
    expect(found?.kind).toBe("html-attribute");
  });

  it("does not confuse data-title or :title bindings with title", () => {
    const source = `<a data-title="Docs" :title="Docs" title="Docs">x</a>`;
    expect(locateInSource({ path: "a.vue", sha: "s", source, snapshot: snapshot("Docs", { kind: "title" }) })).toHaveLength(1);
  });

  it("finds JSON copy written with unicode escapes and skips keys", () => {
    const source = `{\n  "\\u05e9\\u05dc\\u05d5\\u05dd": "\\u05e9\\u05dc\\u05d5\\u05dd",\n  "nav": { "cta": "Start free" }\n}`;
    const hebrew = locateInSource({ path: "locales/he.json", sha: "s", source, snapshot: snapshot("שלום") });
    expect(hebrew).toHaveLength(1);
    expect(hebrew[0].kind).toBe("json-string");
    const updated = applyChanges(source, [change(hebrew[0], "היי")]);
    expect(JSON.parse(updated)["שלום"]).toBe("היי");
  });

  it("finds text in Vue templates and in their script block", () => {
    const source = `<template>\n  <h1>{{ title }}</h1>\n  <p>Fresh ideas</p>\n</template>\n<script setup lang="ts">\nconst title = "Big headline";\n</script>`;
    expect(locateInSource({ path: "src/Hero.vue", sha: "s", source, snapshot: snapshot("Fresh ideas") })[0]?.kind).toBe("html-text");
    const [script] = locateInSource({ path: "src/Hero.vue", sha: "s", source, snapshot: snapshot("Big headline", { tagName: "h1" }) });
    expect(script?.kind).toBe("string-literal");
    expect(source.slice(script.start, script.end)).toBe("Big headline");
  });

  it("finds prose in Markdown without matching inside longer words", () => {
    const source = `# Welcome home\n\nWelcome homeowners to the\nnew   site.`;
    expect(locateInSource({ path: "content/index.md", sha: "s", source, snapshot: snapshot("Welcome home") })).toHaveLength(1);
    expect(locateInSource({ path: "content/index.md", sha: "s", source, snapshot: snapshot("to the new site.") })).toHaveLength(1);
  });

  it("ignores invisible direction marks the browser reports around Hebrew", () => {
    const source = `export const A = () => <h2>מחירים</h2>`;
    expect(locateInSource({ path: "src/A.tsx", sha: "s", source, snapshot: snapshot("‏מחירים‏") })).toHaveLength(1);
  });

  it("does not treat a template with expressions as one editable string", () => {
    const source = "const a = `Hello ${name}`; const b = `Hello`;";
    const found = locateInSource({ path: "a.ts", sha: "s", source, snapshot: snapshot("Hello") });
    expect(found).toHaveLength(1);
    expect(found[0].start).toBe(source.lastIndexOf("Hello"));
  });

  it("accepts build hints recorded relative to a sub-project", () => {
    expect(pathMatchesHint("demo/src/main.tsx", "src/main.tsx")).toBe(true);
    expect(pathMatchesHint("src/main.tsx", "src/main.tsx")).toBe(true);
    expect(pathMatchesHint("other/xsrc/main.tsx", "src/main.tsx")).toBe(false);
    const source = `export const P = () => <main>\n<h1>Title</h1>\n</main>`;
    const [found] = locateInSource({ path: "demo/src/P.tsx", sha: "s", source, snapshot: snapshot("Title"), hint: { file: "src/P.tsx", line: 2, column: 0 } });
    expect(found.explicit).toBe(true);
  });

  it("decodes numeric and named entities", () => {
    expect(decodeEntities("&#x5e9;&#1500;&amp;&hellip;&unknown;")).toBe("של&…&unknown;");
  });
});

describe("patcher escaping", () => {
  it("keeps an attribute well-formed when the new value has its quote", () => {
    const source = `<a title="Old">x</a>`;
    const [found] = locateInSource({ path: "a.html", sha: "s", source, snapshot: snapshot("Old", { kind: "title" }) });
    expect(applyChanges(source, [change(found, `Say "hi"`)])).toBe(`<a title="Say &quot;hi&quot;">x</a>`);
  });

  it("escapes braces and angle brackets in JSX text", () => {
    const source = `export const A = () => <p>Old</p>`;
    const [found] = locateInSource({ path: "A.tsx", sha: "s", source, snapshot: snapshot("Old") });
    const updated = applyChanges(source, [change(found, "a {b} <c>")]);
    expect(() => validateSyntax("A.tsx", updated)).not.toThrow();
  });
});

describe("repository scan order", () => {
  it("puts likely source first and skips build output, locks and tests last", () => {
    const tree = [
      "aaa/notes.md", "docs/guide.md", "node_modules/x/index.js", "dist/app.js", "package-lock.json", "tests/a.test.ts",
      "src/components/Hero.tsx", "index.html", "locales/he.json", "src/app.min.js", "src/types.d.ts",
    ].map((path) => ({ path, sha: path, type: "blob", size: 100 }));
    const order = searchablePaths(tree);
    expect([...order.slice(0, 3)].sort()).toEqual(["index.html", "locales/he.json", "src/components/Hero.tsx"]);
    expect(order).not.toContain("node_modules/x/index.js");
    expect(order).not.toContain("dist/app.js");
    expect(order).not.toContain("package-lock.json");
    expect(order).not.toContain("src/app.min.js");
    expect(order.at(-1)).toBe("tests/a.test.ts");
  });
});

describe("GitHub discovery", () => {
  const binding: RepositoryBinding = { id: "b", origin: "https://site.test", owner: "o", repo: "r", branch: "feature", createdAt: 1 };
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  const b64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

  it("scans the tree when code search only returns stale paths", async () => {
    const files: Record<string, string> = {
      "src/Old.tsx": `export const A = () => <p>Something else</p>`,
      "src/Hero.tsx": `export const H = () => <h1>New headline</h1>`,
    };
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/git/trees/")) return json({ tree: Object.keys(files).map((path) => ({ path, sha: `sha-${path}`, type: "blob", size: 10 })) });
      if (url.includes("/search/code")) return json({ items: [{ path: "src/Old.tsx" }] });
      const blob = url.match(/\/git\/blobs\/sha-(.+)$/u);
      if (blob) return json({ sha: `sha-${blob[1]}`, encoding: "base64", content: b64(files[decodeURIComponent(blob[1])]) });
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const found = await new GithubClient("t").locate(binding, snapshot("New headline", { tagName: "h1" }));
    expect(found.map((item) => item.path)).toEqual(["src/Hero.tsx"]);
  });

  it("resolves a build hint that is relative to a sub-folder", async () => {
    const source = `export const H = () => <main>\n<h1>Mapped title</h1>\n</main>`;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/git/trees/")) return json({ tree: [{ path: "web/src/Hero.tsx", sha: "hero", type: "blob", size: 10 }] });
      if (url.includes("/git/blobs/hero")) return json({ sha: "hero", encoding: "base64", content: b64(source) });
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const found = await new GithubClient("t").locate(binding, snapshot("Mapped title", { tagName: "h1", sourceHint: { file: "src/Hero.tsx", line: 2, column: 0 } }));
    expect(found[0]).toMatchObject({ path: "web/src/Hero.tsx", explicit: true });
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/search/code"))).toBe(false);
  });
});

describe("interface theme", () => {
  it("rejects malformed stored values", () => {
    expect(sanitizeTheme({ mode: "neon", accent: "red;}body{" })).toEqual({ mode: "auto", accent: "#71e6b1" });
    expect(sanitizeTheme({ mode: "light", accent: "#ABCDEF" })).toEqual({ mode: "light", accent: "#abcdef" });
  });

  it("keeps accent-coloured text readable even for a pale accent on white", () => {
    const css = themeCss({ mode: "light", accent: "#fff3a0" }, ":root");
    const ink = css.match(/--sl-ink:(#[0-9a-f]{6})/u)![1];
    expect(contrast(ink, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("emits both palettes for auto mode", () => {
    const css = themeCss({ mode: "auto", accent: "#58a6ff" }, ".x");
    expect(css).toContain("prefers-color-scheme:light");
    expect(css).toContain("--sl-font:");
  });
});

describe("wrong-element guards", () => {
  it("never offers <title> or <script> text for a clicked element", () => {
    const source = `<html><head><title>מחשבונים פיננסיים</title><script>var a="x"</script></head><body><p class="product-subtitle">מחשבונים פיננסיים</p></body></html>`;
    const found = locateInSource({ path: "index.html", sha: "s", source, snapshot: snapshot("מחשבונים פיננסיים") });
    expect(found).toHaveLength(1);
    expect(source.slice(found[0].start - 30, found[0].start)).toContain("<p");
  });

  it("ranks a src file above a committed build output with the same text", async () => {
    const { demoteGeneratedCopies, rankCandidates } = await import("../src/lib/locator");
    const bundle = locateInSource({ path: "scripts/app.js", sha: "a", source: `var t="חיסכון"`, snapshot: snapshot("חיסכון") });
    const source = locateInSource({ path: "scripts/src/98-home.js", sha: "b", source: `var t="חיסכון"`, snapshot: snapshot("חיסכון") });
    const ranked = rankCandidates(demoteGeneratedCopies([...bundle, ...source]));
    expect(ranked[0].path).toBe("scripts/src/98-home.js");
    expect(ranked[1].confidence).toBeLessThan(0.9);
  });

  it("does not demote files of another type next to src", async () => {
    const { demoteGeneratedCopies } = await import("../src/lib/locator");
    const html = locateInSource({ path: "index.html", sha: "a", source: `<h1>Hi there</h1>`, snapshot: snapshot("Hi there", { tagName: "h1" }) });
    const tsx = locateInSource({ path: "src/App.tsx", sha: "b", source: `const a = <h1>Hi there</h1>`, snapshot: snapshot("Hi there", { tagName: "h1" }) });
    expect(demoteGeneratedCopies([...html, ...tsx])[0].confidence).toBe(html[0].confidence);
  });
});
