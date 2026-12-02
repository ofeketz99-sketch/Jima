import { afterEach, describe, expect, it, vi } from "vitest";
import { GithubClient } from "../src/lib/github";
import { locateInSource } from "../src/lib/locator";
import type { RepositoryBinding, StagedChange } from "../src/shared/types";

afterEach(() => vi.unstubAllGlobals());

describe("GitHub safety", () => {
  it("stops before writing when the repository file SHA changed", async () => {
    const source = `export const title = "Old"`;
    const snapshot = { tagName: "h1", kind: "text" as const, value: "Old", classes: [], attributes: {}, domPath: "h1" };
    const candidate = locateInSource({ path: "src/copy.ts", sha: "original-sha", source, snapshot })[0];
    const change: StagedChange = { id: "1", bindingId: "b", pageUrl: "https://site.test", snapshot, candidate, nextValue: "New", createdAt: 1 };
    const binding: RepositoryBinding = { id: "b", origin: "https://site.test", owner: "owner", repo: "repo", branch: "main", createdAt: 1 };
    const encoded = btoa(source);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ path: "src/copy.ts", sha: "newer-sha", encoding: "base64", content: encoded }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(new GithubClient("token").commit(binding, [change], "pull-request", "Change copy")).rejects.toThrow("CONFLICT:src/copy.ts");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
