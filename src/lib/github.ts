import type { DeviceFlowStart, RepositoryBinding, SavedOperation, SourceCandidate, StagedChange } from "../shared/types";
import { applyChanges, validateSyntax } from "./patcher";
import { demoteGeneratedCopies, locateInSource, normalize, pathMatchesHint, rankCandidates, SEARCHABLE_EXTENSIONS } from "./locator";

const API = "https://api.github.com";
const ACCEPT = "application/vnd.github+json";

const MAX_CANDIDATES = 20;
const MAX_SCANNED_FILES = 600;
const MAX_FILE_BYTES = 750_000;

export interface TreeEntry {
  path: string;
  sha: string;
  type: string;
  size?: number;
}

// Decoded blob contents keyed by SHA, bounded so the service worker stays small.
const blobCache = new Map<string, string>();
let blobCacheChars = 0;
const BLOB_CACHE_LIMIT = 24_000_000;

function rememberBlob(sha: string, content: string): void {
  if (content.length > BLOB_CACHE_LIMIT / 4) return;
  blobCache.set(sha, content);
  blobCacheChars += content.length;
  for (const [key, value] of blobCache) {
    if (blobCacheChars <= BLOB_CACHE_LIMIT) break;
    blobCache.delete(key);
    blobCacheChars -= value.length;
  }
}

const IGNORED_DIRECTORY = /(^|\/)(?:node_modules|dist|build|out|coverage|\.next|\.nuxt|\.svelte-kit|\.output|\.vercel|\.netlify|\.cache|\.git|vendor|storybook-static|demo-dist|artifacts|backups?)(\/|$)/iu;
const IGNORED_FILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|tsconfig[^/]*\.json|\.eslintrc[^/]*|renovate\.json)$|\.(?:min\.[cm]?js|map|d\.ts)$/iu;
const LIKELY_SOURCE = /(^|\/)(?:src|app|pages|components|sections|layouts?|views|templates|content|public|site|www|static|locales?|i18n|lang|languages|translations|messages)(\/|$)/iu;
const LIKELY_COPY = /(^|\/)(?:locales?|i18n|lang|languages|translations|messages|content)(\/|$)/iu;
const UNLIKELY = /(^|\/)(?:tests?|__tests__|__mocks__|spec|e2e|cypress|playwright|fixtures|docs?|scripts|tools|\.github)(\/|$)|\.(?:test|spec|stories|story)\.[^/]+$/iu;

/**
 * Source files worth scanning, ordered so the usual homes of visible copy come
 * first. The old scan took the first 300 paths alphabetically, so in a larger
 * repository `src/` could be cut off entirely.
 */
export function searchablePaths(tree: TreeEntry[]): string[] {
  const priority = (path: string): number => {
    let value = path.split("/").length;
    if (/(^|\/)index\.html?$/iu.test(path)) value -= 30;
    if (LIKELY_COPY.test(path)) value -= 25;
    if (LIKELY_SOURCE.test(path)) value -= 20;
    if (UNLIKELY.test(path)) value += 40;
    if (/\.json$/iu.test(path) && !LIKELY_COPY.test(path)) value += 15;
    return value;
  };
  return tree
    .filter((entry) => {
      const extension = entry.path.split(".").pop()?.toLowerCase() ?? "";
      return entry.type === "blob" && SEARCHABLE_EXTENSIONS.has(extension) && !IGNORED_DIRECTORY.test(entry.path) && !IGNORED_FILE.test(entry.path) && (entry.size ?? 0) <= MAX_FILE_BYTES;
    })
    .map((entry) => ({ path: entry.path, rank: priority(entry.path) }))
    .sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path))
    .map((entry) => entry.path);
}

interface GithubFile {
  path: string;
  sha: string;
  content: string;
}

export interface CommitResult {
  operation: SavedOperation;
  changedFiles: string[];
}

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function decodeBase64(value: string): string {
  const binary = atob(value.replace(/\n/g, ""));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encodeBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export class GithubClient {
  constructor(private readonly token: string) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    // GitHub sends `Cache-Control: max-age=60` on reads, so a second save within
    // a minute got the branch head from before the first one from the browser
    // cache; its commit then had a stale parent and GitHub refused the update as
    // "Update is not a fast forward". Always ask GitHub itself.
    const response = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
      cache: "no-store",
      ...init,
      headers: {
        Accept: ACCEPT,
        "X-GitHub-Api-Version": "2022-11-28",
        Authorization: `Bearer ${this.token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({})) as { message?: string };
      const error = new Error(data.message || `GitHub request failed (${response.status})`) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }

  async viewer(): Promise<{ login: string; avatar_url: string }> {
    return this.request("/user");
  }

  async repos(): Promise<Array<{ id: number; full_name: string; name: string; owner: { login: string }; private: boolean; default_branch: string; homepage?: string | null; pushed_at?: string; permissions?: { push?: boolean } }>> {
    return this.request("/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member");
  }

  async branches(owner: string, repo: string): Promise<Array<{ name: string }>> {
    return this.request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`);
  }

  async file(binding: RepositoryBinding, path: string, ref = binding.branch): Promise<GithubFile> {
    const response = await this.request<{ path: string; sha: string; encoding: string; content: string }>(
      `/repos/${binding.owner}/${binding.repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`,
    );
    if (response.encoding !== "base64") throw new Error("UNSUPPORTED_GITHUB_ENCODING");
    return { path: response.path, sha: response.sha, content: decodeBase64(response.content) };
  }

  /** Reads a blob by SHA. Blobs never change, so results are cached while the worker lives. */
  private async blob(binding: RepositoryBinding, path: string, sha: string): Promise<GithubFile> {
    const cached = blobCache.get(sha);
    if (cached !== undefined) return { path, sha, content: cached };
    const response = await this.request<{ sha: string; encoding: string; content: string }>(`/repos/${binding.owner}/${binding.repo}/git/blobs/${sha}`);
    if (response.encoding !== "base64") throw new Error("UNSUPPORTED_GITHUB_ENCODING");
    const content = decodeBase64(response.content);
    rememberBlob(sha, content);
    return { path, sha, content };
  }

  private async tree(binding: RepositoryBinding): Promise<TreeEntry[]> {
    const tree = await this.request<{ tree: TreeEntry[] }>(
      `/repos/${binding.owner}/${binding.repo}/git/trees/${encodeURIComponent(binding.branch)}?recursive=1`,
    );
    return tree.tree.filter((entry) => entry.type === "blob");
  }

  async locate(binding: RepositoryBinding, snapshot: StagedChange["snapshot"]): Promise<SourceCandidate[]> {
    const hint = snapshot.sourceHint;
    let tree: TreeEntry[] = [];
    try {
      tree = await this.tree(binding);
    } catch {
      // Without a tree we can still read individual paths through the contents API.
    }
    const byPath = new Map(tree.map((entry) => [entry.path, entry]));
    const scanned = new Set<string>();
    const found: SourceCandidate[] = [];

    const scan = async (paths: string[], limit = Infinity): Promise<void> => {
      const queue = paths.filter((path) => !scanned.has(path)).slice(0, limit);
      queue.forEach((path) => scanned.add(path));
      const workers = Array.from({ length: Math.min(8, queue.length) }, async () => {
        while (queue.length && found.length < MAX_CANDIDATES) {
          const path = queue.shift();
          if (!path) break;
          try {
            const entry = byPath.get(path);
            const item = entry ? await this.blob(binding, path, entry.sha) : await this.file(binding, path);
            found.push(...locateInSource({ path: item.path, sha: item.sha, source: item.content, snapshot, hint }));
          } catch {
            // Binary, removed, or inaccessible files are intentionally skipped.
          }
        }
      });
      await Promise.all(workers);
    };

    // 1. Build mapping. The plugin may record a path relative to a sub-project
    //    (e.g. `src/App.tsx` for `web/src/App.tsx`), so match on the path suffix.
    if (hint) {
      const hinted = tree.length ? tree.filter((entry) => pathMatchesHint(entry.path, hint.file)).map((entry) => entry.path) : [hint.file];
      await scan(hinted);
      if (found.length) return rankCandidates(demoteGeneratedCopies(found)).slice(0, MAX_CANDIDATES);
    }

    // 2. GitHub code search. It only indexes the default branch and can lag behind
    //    pushes, so its paths are a shortcut, never the final answer.
    const query = normalize(snapshot.value).replace(/["\\]/gu, " ").trim().slice(0, 100);
    if (query.length >= 3) {
      try {
        const search = await this.request<{ items: Array<{ path: string }> }>(`/search/code?q=${encodeURIComponent(`"${query}" repo:${binding.owner}/${binding.repo}`)}&per_page=30`);
        const paths = search.items.map((item) => item.path).filter((path) => !tree.length || byPath.has(path));
        await scan(paths);
        if (found.length) return rankCandidates(demoteGeneratedCopies(found)).slice(0, MAX_CANDIDATES);
      } catch {
        // Search can be rate limited or unavailable; the tree scan below still runs.
      }
    }

    // 3. Deterministic scan, most likely locations first. Previously this only ran
    //    when search returned no paths at all, so a stale search hit meant "not found".
    if (tree.length) await scan(searchablePaths(tree), MAX_SCANNED_FILES);
    return rankCandidates(demoteGeneratedCopies(found)).slice(0, MAX_CANDIDATES);
  }

  private async ref(binding: RepositoryBinding, branch = binding.branch): Promise<{ object: { sha: string } }> {
    return this.request(`/repos/${binding.owner}/${binding.repo}/git/ref/heads/${encodeURIComponent(branch)}`);
  }

  async commit(binding: RepositoryBinding, staged: StagedChange[], mode: "pull-request" | "direct", message: string): Promise<CommitResult> {
    if (!staged.length) throw new Error("NO_STAGED_CHANGES");
    try {
      return await this.commitOnce(binding, staged, mode, message);
    } catch (error) {
      // The branch moved between reading its head and updating it (another
      // push landed). Build the commit again on the new head: the file SHA
      // checks run again, so a change to an edited file still stops the save.
      if (!isNotFastForward(error)) throw error;
      return this.commitOnce(binding, staged, mode, message);
    }
  }

  private async commitOnce(binding: RepositoryBinding, staged: StagedChange[], mode: "pull-request" | "direct", message: string): Promise<CommitResult> {
    const byPath = new Map<string, StagedChange[]>();
    for (const change of staged) {
      const pathChanges = byPath.get(change.candidate.path) ?? [];
      pathChanges.push(change);
      byPath.set(change.candidate.path, pathChanges);
    }
    const treeEntries: Array<{ path: string; mode: "100644"; type: "blob"; sha: string }> = [];

    for (const [path, changes] of byPath) {
      const current = await this.file(binding, path);
      const expected = changes[0].candidate.fileSha;
      if (current.sha !== expected) throw new Error(`CONFLICT:${path}`);
      const updated = applyChanges(current.content, changes);
      validateSyntax(path, updated);
      const blob = await this.request<{ sha: string }>(`/repos/${binding.owner}/${binding.repo}/git/blobs`, {
        method: "POST",
        body: JSON.stringify({ content: encodeBase64(updated), encoding: "base64" }),
      });
      treeEntries.push({ path, mode: "100644", type: "blob", sha: blob.sha });
    }

    const baseRef = await this.ref(binding);
    const baseCommit = await this.request<{ tree: { sha: string } }>(`/repos/${binding.owner}/${binding.repo}/git/commits/${baseRef.object.sha}`);
    const tree = await this.request<{ sha: string }>(`/repos/${binding.owner}/${binding.repo}/git/trees`, {
      method: "POST",
      body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree: treeEntries }),
    });
    const commit = await this.request<{ sha: string }>(`/repos/${binding.owner}/${binding.repo}/git/commits`, {
      method: "POST",
      body: JSON.stringify({ message, tree: tree.sha, parents: [baseRef.object.sha] }),
    });

    let branch = binding.branch;
    let prUrl: string | undefined;
    if (mode === "direct") {
      await this.request(`/repos/${binding.owner}/${binding.repo}/git/refs/heads/${encodeURIComponent(binding.branch)}`, {
        method: "PATCH",
        body: JSON.stringify({ sha: commit.sha, force: false }),
      });
    } else {
      branch = `jimaviewer/${new Date().toISOString().replace(/[:.]/g, "-")}`;
      await this.request(`/repos/${binding.owner}/${binding.repo}/git/refs`, {
        method: "POST",
        body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }),
      });
      const pr = await this.request<{ html_url: string }>(`/repos/${binding.owner}/${binding.repo}/pulls`, {
        method: "POST",
        body: JSON.stringify({ title: message, head: branch, base: binding.branch, body: "Created with JimaViewer after explicit visual review." }),
      });
      prUrl = pr.html_url;
    }

    const operation: SavedOperation = {
      id: crypto.randomUUID(),
      bindingId: binding.id,
      createdAt: Date.now(),
      branch,
      commitSha: commit.sha,
      prUrl,
      mode,
      summary: message,
    };
    return { operation, changedFiles: [...byPath.keys()] };
  }
}

/** GitHub's 422 when a branch update would drop commits (`force: false`). */
export function isNotFastForward(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  return status === 422 && /fast[- ]forward/iu.test(error instanceof Error ? error.message : String(error));
}

export async function startDeviceFlow(clientId: string): Promise<DeviceFlowStart> {
  const response = await fetch("https://github.com/login/device/code", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, scope: "repo read:user" }),
  });
  if (!response.ok) throw new Error(`DEVICE_FLOW_START_FAILED:${response.status}`);
  return response.json() as Promise<DeviceFlowStart>;
}

export async function pollDeviceFlow(clientId: string, deviceCode: string): Promise<{ access_token?: string; error?: string; error_description?: string }> {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, device_code: deviceCode, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }),
  });
  if (!response.ok) throw new Error(`DEVICE_FLOW_POLL_FAILED:${response.status}`);
  return response.json() as Promise<{ access_token?: string; error?: string; error_description?: string }>;
}
