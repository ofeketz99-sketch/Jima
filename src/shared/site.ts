import type { RepositoryBinding } from "./types";

/**
 * The part of a site a binding covers. GitHub Pages project sites share one
 * origin (`user.github.io/HUB/`, `user.github.io/Other/`), so binding by origin
 * alone made every project there point at one repository, and saving a second
 * project silently replaced the first.
 */
export function defaultPathPrefix(pageUrl: string): string {
  const url = new URL(pageUrl);
  if (!url.hostname.endsWith(".github.io")) return "/";
  const first = url.pathname.split("/").filter(Boolean)[0];
  // A user/organisation site (`user.github.io` repo) lives at the root.
  return first && !first.includes(".") ? `/${first}/` : "/";
}

export function bindingPrefix(binding: Pick<RepositoryBinding, "pathPrefix">): string {
  return binding.pathPrefix || "/";
}

export function bindingLabel(binding: Pick<RepositoryBinding, "origin" | "pathPrefix">): string {
  const prefix = bindingPrefix(binding);
  return prefix === "/" ? binding.origin : `${binding.origin}${prefix}`;
}

/** The binding with the longest path prefix that covers the page, if any. */
export function bindingForPage(bindings: RepositoryBinding[], pageUrl: string): RepositoryBinding | undefined {
  const url = new URL(pageUrl);
  const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  return bindings
    .filter((binding) => binding.origin === url.origin && path.toLowerCase().startsWith(bindingPrefix(binding).toLowerCase()))
    .sort((a, b) => bindingPrefix(b).length - bindingPrefix(a).length)[0];
}

export function sameScope(a: RepositoryBinding, b: RepositoryBinding): boolean {
  return a.origin === b.origin && bindingPrefix(a).toLowerCase() === bindingPrefix(b).toLowerCase();
}

/**
 * The branch a deploy address is built from, when the address says so.
 * Netlify branch deploys look like `dev--anavfin.netlify.app`.
 */
export function deployBranchHint(pageUrl: string): string | null {
  const host = new URL(pageUrl).hostname;
  const netlify = host.match(/^([a-z0-9][a-z0-9-]*?)--[a-z0-9-]+\.netlify\.app$/iu);
  if (netlify && !/^deploy-preview-\d+$/iu.test(netlify[1]) && !/^[0-9a-f]{24}$/iu.test(netlify[1])) return netlify[1];
  return null;
}

export interface RepoSummary {
  full_name: string;
  name: string;
  owner?: { login: string };
  default_branch: string;
  homepage?: string | null;
  pushed_at?: string;
  permissions?: { push?: boolean };
}

export interface RepoSuggestion {
  fullName: string;
  defaultBranch: string;
  score: number;
  /** Why it was suggested, for the UI. */
  reason?: "pages" | "homepage" | "address" | "title";
}

const compact = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/gu, "");
const GENERIC_LABELS = new Set(["www", "app", "apps", "web", "site", "dev", "github", "io", "netlify", "vercel", "pages", "com", "net", "org", "co", "il"]);

/**
 * Orders the repositories the user can write to by how likely they are to
 * build the current page, so linking a site is one click instead of a search
 * through a list (a HUB page was once linked to the A.NAV repository).
 * A score of 80 or more is a confident match.
 */
export function rankRepositories(repos: RepoSummary[], pageUrl: string, title = ""): RepoSuggestion[] {
  const url = new URL(pageUrl);
  const host = url.hostname.toLowerCase();
  const firstSegment = url.pathname.split("/").filter(Boolean)[0] ?? "";
  const pagesOwner = host.endsWith(".github.io") ? host.slice(0, -".github.io".length) : null;
  // Labels of the address that can carry a project name: "dev--anavfin.netlify.app" → ["anavfin"].
  const labels = host.replace(/^[^.]*--/u, "").split(".").map(compact).filter((label) => label.length >= 3 && !GENERIC_LABELS.has(label));
  const compactTitle = compact(title);

  return repos
    .filter((repo) => repo.permissions?.push !== false)
    .map((repo) => {
      const owner = (repo.owner?.login ?? repo.full_name.split("/")[0]).toLowerCase();
      const name = compact(repo.name);
      let score = 0;
      let reason: RepoSuggestion["reason"];
      const raise = (value: number, why: RepoSuggestion["reason"]) => { if (value > score) { score = value; reason = why; } };
      if (pagesOwner && owner === pagesOwner) {
        if (firstSegment && name === compact(firstSegment)) raise(100, "pages");
        else if (repo.name.toLowerCase() === `${pagesOwner}.github.io`) raise(85, "pages");
      }
      if (repo.homepage) {
        try {
          const home = new URL(repo.homepage);
          if (home.origin === url.origin && url.pathname.toLowerCase().startsWith(home.pathname.toLowerCase())) raise(95, "homepage");
        } catch { /* not a URL */ }
      }
      if (name.length >= 3 && labels.some((label) => label === name)) raise(75, "address");
      else if (name.length >= 3 && labels.some((label) => label.includes(name))) raise(60, "address");
      if (name.length >= 3 && compactTitle.includes(name)) {
        // The title confirms an address match, or is a weak hint on its own.
        if (reason === "address") score = Math.min(90, score + 20);
        else raise(30, "title");
      }
      return { fullName: repo.full_name, defaultBranch: repo.default_branch, score, reason, pushed: Date.parse(repo.pushed_at ?? "") || 0 };
    })
    .sort((a, b) => b.score - a.score || b.pushed - a.pushed || a.fullName.localeCompare(b.fullName))
    .map(({ pushed: _pushed, ...suggestion }) => suggestion);
}
