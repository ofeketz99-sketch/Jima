import { describe, expect, it } from "vitest";
import sourceLens from "../packages/vite-plugin-sourcelens/src/index";

describe("Vite mapping plugin", () => {
  it("adds source locations to native DOM elements but not React components", async () => {
    const plugin = sourceLens();
    (plugin.configResolved as (config: unknown) => void)({ root: "/project" });
    const result = await (plugin.transform as (code: string, id: string) => Promise<{ code: string } | null> | { code: string } | null)(
      `const Page=()=> <main><Widget/><h1>Hello</h1></main>`,
      "/project/src/Page.tsx",
    );
    expect(result?.code).toContain('data-sourcelens="src/Page.tsx:1:');
    expect(result?.code.match(/data-sourcelens/g)).toHaveLength(2);
  });
});
