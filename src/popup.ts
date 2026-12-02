import type { ApiResult, ExtensionMessage, RepositoryBinding, SavedOperation } from "./shared/types";
import { errorText, themeLabels, type Locale } from "./shared/i18n";
import { bindingForPage, bindingLabel, deployBranchHint, type RepoSuggestion } from "./shared/site";
import { DEFAULT_THEME, loadTheme, onThemeChange, saveTheme, THEME_CONTROLS_CSS, themeControlsHtml, themeCss, themeFromEvent, type UiTheme } from "./shared/theme";

// The popup answers one question: what is the next thing to do on this page?
// Not signed in → sign in. Site not linked → pick its repository (suggested).
// Linked → one big "Edit this page" button. Everything else is under Settings.

const locale: Locale = navigator.languages.some((language) => language.toLowerCase().startsWith("he")) || Intl.DateTimeFormat().resolvedOptions().timeZone === "Asia/Jerusalem" ? "he" : "en";
document.documentElement.lang = locale;
document.documentElement.dir = locale === "he" ? "rtl" : "ltr";

const copy = {
  he: {
    connectTitle: "מתחילים",
    connectLead: "כדי לשמור שינויים באתר, JimaViewer צריך גישה ל־GitHub. עושים את זה פעם אחת.",
    connect: "התחברות ל־GitHub",
    openSite: "פתחו את האתר שלכם בלשונית הזו, ואז לחצו שוב על JimaViewer.",
    edit: "עריכת הדף",
    linkedTo: "מחובר למאגר",
    branch: "ענף",
    change: "שינוי",
    whichRepo: "מאיזה מאגר נבנה האתר הזה?",
    whichRepoHelp: "בחרו את המאגר ב־GitHub שהקוד של האתר נמצא בו.",
    recommended: "מומלץ",
    loadingRepos: "טוען מאגרים…",
    noRepos: "לא נמצאו מאגרים שיש לכם הרשאת כתיבה אליהם.",
    linkAndEdit: "חיבור והתחלת עריכה",
    cancel: "ביטול",
    mismatch: (repo: string, suggested: string) => `נראה שהאתר הזה נבנה מ־<strong>${suggested}</strong>, אבל הוא מחובר ל־<strong>${repo}</strong>. שינויים יישמרו במקום הלא נכון.`,
    fixLink: (suggested: string) => `חיבור ל־${suggested}`,
    branchMismatch: (site: string, saved: string) => `הכתובת הזו נבנית מהענף <strong>${site}</strong>, אבל השמירה היא לענף <strong>${saved}</strong>, ולכן השינויים לא יופיעו כאן.`,
    tip: "טיפ: אפשר גם ללחוץ קליק ימני בדף ← \"עריכת הדף עם JimaViewer\", או Alt+Shift+E.",
    settings: "הגדרות",
    colors: "צבעי הממשק",
    sites: "אתרים מחוברים",
    noSites: "עדיין אין אתרים מחוברים.",
    remove: "הסרה",
    history: "שמירות אחרונות",
    noHistory: "שמירות יופיעו כאן.",
    open: "פתיחה",
    account: "חשבון GitHub",
    logout: "התנתקות",
    notEditable: "אי אפשר לערוך את הדף הזה (דפי מערכת של הדפדפן חסומים לתוספים).",
  },
  en: {
    connectTitle: "Get started",
    connectLead: "To save changes to your site, JimaViewer needs access to GitHub. You do this once.",
    connect: "Connect to GitHub",
    openSite: "Open your site in this tab, then click JimaViewer again.",
    edit: "Edit this page",
    linkedTo: "Connected to",
    branch: "branch",
    change: "Change",
    whichRepo: "Which repository builds this site?",
    whichRepoHelp: "Choose the GitHub repository that holds this site's code.",
    recommended: "suggested",
    loadingRepos: "Loading repositories…",
    noRepos: "No repositories you can write to were found.",
    linkAndEdit: "Connect and start editing",
    cancel: "Cancel",
    mismatch: (repo: string, suggested: string) => `This site looks like it is built from <strong>${suggested}</strong>, but it is connected to <strong>${repo}</strong>. Changes would be saved in the wrong place.`,
    fixLink: (suggested: string) => `Connect to ${suggested}`,
    branchMismatch: (site: string, saved: string) => `This address is built from the <strong>${site}</strong> branch, but saving goes to <strong>${saved}</strong>, so changes will not appear here.`,
    tip: "Tip: you can also right-click the page → \"Edit this page with JimaViewer\", or press Alt+Shift+E.",
    settings: "Settings",
    colors: "Interface colors",
    sites: "Connected sites",
    noSites: "No connected sites yet.",
    remove: "Remove",
    history: "Recent saves",
    noHistory: "Saves appear here.",
    open: "Open",
    account: "GitHub account",
    logout: "Log out",
    notEditable: "This page cannot be edited (browser pages are closed to extensions).",
  },
}[locale];

const app = document.querySelector<HTMLElement>("#app")!;
const themeStyle = document.head.appendChild(document.createElement("style"));
document.head.appendChild(document.createElement("style")).textContent = THEME_CONTROLS_CSS;
let theme: UiTheme = { ...DEFAULT_THEME };
let choosing = false;

const send = async <T>(message: ExtensionMessage): Promise<T> => {
  const response = await chrome.runtime.sendMessage(message) as ApiResult<T>;
  if (!response.ok) throw Object.assign(new Error(response.error || "Unknown error"), { code: response.code });
  return response.data as T;
};

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]!);
const activeTab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
const editableUrl = (url?: string): string | null => (url && /^https?:/u.test(url) ? url : null);

function applyTheme(next: UiTheme): void {
  theme = next;
  themeStyle.textContent = themeCss(theme, ":root");
  const card = document.querySelector<HTMLElement>("#appearance");
  if (card) card.innerHTML = themeControlsHtml(theme, themeLabels(locale));
}

function showError(error: unknown): void {
  const code = (error as { code?: string } | null)?.code;
  const text = (code && errorText(locale, code)) || (error instanceof Error ? error.message : String(error));
  const box = document.querySelector<HTMLElement>("#error");
  if (box) box.innerHTML = `<div class="error">${escapeHtml(text)}</div>`;
}

function settingsHtml(bindings: RepositoryBinding[], history: SavedOperation[], viewer: { login: string; avatar_url: string } | null): string {
  const sites = bindings.length
    ? bindings.map((binding) => `<div class="row-item"><div><strong>${escapeHtml(binding.owner)}/${escapeHtml(binding.repo)}</strong><code>${escapeHtml(bindingLabel(binding))} · ${escapeHtml(binding.branch)}</code></div><button class="small" data-delete="${binding.id}">${copy.remove}</button></div>`).join("")
    : `<div class="empty">${copy.noSites}</div>`;
  const saves = history.length
    ? history.slice(0, 6).map((operation) => {
      const project = bindings.find((item) => item.id === operation.bindingId);
      const url = operation.prUrl || (project ? `https://github.com/${encodeURIComponent(project.owner)}/${encodeURIComponent(project.repo)}/commit/${operation.commitSha}` : "");
      return `<div class="row-item"><div><strong>${escapeHtml(operation.summary)}</strong><code>${escapeHtml(operation.branch)} · ${operation.commitSha.slice(0, 7)}</code></div>${url ? `<button class="small" data-open-url="${escapeHtml(url)}">${copy.open}</button>` : ""}</div>`;
    }).join("")
    : `<div class="empty">${copy.noHistory}</div>`;
  return `<details class="settings"><summary>${copy.settings}</summary>
    <h2>${copy.colors}</h2><div class="card" id="appearance">${themeControlsHtml(theme, themeLabels(locale))}</div>
    <h2>${copy.sites}</h2><div class="card">${sites}</div>
    <h2>${copy.history}</h2><div class="card">${saves}</div>
    ${viewer ? `<h2>${copy.account}</h2><div class="card user"><img src="${escapeHtml(viewer.avatar_url)}" alt=""><strong class="grow">${escapeHtml(viewer.login)}</strong><button class="small" data-action="logout">${copy.logout}</button></div>` : ""}
  </details>`;
}

async function render(): Promise<void> {
  const [{ authenticated, viewer }, bindings, history, tab] = await Promise.all([
    send<{ authenticated: boolean; viewer: { login: string; avatar_url: string } | null }>({ type: "AUTH_STATUS" }),
    send<RepositoryBinding[]>({ type: "LIST_BINDINGS" }),
    send<SavedOperation[]>({ type: "LIST_HISTORY" }),
    activeTab(),
  ]);
  const pageUrl = editableUrl(tab?.url);

  if (!authenticated) {
    app.innerHTML = `<section class="hero"><h1>${copy.connectTitle}</h1><p>${copy.connectLead}</p></section>
      <button class="primary big" data-action="connect">${copy.connect}</button><div id="error"></div>${settingsHtml(bindings, history, null)}`;
    return;
  }
  if (!pageUrl) {
    app.innerHTML = `<div class="notice">${copy.openSite}</div>${settingsHtml(bindings, history, viewer)}`;
    return;
  }

  const current = bindingForPage(bindings, pageUrl);
  if (current && !choosing) {
    const siteBranch = deployBranchHint(pageUrl);
    app.innerHTML = `<button class="primary big" data-action="edit"><span aria-hidden="true">✎</span> ${copy.edit}</button>
      <div class="linked"><span>${copy.linkedTo} <strong>${escapeHtml(current.owner)}/${escapeHtml(current.repo)}</strong> · ${copy.branch} <strong>${escapeHtml(current.branch)}</strong></span><button class="link" data-action="choose">${copy.change}</button></div>
      <div id="warnings">${siteBranch && siteBranch !== current.branch ? `<div class="warn"><span>${copy.branchMismatch(escapeHtml(siteBranch), escapeHtml(current.branch))}</span><button class="small" data-action="choose">${copy.change}</button></div>` : ""}</div>
      <div id="error"></div><p class="tip">${copy.tip}</p>${settingsHtml(bindings, history, viewer)}`;
    // Catch a site linked to the wrong repository (the HUB page was once linked to A.NAV).
    void send<RepoSuggestion[]>({ type: "SUGGEST_REPOS", pageUrl, title: tab?.title }).then((suggestions) => {
      const top = suggestions[0];
      const linked = `${current.owner}/${current.repo}`;
      if (!top || top.score < 80 || top.fullName.toLowerCase() === linked.toLowerCase()) return;
      document.querySelector("#warnings")?.insertAdjacentHTML("beforeend", `<div class="warn"><span>${copy.mismatch(escapeHtml(linked), escapeHtml(top.fullName))}</span><button class="small" data-link="${escapeHtml(top.fullName)}">${escapeHtml(copy.fixLink(top.fullName))}</button></div>`);
    }).catch(() => undefined);
    return;
  }

  app.innerHTML = `<section class="hero"><h1>${copy.whichRepo}</h1><p>${copy.whichRepoHelp}</p><code class="site">${escapeHtml(new URL(pageUrl).host + new URL(pageUrl).pathname)}</code></section>
    <select id="repo" class="big-select" disabled><option>${copy.loadingRepos}</option></select>
    <button class="primary big" data-action="link" disabled>${copy.linkAndEdit}</button>
    ${current ? `<button class="link center" data-action="back">${copy.cancel}</button>` : ""}
    <div id="error"></div>${settingsHtml(bindings, history, viewer)}`;
  try {
    const suggestions = await send<RepoSuggestion[]>({ type: "SUGGEST_REPOS", pageUrl, title: tab?.title });
    const select = document.querySelector<HTMLSelectElement>("#repo")!;
    const button = document.querySelector<HTMLButtonElement>("[data-action=link]")!;
    if (!suggestions.length) { select.innerHTML = `<option>${copy.noRepos}</option>`; return; }
    const preselect = current && choosing ? `${current.owner}/${current.repo}` : suggestions[0].fullName;
    select.innerHTML = suggestions.map((item) => `<option value="${escapeHtml(item.fullName)}"${item.fullName === preselect ? " selected" : ""}>${escapeHtml(item.fullName)}${item.score >= 60 ? ` — ${copy.recommended}` : ""}</option>`).join("");
    select.disabled = false;
    button.disabled = false;
  } catch (error) { showError(error); }
}

async function linkAndEdit(fullName: string): Promise<void> {
  const tab = await activeTab();
  const pageUrl = editableUrl(tab?.url);
  if (!pageUrl || !tab?.id) return;
  await send({ type: "LINK_SITE", pageUrl, fullName });
  await send({ type: "ACTIVATE_TAB", tabId: tab.id });
  window.close();
}

document.addEventListener("input", (event) => {
  const next = themeFromEvent(event, theme);
  if (next) { applyTheme(next); void saveTheme(next); }
});

document.addEventListener("click", (event) => {
  const themed = themeFromEvent(event, theme);
  if (themed) { applyTheme(themed); void saveTheme(themed); return; }
  const button = (event.target as Element).closest<HTMLButtonElement>("button");
  if (!button) return;
  const fail = (error: unknown) => { button.disabled = false; showError(error); };
  switch (button.dataset.action) {
    case "connect":
      void chrome.tabs.create({ url: chrome.runtime.getURL("auth.html") });
      window.close();
      return;
    case "edit":
      button.disabled = true;
      void activeTab().then((tab) => send({ type: "ACTIVATE_TAB", tabId: tab?.id })).then(() => window.close()).catch(fail);
      return;
    case "choose": choosing = true; void render(); return;
    case "back": choosing = false; void render(); return;
    case "link": {
      const fullName = document.querySelector<HTMLSelectElement>("#repo")?.value;
      if (!fullName) return;
      button.disabled = true;
      void linkAndEdit(fullName).catch(fail);
      return;
    }
    case "logout": void send({ type: "LOG_OUT" }).then(render); return;
  }
  if (button.dataset.link) { button.disabled = true; void linkAndEdit(button.dataset.link).catch(fail); return; }
  if (button.dataset.delete) { void send({ type: "DELETE_BINDING", bindingId: button.dataset.delete }).then(render).catch(showError); return; }
  if (button.dataset.openUrl) void chrome.tabs.create({ url: button.dataset.openUrl });
});

void loadTheme().then(applyTheme).catch(() => undefined);
onThemeChange(applyTheme);
void render().catch((error) => { app.innerHTML = `<div class="error">${escapeHtml(error instanceof Error ? error.message : String(error))}</div>`; });
