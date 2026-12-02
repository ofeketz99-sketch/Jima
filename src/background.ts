import { GithubClient, pollDeviceFlow, startDeviceFlow } from "./lib/github";
import { bindingForPage, sameScope } from "./shared/site";
import type { ApiResult, ExtensionMessage, RepositoryBinding, SavedOperation, StagedChange } from "./shared/types";

const storage = {
  async local<T>(key: string, fallback: T): Promise<T> {
    const result = await chrome.storage.local.get(key);
    return (result[key] as T | undefined) ?? fallback;
  },
  async session<T>(key: string, fallback: T): Promise<T> {
    const result = await chrome.storage.session.get(key);
    return (result[key] as T | undefined) ?? fallback;
  },
};

function okay<T>(data: T): ApiResult<T> {
  return { ok: true, data };
}

const KNOWN_CODES = new Set(["NOT_AUTHENTICATED", "SITE_NOT_CONNECTED", "BINDING_NOT_FOUND", "NO_STAGED_CHANGES", "PAGE_NOT_EDITABLE"]);

/** Gives the UI a stable code so it can explain the problem instead of echoing GitHub's text. */
function failure(error: unknown): ApiResult {
  const message = error instanceof Error ? error.message : String(error);
  const status = (error as { status?: number } | null)?.status;
  let code: string | undefined;
  if (message.startsWith("CONFLICT:")) code = "CONFLICT";
  else if (KNOWN_CODES.has(message)) code = message;
  else if (status === 401) code = "AUTH_INVALID";
  else if (status === 403 || status === 429) code = /rate limit/iu.test(message) ? "RATE_LIMITED" : "NO_ACCESS";
  else if (status === 404) code = "REPO_NOT_FOUND";
  else if (/Failed to fetch|NetworkError/iu.test(message)) code = "OFFLINE";
  return { ok: false, error: message, code };
}

async function client(): Promise<GithubClient> {
  const token = await storage.session("githubToken", "");
  if (!token) throw new Error("NOT_AUTHENTICATED");
  return new GithubClient(token);
}

async function bindings(): Promise<RepositoryBinding[]> {
  return storage.local("bindings", [] as RepositoryBinding[]);
}

async function bindingById(id: string): Promise<RepositoryBinding> {
  const found = (await bindings()).find((binding) => binding.id === id);
  if (!found) throw new Error("BINDING_NOT_FOUND");
  return found;
}

async function bindingForUrl(url: string): Promise<RepositoryBinding> {
  const found = bindingForPage(await bindings(), url);
  if (!found) throw new Error("SITE_NOT_CONNECTED");
  return found;
}

async function stagedMap(): Promise<Record<string, StagedChange[]>> {
  return storage.local("staged", {} as Record<string, StagedChange[]>);
}

async function handle(message: ExtensionMessage, sender: chrome.runtime.MessageSender): Promise<ApiResult> {
  try {
    switch (message.type) {
      case "ACTIVATE_TAB": {
        const tabId = message.tabId ?? sender.tab?.id;
        if (!tabId) throw new Error("TAB_NOT_FOUND");
        try {
          await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          if (!text.includes("Cannot access") && !text.includes("chrome://")) throw error;
          throw new Error("PAGE_NOT_EDITABLE");
        }
        return okay({ activated: true });
      }
      case "START_DEVICE_FLOW":
        return okay(await startDeviceFlow(message.clientId.trim()));
      case "POLL_DEVICE_FLOW": {
        const result = await pollDeviceFlow(message.clientId.trim(), message.deviceCode);
        if (result.access_token) {
          await chrome.storage.session.set({ githubToken: result.access_token });
          const viewer = await new GithubClient(result.access_token).viewer();
          await chrome.storage.local.set({ githubViewer: viewer });
        }
        return okay(result);
      }
      case "SET_TOKEN": {
        const token = message.token.trim();
        const viewer = await new GithubClient(token).viewer();
        await chrome.storage.session.set({ githubToken: token });
        await chrome.storage.local.set({ githubViewer: viewer });
        return okay(viewer);
      }
      case "LOG_OUT":
        await chrome.storage.session.remove("githubToken");
        await chrome.storage.local.remove("githubViewer");
        return okay({ loggedOut: true });
      case "AUTH_STATUS": {
        const token = await storage.session("githubToken", "");
        const viewer = await storage.local<{ login: string; avatar_url: string } | null>("githubViewer", null);
        return okay({ authenticated: Boolean(token), viewer });
      }
      case "LIST_REPOS":
        return okay(await (await client()).repos());
      case "LIST_BRANCHES":
        return okay(await (await client()).branches(message.owner, message.repo));
      case "LIST_BINDINGS":
        return okay(await bindings());
      case "SAVE_BINDING": {
        const all = await bindings();
        const next = [...all.filter((item) => item.id !== message.binding.id && !sameScope(item, message.binding)), message.binding];
        await chrome.storage.local.set({ bindings: next });
        return okay(next);
      }
      case "DELETE_BINDING": {
        const next = (await bindings()).filter((item) => item.id !== message.bindingId);
        await chrome.storage.local.set({ bindings: next });
        return okay(next);
      }
      case "LOCATE_SOURCE": {
        const binding = await bindingForUrl(message.pageUrl);
        const candidates = await (await client()).locate(binding, message.snapshot);
        return okay({ binding, candidates });
      }
      case "STAGE_CHANGE": {
        const all = await stagedMap();
        const current = all[message.change.bindingId] ?? [];
        const sameLocation = (item: StagedChange) => item.candidate.path === message.change.candidate.path && item.candidate.start === message.change.candidate.start;
        all[message.change.bindingId] = [...current.filter((item) => !sameLocation(item)), message.change];
        await chrome.storage.local.set({ staged: all });
        return okay(all[message.change.bindingId]);
      }
      case "LIST_STAGED": {
        const all = await stagedMap();
        return okay(all[message.bindingId] ?? []);
      }
      case "REMOVE_STAGED": {
        const all = await stagedMap();
        all[message.bindingId] = (all[message.bindingId] ?? []).filter((item) => item.id !== message.changeId);
        await chrome.storage.local.set({ staged: all });
        return okay(all[message.bindingId]);
      }
      case "CLEAR_STAGED": {
        const all = await stagedMap();
        all[message.bindingId] = [];
        await chrome.storage.local.set({ staged: all });
        return okay([]);
      }
      case "COMMIT_CHANGES": {
        const binding = await bindingById(message.bindingId);
        const all = await stagedMap();
        const pending = all[message.bindingId] ?? [];
        const result = await (await client()).commit(binding, pending, message.mode, message.message.trim() || "Update content with JimaViewer");
        all[message.bindingId] = [];
        const history = await storage.local("history", [] as SavedOperation[]);
        await chrome.storage.local.set({ staged: all, history: [result.operation, ...history].slice(0, 100) });
        return okay(result);
      }
      case "LIST_HISTORY":
        return okay(await storage.local("history", [] as SavedOperation[]));
      default:
        throw new Error("UNKNOWN_MESSAGE");
    }
  } catch (error) {
    return failure(error);
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  void handle(message, sender).then(sendResponse);
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  void chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
});
