import { describe, expect, it } from "vitest";
import jimaViewer from "../packages/vite-plugin-jimaviewer/src/index";

describe("Vite mapping plugin", () => {
  it("adds source locations to native DOM elements but not React components", async () => {
    const plugin = jimaViewer();
    (plugin.configResolved as (config: unknown) => void)({ root: "/project" });
    const result = await (plugin.transform as (code: string, id: string) => Promise<{ code: string } | null> | { code: string } | null)(
      `const Page=()=> <main><Widget/><h1>Hello</h1></main>`,
      "/project/src/Page.tsx",
    );
    expect(result?.code).toContain('data-jimaviewer="src/Page.tsx:1:');
    expect(result?.code.match(/data-jimaviewer/g)).toHaveLength(2);
  });
});
