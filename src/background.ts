import { GithubClient, isNotFastForward, pollDeviceFlow, startDeviceFlow } from "./lib/github";
import { bindingForPage, defaultPathPrefix, deployBranchHint, rankRepositories, sameScope } from "./shared/site";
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
  if (message.startsWith("CONFLICT:") || isNotFastForward(error)) code = "CONFLICT";
  else if (KNOWN_CODES.has(message)) code = message;
  else if (status === 401) code = "AUTH_INVALID";
  else if (status === 403 || status === 429) code = /rate limit/iu.test(message) ? "RATE_LIMITED" : "NO_ACCESS";
  else if (status === 404) code = "REPO_NOT_FOUND";
  else if (/Failed to fetch|NetworkError/iu.test(message)) code = "OFFLINE";
  return { ok: false, error: message, code };
}

/**
 * The GitHub token. "Remember on this computer" keeps it in extension-only
 * local storage so a browser restart does not sign the user out; otherwise it
 * lives in session storage and is cleared when the browser closes.
 */
async function savedToken(): Promise<string> {
  return (await storage.session("githubToken", "")) || (await storage.local("githubTokenRemembered", ""));
}

async function client(): Promise<GithubClient> {
  const token = await savedToken();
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

/** Opens (or closes, if already open) the editor on a tab. */
async function activate(tabId: number): Promise<void> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (!/Cannot access|chrome:\/\/|vivaldi:\/\/|edge:\/\/|extensions gallery/iu.test(text)) throw error;
    throw new Error("PAGE_NOT_EDITABLE");
  }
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
        await activate(tabId);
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
        if (message.remember) await chrome.storage.local.set({ githubViewer: viewer, githubTokenRemembered: token });
        else {
          await chrome.storage.local.set({ githubViewer: viewer });
          await chrome.storage.local.remove("githubTokenRemembered");
        }
        return okay(viewer);
      }
      case "LOG_OUT":
        await chrome.storage.session.remove("githubToken");
        await chrome.storage.local.remove(["githubViewer", "githubTokenRemembered"]);
        return okay({ loggedOut: true });
      case "AUTH_STATUS": {
        const token = await savedToken();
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
      case "SUGGEST_REPOS":
        return okay(rankRepositories(await (await client()).repos(), message.pageUrl, message.title));
      case "LINK_SITE": {
        // One step: use the branch the address is built from when it says so,
        // else the repository's default branch.
        const github = await client();
        const [owner, repo] = message.fullName.split("/");
        let branch = message.branch;
        if (!branch) {
          const found = (await github.repos()).find((item) => item.full_name === message.fullName);
          const hint = deployBranchHint(message.pageUrl);
          const branches = hint ? (await github.branches(owner, repo)).map((item) => item.name) : [];
          branch = hint && branches.includes(hint) ? hint : found?.default_branch ?? "main";
        }
        const binding: RepositoryBinding = { id: crypto.randomUUID(), origin: new URL(message.pageUrl).origin, pathPrefix: defaultPathPrefix(message.pageUrl), owner, repo, branch, createdAt: Date.now() };
        const next = [...(await bindings()).filter((item) => !sameScope(item, binding)), binding];
        await chrome.storage.local.set({ bindings: next });
        return okay(binding);
      }
      case "SAVE_NOW": {
        // Stage and commit in one go, together with anything staged earlier.
        const binding = await bindingById(message.change.bindingId);
        const all = await stagedMap();
        const sameLocation = (item: StagedChange) => item.candidate.path === message.change.candidate.path && item.candidate.start === message.change.candidate.start;
        const pending = [...(all[binding.id] ?? []).filter((item) => !sameLocation(item)), message.change];
        const summary = pending.length === 1 ? `Update "${message.change.snapshot.value.slice(0, 50)}" with JimaViewer` : `Update ${pending.length} texts with JimaViewer`;
        const result = await (await client()).commit(binding, pending, message.mode, summary);
        all[binding.id] = [];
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
  // Right-click anywhere on a page to start editing; no need to open the popup.
  chrome.contextMenus.removeAll(() => {
    const hebrew = chrome.i18n.getUILanguage().toLowerCase().startsWith("he");
    chrome.contextMenus.create({ id: "jimaviewer-edit", title: hebrew ? "עריכת הדף עם JimaViewer" : "Edit this page with JimaViewer", contexts: ["page", "selection", "link", "image"] });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "jimaviewer-edit" && tab?.id) void activate(tab.id).catch(() => undefined);
});

// Keyboard shortcut (Alt+Shift+E by default; changeable on the extension shortcuts page).
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "toggle-editor" && tab?.id) void activate(tab.id).catch(() => undefined);
});
