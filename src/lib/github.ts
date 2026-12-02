import type { DeviceFlowStart, RepositoryBinding, SavedOperation, SourceCandidate, StagedChange } from "../shared/types";
import { applyChanges, validateSyntax } from "./patcher";
import { locateInSource, rankCandidates } from "./locator";

const API = "https://api.github.com";
const ACCEPT = "application/vnd.github+json";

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
    const response = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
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

  async repos(): Promise<Array<{ id: number; full_name: string; private: boolean; default_branch: string; permissions?: { push?: boolean } }>> {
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

  private async searchablePaths(binding: RepositoryBinding): Promise<string[]> {
    const tree = await this.request<{ tree: Array<{ path: string; type: string; size?: number }> }>(
      `/repos/${binding.owner}/${binding.repo}/git/trees/${encodeURIComponent(binding.branch)}?recursive=1`,
    );
    const accepted = /\.(?:html?|jsx?|tsx?|json|mdx?)$/iu;
    const ignored = /(^|\/)(?:node_modules|dist|build|coverage|\.next|vendor)(\/|$)/u;
    return tree.tree
      .filter((entry) => entry.type === "blob" && accepted.test(entry.path) && !ignored.test(entry.path) && (entry.size ?? 0) <= 512_000)
      .slice(0, 300)
      .map((entry) => entry.path);
  }

  async locate(binding: RepositoryBinding, snapshot: StagedChange["snapshot"]): Promise<SourceCandidate[]> {
    if (snapshot.sourceHint) {
      try {
        const hinted = await this.file(binding, snapshot.sourceHint.file);
        const direct = locateInSource({ path: hinted.path, sha: hinted.sha, source: hinted.content, snapshot, hint: snapshot.sourceHint });
        if (direct.length) return rankCandidates(direct);
      } catch {
        // A stale or malformed build hint falls through to universal discovery.
      }
    }

    let paths: string[] = [];
    try {
      const query = encodeURIComponent(`\"${snapshot.value.slice(0, 120)}\" repo:${binding.owner}/${binding.repo}`);
      const search = await this.request<{ items: Array<{ path: string }> }>(`/search/code?q=${query}&per_page=50`);
      paths = search.items.map((item) => item.path);
    } catch {
      // Code search can be unavailable for a newly pushed branch. Tree scanning is slower but deterministic.
    }
    if (!paths.length) paths = await this.searchablePaths(binding);

    const all: SourceCandidate[] = [];
    const queue = [...new Set(paths)];
    const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
      while (queue.length) {
        const path = queue.shift();
        if (!path) break;
        try {
          const item = await this.file(binding, path);
          all.push(...locateInSource({ path: item.path, sha: item.sha, source: item.content, snapshot }));
          if (all.length >= 20) break;
        } catch {
          // Binary, removed, or inaccessible files are intentionally skipped.
        }
      }
    });
    await Promise.all(workers);
    return rankCandidates(all).slice(0, 20);
  }

  private async ref(binding: RepositoryBinding, branch = binding.branch): Promise<{ object: { sha: string } }> {
    return this.request(`/repos/${binding.owner}/${binding.repo}/git/ref/heads/${encodeURIComponent(branch)}`);
  }

  async commit(binding: RepositoryBinding, staged: StagedChange[], mode: "pull-request" | "direct", message: string): Promise<CommitResult> {
    if (!staged.length) throw new Error("NO_STAGED_CHANGES");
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
