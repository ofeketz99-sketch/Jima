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

  it("never reads GitHub through the browser cache, and rebuilds the commit once when the branch moved", async () => {
    const source = `export const title = "Old"`;
    const snapshot = { tagName: "h1", kind: "text" as const, value: "Old", classes: [], attributes: {}, domPath: "h1" };
    const candidate = locateInSource({ path: "src/copy.ts", sha: "file-sha", source, snapshot })[0];
    const change: StagedChange = { id: "1", bindingId: "b", pageUrl: "https://site.test", snapshot, candidate, nextValue: "New", createdAt: 1 };
    const binding: RepositoryBinding = { id: "b", origin: "https://site.test", owner: "owner", repo: "repo", branch: "main", createdAt: 1 };
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    let heads = 0;
    let patches = 0;
    const parents: string[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (url.includes("/contents/")) return json({ path: "src/copy.ts", sha: "file-sha", encoding: "base64", content: btoa(source) });
      if (url.includes("/git/blobs")) return json({ sha: "blob" });
      if (url.includes("/git/ref/heads/")) return json({ object: { sha: `head-${++heads}` } });
      if (url.includes("/git/commits/")) return json({ tree: { sha: "tree" } });
      if (url.includes("/git/trees")) return json({ sha: "new-tree" });
      if (url.endsWith("/git/commits") && method === "POST") {
        parents.push(JSON.parse(String(init.body)).parents[0]);
        return json({ sha: `commit-${parents.length}` });
      }
      if (url.includes("/git/refs/heads/") && method === "PATCH") {
        return ++patches === 1 ? json({ message: "Update is not a fast forward" }, 422) : json({});
      }
      throw new Error(`unexpected ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await new GithubClient("token").commit(binding, [change], "direct", "Change copy");
    expect(result.operation.commitSha).toBe("commit-2");
    expect(parents).toEqual(["head-1", "head-2"]);
    expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit).cache === "no-store")).toBe(true);
  });
});
