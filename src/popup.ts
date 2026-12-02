import type { ApiResult, ExtensionMessage, RepositoryBinding, SavedOperation } from "./shared/types";
import { errorText, themeLabels } from "./shared/i18n";
import { bindingForPage, bindingLabel, defaultPathPrefix, deployBranchHint } from "./shared/site";
import { DEFAULT_THEME, loadTheme, onThemeChange, saveTheme, THEME_CONTROLS_CSS, themeControlsHtml, themeCss, themeFromEvent, type UiTheme } from "./shared/theme";

const app = document.querySelector<HTMLElement>("#app")!;
const themeStyle = document.head.appendChild(document.createElement("style"));
const controlsStyle = document.head.appendChild(document.createElement("style"));
controlsStyle.textContent = THEME_CONTROLS_CSS;
let theme: UiTheme = { ...DEFAULT_THEME };
/** Branch the current page's address is built from (Netlify branch deploys), if known. */
let siteBranch: string | null = null;

function appearanceCard(): string {
  return `<h2>Interface colors</h2><div class="card" id="appearance">${themeControlsHtml(theme, themeLabels("en"))}</div>`;
}

function applyTheme(next: UiTheme): void {
  theme = next;
  themeStyle.textContent = themeCss(theme, ":root");
  const card = document.querySelector<HTMLElement>("#appearance");
  if (card) card.innerHTML = themeControlsHtml(theme, themeLabels("en"));
}

function onThemeEvent(event: Event): boolean {
  const next = themeFromEvent(event, theme);
  if (!next) return false;
  applyTheme(next);
  void saveTheme(next);
  return true;
}
const send = async <T>(message: ExtensionMessage): Promise<T> => {
  const response = await chrome.runtime.sendMessage(message) as ApiResult<T>;
  if (!response.ok) throw Object.assign(new Error(response.error || "Unknown error"), { code: response.code });
  return response.data as T;
};

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}

function editableOrigin(url?: string): string | null {
  if (!url || !/^https?:/u.test(url)) return null;
  return new URL(url).origin;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]!);
}

async function render(): Promise<void> {
  const [{ authenticated, viewer }, bindings, history, tab] = await Promise.all([
    send<{ authenticated: boolean; viewer: { login: string; avatar_url: string } | null }>({ type: "AUTH_STATUS" }),
    send<RepositoryBinding[]>({ type: "LIST_BINDINGS" }),
    send<SavedOperation[]>({ type: "LIST_HISTORY" }),
    activeTab(),
  ]);
  const origin = editableOrigin(tab?.url);
  const scope = origin && tab?.url ? bindingLabel({ origin, pathPrefix: defaultPathPrefix(tab.url) }) : "";
  const current = origin && tab?.url ? bindingForPage(bindings, tab.url) : undefined;
  siteBranch = tab?.url && origin ? deployBranchHint(tab.url) : null;
  const branchWarning = current && siteBranch && current.branch !== siteBranch
    ? `<div class="error">This address is built from the <strong>${escapeHtml(siteBranch)}</strong> branch, but the project saves to <strong>${escapeHtml(current.branch)}</strong>. Changes will not appear here until they reach ${escapeHtml(siteBranch)}. Save the project again with ${escapeHtml(siteBranch)}.</div>`
    : "";
  if (!authenticated) {
    app.innerHTML = `<h1>Connect GitHub</h1><p class="muted">Credentials stay in the extension session and are never embedded in source code.</p>
      <div class="card"><label class="field"><span>OAuth App client ID</span><input id="client-id" placeholder="Iv1…"></label><button class="primary" data-action="oauth">Connect with device flow</button><p class="muted">Create a GitHub OAuth App and enable Device Flow. No client secret is used.</p></div>
      <h2>Alternative for local testing</h2><div class="card"><label class="field"><span>Fine-grained access token (session only)</span><input id="token" type="password" autocomplete="off" placeholder="github_pat_…"></label><button data-action="token">Use token for this session</button><div id="error"></div></div>${appearanceCard()}`;
    return;
  }

  app.innerHTML = `<div class="user card"><img src="${escapeHtml(viewer?.avatar_url || "")}" alt=""><div class="grow"><strong>${escapeHtml(viewer?.login || "GitHub")}</strong><span>Connected for this browser session</span></div><button class="ghost" data-action="logout">Log out</button></div>
    ${origin ? `<button class="primary" data-action="activate">Edit this page</button>${current
      ? `<div class="status">${escapeHtml(scope)} → <strong>${escapeHtml(current.owner)}/${escapeHtml(current.repo)}</strong> · ${escapeHtml(current.branch)}</div>${branchWarning}`
      : `<div class="error">${escapeHtml(scope)} is not connected to a repository yet. Choose one below and press Save project, then Edit this page.</div>`}` : `<div class="error">Open an http:// or https:// page to activate editing.</div>`}
    <h2>Connect current site</h2><div class="card">
      <label class="field"><span>Repository</span><select id="repo"><option value="">Loading repositories…</option></select></label>
      <label class="field"><span>Target branch</span><select id="branch"><option value="">Choose a repository first</option></select></label>
      <button data-action="bind"${origin ? "" : " disabled"}>Save project</button><div id="error"></div>
    </div>
    <h2>Projects</h2><div class="card" id="projects">${bindings.length ? bindings.map((binding) => `<div class="project"><strong>${escapeHtml(binding.owner)}/${escapeHtml(binding.repo)} · ${escapeHtml(binding.branch)}</strong><code>${escapeHtml(bindingLabel(binding))}</code><button data-delete="${binding.id}">Remove</button></div>`).join("") : '<div class="empty">No connected sites yet.</div>'}</div>
    <h2>Git history</h2><div class="card">${history.length ? history.slice(0, 8).map((operation) => {
      const project = bindings.find((item) => item.id === operation.bindingId);
      const url = operation.prUrl || (project ? `https://github.com/${encodeURIComponent(project.owner)}/${encodeURIComponent(project.repo)}/commit/${operation.commitSha}` : "");
      return `<div class="project"><strong>${escapeHtml(operation.summary)}</strong><code>${escapeHtml(operation.branch)} · ${operation.commitSha.slice(0, 8)}</code>${url ? `<button data-open-url="${escapeHtml(url)}">Open</button>` : ""}</div>`;
    }).join("") : '<div class="empty">Saved commits and pull requests appear here.</div>'}</div>${appearanceCard()}`;

  try {
    const repos = await send<Array<{ full_name: string; default_branch: string; permissions?: { push?: boolean } }>>({ type: "LIST_REPOS" });
    const select = document.querySelector<HTMLSelectElement>("#repo")!;
    select.innerHTML = `<option value="">Choose a repository</option>${repos.filter((repo) => repo.permissions?.push !== false).map((repo) => `<option value="${escapeHtml(repo.full_name)}" data-default="${escapeHtml(repo.default_branch)}">${escapeHtml(repo.full_name)}</option>`).join("")}`;
  } catch (error) { showError(error); }
}

function showError(error: unknown): void {
  const box = document.querySelector<HTMLElement>("#error");
  const code = (error as { code?: string } | null)?.code;
  const text = (code && errorText("en", code)) || (error instanceof Error ? error.message : String(error));
  if (box) box.innerHTML = `<div class="error">${escapeHtml(text)}</div>`;
}

document.addEventListener("input", (event) => { onThemeEvent(event); });

document.addEventListener("change", (event) => {
  const select = event.target as HTMLSelectElement;
  if (select.id !== "repo" || !select.value) return;
  const [owner, repo] = select.value.split("/");
  const branch = document.querySelector<HTMLSelectElement>("#branch")!;
  branch.innerHTML = `<option>Loading…</option>`;
  void send<Array<{ name: string }>>({ type: "LIST_BRANCHES", owner, repo }).then((branches) => {
    // A Netlify branch-deploy address names its branch; prefer it over the repository default.
    const preferred = siteBranch && branches.some((item) => item.name === siteBranch) ? siteBranch : select.selectedOptions[0].dataset.default;
    branch.innerHTML = branches.map((item) => `<option value="${escapeHtml(item.name)}"${item.name === preferred ? " selected" : ""}>${escapeHtml(item.name)}</option>`).join("");
  }).catch(showError);
});

document.addEventListener("click", (event) => {
  if (onThemeEvent(event)) return;
  const button = (event.target as Element).closest<HTMLButtonElement>("button");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "oauth") {
    const clientId = document.querySelector<HTMLInputElement>("#client-id")?.value.trim();
    if (!clientId) return showError(new Error("Enter the OAuth App client ID."));
    void chrome.storage.local.set({ oauthClientId: clientId }).then(() => chrome.tabs.create({ url: chrome.runtime.getURL("auth.html") }));
  } else if (action === "token") {
    const token = document.querySelector<HTMLInputElement>("#token")?.value || "";
    button.disabled = true;
    void send({ type: "SET_TOKEN", token }).then(render).catch((error) => { button.disabled = false; showError(error); });
  } else if (action === "logout") {
    void send({ type: "LOG_OUT" }).then(render);
  } else if (action === "activate") {
    void activeTab().then((tab) => send({ type: "ACTIVATE_TAB", tabId: tab?.id })).then(() => window.close()).catch(showError);
  } else if (action === "bind") {
    void activeTab().then(async (tab) => {
      const origin = editableOrigin(tab?.url);
      const fullName = document.querySelector<HTMLSelectElement>("#repo")?.value;
      const branch = document.querySelector<HTMLSelectElement>("#branch")?.value;
      if (!origin || !fullName || !branch) throw new Error("Choose a repository and branch.");
      const [owner, repo] = fullName.split("/");
      const binding: RepositoryBinding = { id: crypto.randomUUID(), origin, pathPrefix: defaultPathPrefix(tab!.url!), owner, repo, branch, createdAt: Date.now() };
      await send({ type: "SAVE_BINDING", binding });
      await render();
    }).catch(showError);
  }
  const deleteId = button.dataset.delete;
  if (deleteId) void send({ type: "DELETE_BINDING", bindingId: deleteId }).then(render).catch(showError);
  const openUrl = button.dataset.openUrl;
  if (openUrl) void chrome.tabs.create({ url: openUrl });
});

void loadTheme().then(applyTheme).catch(() => undefined);
onThemeChange(applyTheme);
void render().catch((error) => { app.innerHTML = `<div class="error">${escapeHtml(error instanceof Error ? error.message : String(error))}</div>`; });
