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
