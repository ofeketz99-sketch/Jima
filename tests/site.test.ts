import { describe, expect, it } from "vitest";
import { bindingForPage, bindingLabel, defaultPathPrefix, sameScope } from "../src/shared/site";
import type { RepositoryBinding } from "../src/shared/types";

const bind = (repo: string, origin: string, pathPrefix?: string): RepositoryBinding => ({ id: repo, origin, pathPrefix, owner: "o", repo, branch: "main", createdAt: 1 });

describe("site scope", () => {
  it("scopes GitHub Pages project sites to their folder", () => {
    expect(defaultPathPrefix("https://user.github.io/HUB/a-nav/")).toBe("/HUB/");
    expect(defaultPathPrefix("https://user.github.io/")).toBe("/");
    expect(defaultPathPrefix("https://user.github.io/index.html")).toBe("/");
    expect(defaultPathPrefix("https://example.com/blog/post")).toBe("/");
  });

  it("picks the binding for the project the page belongs to", () => {
    const all = [bind("HUB", "https://user.github.io", "/HUB/"), bind("Jima", "https://user.github.io", "/Jima/"), bind("site", "https://example.com")];
    expect(bindingForPage(all, "https://user.github.io/HUB/a-nav/")?.repo).toBe("HUB");
    expect(bindingForPage(all, "https://user.github.io/HUB")?.repo).toBe("HUB");
    expect(bindingForPage(all, "https://user.github.io/Jima/demo/")?.repo).toBe("Jima");
    expect(bindingForPage(all, "https://user.github.io/Other/")).toBeUndefined();
    expect(bindingForPage(all, "https://example.com/any/page")?.repo).toBe("site");
  });

  it("keeps bindings saved before scopes existed working for the whole origin", () => {
    const legacy = [bind("HUB", "https://user.github.io")];
    expect(bindingForPage(legacy, "https://user.github.io/HUB/a-nav/")?.repo).toBe("HUB");
    expect(bindingLabel(legacy[0])).toBe("https://user.github.io");
  });

  it("lets two projects on one origin coexist", () => {
    expect(sameScope(bind("a", "https://user.github.io", "/HUB/"), bind("b", "https://user.github.io", "/Jima/"))).toBe(false);
    expect(sameScope(bind("a", "https://user.github.io", "/HUB/"), bind("b", "https://user.github.io", "/hub/"))).toBe(true);
  });
});

describe("deploy branch hint", () => {
  it("reads the branch from Netlify branch-deploy addresses only", async () => {
    const { deployBranchHint } = await import("../src/shared/site");
    expect(deployBranchHint("https://dev--anavfin.netlify.app/")).toBe("dev");
    expect(deployBranchHint("https://feature-x--site.netlify.app/a")).toBe("feature-x");
    expect(deployBranchHint("https://anavfin.netlify.app/")).toBeNull();
    expect(deployBranchHint("https://deploy-preview-12--site.netlify.app/")).toBeNull();
    expect(deployBranchHint("https://user.github.io/HUB/")).toBeNull();
  });
});
