import { errorText, localeForPage, t, themeLabels } from "./shared/i18n";
import { DEFAULT_THEME, loadTheme, onThemeChange, saveTheme, THEME_CONTROLS_CSS, themeControlsHtml, themeCss, themeFromEvent, type UiTheme } from "./shared/theme";
import type { RepoSuggestion } from "./shared/site";
import type { ApiResult, EditableKind, ElementSnapshot, ExtensionMessage, RepositoryBinding, SourceCandidate, StagedChange } from "./shared/types";

declare global {
  interface Window { __JIMA_VIEWER__?: { destroy(): void } }
}

function createEditor(): { destroy(): void } {
  const locale = localeForPage();
  const rtl = locale === "he";
  const host = document.createElement("div");
  host.id = "jimaviewer-root";
  const brandIcon = chrome.runtime.getURL("icons/icon32.png");
  // Inline placement survives aggressive page CSS and the isolation reset.
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none";
  document.documentElement.append(host);
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>${styles}${THEME_CONTROLS_CSS}</style><style data-theme>${themeCss(DEFAULT_THEME, ".sl-shell,.sl-outline")}</style><div class="sl-shell" dir="${rtl ? "rtl" : "ltr"}" lang="${locale}">
    <div class="sl-toolbar"><span class="sl-brand"><img class="sl-brand-icon" src="${brandIcon}" alt="">${t(locale, "product")}</span><span class="sl-live">${t(locale, "editMode")}</span><button class="sl-icon" data-action="theme" aria-expanded="false" aria-label="${t(locale, "appearance")}" title="${t(locale, "appearance")}">${paletteIcon}</button><button class="sl-icon" data-action="close" aria-label="${t(locale, "close")}">×</button></div>
    <div class="sl-theme" hidden><h3>${t(locale, "appearance")}</h3><div class="sl-theme-body"></div></div>
    <main class="sl-panel"><section class="sl-empty"><div class="sl-target"><img src="${brandIcon}" alt=""></div><h2>${t(locale, "chooseElement")}</h2><p>${t(locale, "chooseElementHelp")}</p></section></main>
  </div><div class="sl-outline"></div>`;

  const panel = root.querySelector<HTMLElement>(".sl-panel")!;
  const outline = root.querySelector<HTMLElement>(".sl-outline")!;
  const themeStyle = root.querySelector<HTMLStyleElement>("style[data-theme]")!;
  const themePanel = root.querySelector<HTMLElement>(".sl-theme")!;
  const themeBody = root.querySelector<HTMLElement>(".sl-theme-body")!;
  let theme: UiTheme = { ...DEFAULT_THEME };
  const applyTheme = (next: UiTheme): void => {
    theme = next;
    themeStyle.textContent = themeCss(theme, ".sl-shell,.sl-outline");
    if (!themePanel.hidden) themeBody.innerHTML = themeControlsHtml(theme, themeLabels(locale));
  };
  void loadTheme().then(applyTheme).catch(() => undefined);
  const stopThemeSync = onThemeChange(applyTheme);
  let target: HTMLElement | null = null;
  let originalPreview: { kind: EditableKind; value: string } | null = null;
  let activeSnapshot: ElementSnapshot | null = null;
  let binding: RepositoryBinding | null = null;
  let candidates: SourceCandidate[] = [];
  let selected: SourceCandidate | null = null;
  let destroyed = false;

  /** Turns a failure into one sentence saying what happened and what to do. */
  const explain = (error: unknown): string => {
    const code = (error as { code?: string } | null)?.code;
    const known = code ? errorText(locale, code) : null;
    if (known) return known;
    return error instanceof Error ? error.message : String(error);
  };

  const send = async <T>(message: ExtensionMessage): Promise<T> => {
    const response = await chrome.runtime.sendMessage(message) as ApiResult<T>;
    if (!response.ok) throw Object.assign(new Error(response.error || "UNKNOWN_ERROR"), { code: response.code });
    return response.data as T;
  };

  function editableKinds(element: HTMLElement): EditableKind[] {
    const result: EditableKind[] = [];
    // Replacing text on a container with nested elements would silently destroy
    // markup (icons, emphasis, line breaks). V1 stops instead of guessing.
    if (element.childElementCount === 0 && normalize(element.innerText || element.textContent || "")) result.push("text");
    if (element instanceof HTMLAnchorElement) result.push("href");
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      if (element.placeholder) result.push("placeholder");
    }
    if (element.hasAttribute("aria-label")) result.push("label");
    if (element.hasAttribute("title")) result.push("title");
    if (element instanceof HTMLImageElement && element.alt) result.push("alt");
    return result;
  }

  function normalize(value: string): string {
    // Invisible direction marks (common around Hebrew) are never in the source text.
    return value.normalize("NFC").replace(/[​-‏⁦-⁩﻿]/gu, "").replace(/\s+/gu, " ").trim();
  }

  function valueFor(element: HTMLElement, kind: EditableKind): string {
    // textContent, not innerText: innerText applies CSS such as text-transform,
    // so an uppercase-styled "Save" was searched in the code as "SAVE".
    if (kind === "text") return normalize(element.textContent || "");
    if (kind === "href" && element instanceof HTMLAnchorElement) return element.getAttribute("href") || "";
    if (kind === "placeholder" && (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) return element.placeholder;
    if (kind === "label") return element.getAttribute("aria-label") || "";
    if (kind === "title") return element.title;
    if (kind === "alt" && element instanceof HTMLImageElement) return element.alt;
    return "";
  }

  function setValue(element: HTMLElement, kind: EditableKind, value: string): void {
    if (kind === "text") element.textContent = value;
    else if (kind === "href") element.setAttribute("href", value);
    else if (kind === "placeholder" && (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) element.placeholder = value;
    else if (kind === "label") element.setAttribute("aria-label", value);
    else if (kind === "title") element.title = value;
    else if (kind === "alt" && element instanceof HTMLImageElement) element.alt = value;
  }

  function domPath(element: HTMLElement): string {
    const parts: string[] = [];
    let current: HTMLElement | null = element;
    while (current && parts.length < 6) {
      let part = current.tagName.toLowerCase();
      if (current.id) { part += `#${current.id}`; parts.unshift(part); break; }
      const siblings = current.parentElement ? [...current.parentElement.children].filter((item) => item.tagName === current!.tagName) : [];
      if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
      parts.unshift(part);
      current = current.parentElement;
    }
    return parts.join(" > ");
  }

  function sourceHint(element: HTMLElement): ElementSnapshot["sourceHint"] {
    const raw = element.closest<HTMLElement>("[data-jimaviewer]")?.dataset.jimaviewer;
    const match = raw?.match(/^(.*):(\d+):(\d+)$/u);
    if (!match) return undefined;
    return { file: match[1], line: Number(match[2]), column: Number(match[3]) };
  }

  function snapshotFor(element: HTMLElement, kind: EditableKind): ElementSnapshot {
    const attributes: Record<string, string> = {};
    for (const attribute of [...element.attributes]) {
      if (["id", "role", "name", "type", "href", "placeholder", "aria-label", "data-testid"].includes(attribute.name)) attributes[attribute.name] = attribute.value;
    }
    return {
      tagName: element.tagName.toLowerCase(),
      kind,
      value: valueFor(element, kind),
      id: element.id || undefined,
      classes: [...element.classList].slice(0, 8),
      attributes,
      parentText: normalize(element.parentElement?.innerText || "").slice(0, 240),
      siblingText: [...(element.parentElement?.children ?? [])].filter((item) => item !== element).slice(0, 4).map((item) => normalize((item as HTMLElement).innerText || item.textContent || "").slice(0, 100)),
      domPath: domPath(element),
      sourceHint: sourceHint(element),
    };
  }

  function moveOutline(element: HTMLElement): void {
    const rect = element.getBoundingClientRect();
    outline.style.display = "block";
    outline.style.transform = `translate(${Math.round(rect.left)}px, ${Math.round(rect.top)}px)`;
    outline.style.width = `${Math.round(rect.width)}px`;
    outline.style.height = `${Math.round(rect.height)}px`;
  }

  function githubUrlFor(item: SourceCandidate): string {
    return binding ? `https://github.com/${encodeURIComponent(binding.owner)}/${encodeURIComponent(binding.repo)}/blob/${encodeURIComponent(binding.branch)}/${item.path.split("/").map(encodeURIComponent).join("/")}#L${item.line}` : "";
  }

  function candidateCard(item: SourceCandidate, index: number): string {
    const active = selected?.id === item.id ? " is-active" : "";
    const percent = Math.round(item.confidence * 100);
    const githubUrl = githubUrlFor(item);
    return `<div class="sl-match-wrap"><button class="sl-match${active}" data-candidate="${escapeHtml(item.id)}">
      <span><strong>${escapeHtml(item.path)}</strong><small>${item.line}:${item.column + 1} · ${percent}%${item.explicit ? ` · ${t(locale, "mapped")}` : ""}</small></span>
      <code>${escapeHtml(item.context.slice(0, 180))}</code>
      ${index === 0 ? `<b class="sl-best">${t(locale, "bestMatch")}</b>` : ""}
    </button>${githubUrl ? `<a class="sl-github" href="${escapeHtml(githubUrl)}" target="_blank" rel="noreferrer">${t(locale, "openGithub")}</a>` : ""}</div>`;
  }

  const emptyState = () => `<section class="sl-empty"><div class="sl-target"><img src="${brandIcon}" alt=""></div><h2>${t(locale, "chooseElement")}</h2><p>${t(locale, "chooseElementHelp")}</p></section>`;

  function renderEditor(snapshot: ElementSnapshot, kinds: EditableKind[]): void {
    panel.innerHTML = `<section class="sl-editor">
      ${kinds.length > 1 ? `<label class="sl-field"><span>${t(locale, "property")}</span><select data-field="kind">${kinds.map((kind) => `<option value="${kind}"${kind === snapshot.kind ? " selected" : ""}>${kindLabel(kind)}</option>`).join("")}</select></label>` : ""}
      <label class="sl-field"><span>${t(locale, "replacement")}</span><textarea data-field="next">${escapeHtml(snapshot.value)}</textarea></label>
      <div class="sl-was">${t(locale, "original")}: <span>${escapeHtml(snapshot.value)}</span></div>
      <div class="sl-matches"><div class="sl-loading"><i></i>${t(locale, "locating")}</div></div>
      <div class="sl-actions"><button class="sl-secondary" data-action="cancel">${t(locale, "cancel")}</button><button class="sl-primary" data-action="save" disabled>${t(locale, "saveLive")}</button></div>
      <button class="sl-link" data-action="save-pr" disabled>${t(locale, "sendPr")}</button>
      <div class="sl-result"></div>
    </section>`;
    const field = panel.querySelector<HTMLTextAreaElement>("[data-field=next]");
    // Caret at the end, nothing selected: with the whole text pre-selected, a
    // mouse drag inside it starts drag-and-drop instead of selecting part of it.
    if (field) {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    }
  }

  function kindLabel(kind: EditableKind): string {
    return t(locale, `kind_${kind}` as Parameters<typeof t>[1]);
  }

  function setSaveEnabled(): void {
    panel.querySelectorAll<HTMLButtonElement>("[data-action=save],[data-action=save-pr]").forEach((button) => { button.disabled = !selected; });
  }

  function renderCandidates(showAll = false): void {
    const matches = panel.querySelector<HTMLElement>(".sl-matches");
    if (!matches) return;
    if (!candidates.length) {
      // Name the repository that was searched: "not found" is usually a link to the wrong repo or branch, not external content.
      matches.innerHTML = `<div class="sl-warning"><strong>${t(locale, "noMatch")}</strong>${binding ? `<span class="sl-searched">${t(locale, "searchedIn")} <code>${escapeHtml(`${binding.owner}/${binding.repo}`)}</code> · <code>${escapeHtml(binding.branch)}</code></span>` : ""}<span>${t(locale, "noMatchHelp")}</span><button class="sl-link sl-inline" data-action="relink">${t(locale, "changeRepo")}</button></div>`;
    } else {
      if (!showAll && selected === null) selected = candidates.length === 1 || candidates[0].confidence >= 0.9 ? candidates[0] : null;
      if (selected && !showAll) {
        // One confident place: show it as a single line, not a list to study.
        const githubUrl = githubUrlFor(selected);
        matches.innerHTML = `<div class="sl-found"><span>${t(locale, "foundAt")}</span><a href="${escapeHtml(githubUrl)}" target="_blank" rel="noreferrer" title="${t(locale, "openGithub")}"><code>${escapeHtml(selected.path)}</code> · ${t(locale, "line")} ${selected.line}</a>${candidates.length > 1 ? `<button class="sl-link sl-inline" data-action="show-all">${t(locale, "otherPlace")}</button>` : ""}</div>`;
      } else {
        matches.innerHTML = `<p class="sl-hint">${t(locale, "chooseMatch")}</p>${candidates.map(candidateCard).join("")}`;
      }
    }
    setSaveEnabled();
  }

  /** Inline linking when the page is not linked to a repository yet. */
  async function renderLinkSite(): Promise<void> {
    const matches = panel.querySelector<HTMLElement>(".sl-matches");
    if (!matches) return;
    matches.innerHTML = `<div class="sl-link-site"><strong>${t(locale, "linkTitle")}</strong><span>${t(locale, "linkHelp")}</span><select data-field="repo" disabled><option>…</option></select><button class="sl-primary" data-action="link-site" disabled>${t(locale, "linkButton")}</button></div>`;
    try {
      const suggestions = await send<RepoSuggestion[]>({ type: "SUGGEST_REPOS", pageUrl: location.href, title: document.title });
      const select = matches.querySelector<HTMLSelectElement>("[data-field=repo]");
      const button = matches.querySelector<HTMLButtonElement>("[data-action=link-site]");
      if (!select || !button) return;
      const current = binding ? `${binding.owner}/${binding.repo}` : "";
      select.innerHTML = suggestions.map((item, index) => `<option value="${escapeHtml(item.fullName)}"${index === 0 ? " selected" : ""}>${escapeHtml(item.fullName)}${item.score >= 60 ? ` — ${t(locale, "recommended")}` : ""}${item.fullName === current ? ` (${t(locale, "currentLink")})` : ""}</option>`).join("");
      select.disabled = !suggestions.length;
      button.disabled = !suggestions.length;
    } catch (error) {
      matches.innerHTML = `<div class="sl-warning">${escapeHtml(explain(error))}</div>`;
    }
  }

  async function selectElement(element: HTMLElement, kind?: EditableKind): Promise<void> {
    const kinds = editableKinds(element);
    if (!kinds.length) return;
    if (target && originalPreview && target !== element) setValue(target, originalPreview.kind, originalPreview.value);
    target = element;
    const chosenKind = kind && kinds.includes(kind) ? kind : kinds[0];
    activeSnapshot = snapshotFor(element, chosenKind);
    originalPreview = { kind: chosenKind, value: activeSnapshot.value };
    candidates = [];
    selected = null;
    moveOutline(element);
    renderEditor(activeSnapshot, kinds);
    await locateActive();
  }

  async function locateActive(): Promise<void> {
    if (!activeSnapshot) return;
    try {
      const result = await send<{ binding: RepositoryBinding; candidates: SourceCandidate[] }>({ type: "LOCATE_SOURCE", pageUrl: location.href, snapshot: activeSnapshot });
      binding = result.binding;
      candidates = result.candidates;
      renderCandidates();
    } catch (error) {
      if ((error as { code?: string }).code === "SITE_NOT_CONNECTED") { void renderLinkSite(); return; }
      const matches = panel.querySelector<HTMLElement>(".sl-matches");
      if (matches) matches.innerHTML = `<div class="sl-warning">${escapeHtml(explain(error))}</div>`;
    }
  }

  function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]!);
  }

  async function save(mode: "pull-request" | "direct"): Promise<void> {
    const input = panel.querySelector<HTMLTextAreaElement>("[data-field=next]");
    const resultBox = panel.querySelector<HTMLElement>(".sl-result");
    if (!target || !activeSnapshot || !selected || !binding || !input || !resultBox) return;
    const nextValue = input.value;
    if (nextValue === activeSnapshot.value) { resultBox.innerHTML = `<div class="sl-warning">${t(locale, "nothingChanged")}</div>`; return; }
    const change: StagedChange = { id: crypto.randomUUID(), bindingId: binding.id, pageUrl: location.href, snapshot: activeSnapshot, candidate: selected, nextValue, createdAt: Date.now() };
    panel.querySelectorAll<HTMLButtonElement>("button,textarea,select").forEach((item) => { (item as HTMLButtonElement).disabled = true; });
    resultBox.innerHTML = `<div class="sl-loading"><i></i>${t(locale, "saving")}</div>`;
    try {
      const result = await send<{ operation: { prUrl?: string; commitSha: string } }>({ type: "SAVE_NOW", change, mode });
      const branch = `<code>${escapeHtml(binding.branch)}</code>`;
      // The new text is now the page's own: don't revert it on close.
      originalPreview = { kind: activeSnapshot.kind, value: nextValue };
      input.disabled = false;
      input.readOnly = true;
      if (result.operation.prUrl) {
        resultBox.innerHTML = `<div class="sl-success"><strong>${t(locale, "saved")}</strong><span>${t(locale, "savedPrNote").replace("{branch}", branch)}</span><a href="${escapeHtml(result.operation.prUrl)}" target="_blank" rel="noreferrer">${t(locale, "openPr")}</a></div>${nextButton()}`;
      } else {
        resultBox.innerHTML = `<div class="sl-success" data-live><strong>${t(locale, "savedWaiting")}</strong><span>${t(locale, "savedDirectNote").replace("{branch}", branch)}</span></div>${nextButton()}`;
        void watchLive(activeSnapshot.value, nextValue, resultBox.querySelector<HTMLElement>("[data-live]")!);
      }
    } catch (error) {
      const isConflict = (error as { code?: string }).code === "CONFLICT";
      resultBox.innerHTML = `<div class="sl-warning">${isConflict ? t(locale, "conflict") : escapeHtml(explain(error))}</div>`;
      panel.querySelectorAll<HTMLButtonElement>("button,textarea,select").forEach((item) => { (item as HTMLButtonElement).disabled = false; });
      setSaveEnabled();
    }
  }

  const nextButton = () => `<button class="sl-secondary sl-next" data-action="next">${t(locale, "editAnother")}</button>`;

  /**
   * Confirms the saved text actually reached the live site, so "I refreshed and
   * nothing changed" becomes a clear answer instead of a guess.
   */
  async function watchLive(before: string, after: string, box: HTMLElement): Promise<void> {
    const contains = (html: string, value: string) => {
      const plain = value.replace(/\s+/gu, " ").trim();
      const flat = html.replace(/\s+/gu, " ");
      return flat.includes(plain) || flat.includes(escapeHtml(plain)) || flat.includes(plain.replace(/&/gu, "&amp;"));
    };
    const deadline = Date.now() + 5 * 60_000;
    let verifiable: boolean | null = null;
    while (Date.now() < deadline && !destroyed && box.isConnected) {
      await new Promise((resolve) => setTimeout(resolve, verifiable === null ? 4000 : 10_000));
      let html = "";
      try { html = await (await fetch(location.href, { cache: "no-store", credentials: "same-origin" })).text(); } catch { continue; }
      // Text rendered by JavaScript is not in the HTML: nothing to compare against.
      if (verifiable === null) verifiable = contains(html, before) || contains(html, after);
      if (!verifiable) { box.innerHTML = `<strong>${t(locale, "saved")}</strong><span>${t(locale, "liveUnknown")}</span>`; return; }
      if (contains(html, after) && !contains(html, before)) {
        box.innerHTML = `<strong>${t(locale, "liveDone")}</strong><button class="sl-link sl-inline" data-action="reload">${t(locale, "reload")}</button>`;
        return;
      }
    }
    if (!destroyed && box.isConnected) box.innerHTML = `<strong>${t(locale, "saved")}</strong><span>${t(locale, "liveSlow").replace("{branch}", `<code>${escapeHtml(binding?.branch ?? "")}</code>`)}</span>`;
  }

  function onPointerMove(event: PointerEvent): void {
    const element = event.target;
    if (!(element instanceof HTMLElement) || element === host || host.contains(element)) return;
    if (!editableKinds(element).length) { if (!target) outline.style.display = "none"; return; }
    moveOutline(element);
  }

  function onClick(event: MouseEvent): void {
    const element = event.target;
    if (!(element instanceof HTMLElement) || element === host || host.contains(element)) return;
    if (!editableKinds(element).length) return;
    event.preventDefault();
    event.stopPropagation();
    void selectElement(element);
  }

  function resetSelection(): void {
    if (target && originalPreview) setValue(target, originalPreview.kind, originalPreview.value);
    target = null; activeSnapshot = null; selected = null; outline.style.display = "none";
    panel.innerHTML = emptyState();
  }

  root.addEventListener("input", (event) => {
    const themed = themeFromEvent(event, theme);
    if (themed) { applyTheme(themed); void saveTheme(themed); return; }
    const input = event.target as HTMLTextAreaElement;
    if (input.matches("[data-field=next]") && target && activeSnapshot) setValue(target, activeSnapshot.kind, input.value);
  });

  root.addEventListener("keydown", (event) => {
    const keyboard = event as KeyboardEvent;
    // Ctrl/Cmd+Enter saves, Escape cancels.
    if (keyboard.key === "Enter" && (keyboard.ctrlKey || keyboard.metaKey) && selected) { keyboard.preventDefault(); void save("direct"); }
    else if (keyboard.key === "Escape" && target) { keyboard.preventDefault(); resetSelection(); }
  });

  root.addEventListener("change", (event) => {
    const select = event.target as HTMLSelectElement;
    if (select.matches("[data-field=kind]") && target) {
      if (originalPreview) setValue(target, originalPreview.kind, originalPreview.value);
      void selectElement(target, select.value as EditableKind);
    }
  });

  root.addEventListener("click", (event) => {
    const themed = themeFromEvent(event, theme);
    if (themed) { applyTheme(themed); void saveTheme(themed); return; }
    const button = (event.target as Element).closest<HTMLElement>("button");
    if (!button) return;
    const candidateId = button.dataset.candidate;
    if (candidateId) {
      selected = candidates.find((item) => item.id === candidateId) ?? null;
      renderCandidates();
      return;
    }
    switch (button.dataset.action) {
      case "close": destroy(); break;
      case "theme": {
        const open = themePanel.hidden;
        themePanel.hidden = !open;
        button.setAttribute("aria-expanded", String(open));
        if (open) themeBody.innerHTML = themeControlsHtml(theme, themeLabels(locale));
        break;
      }
      case "cancel": resetSelection(); break;
      case "save": void save("direct"); break;
      case "save-pr": void save("pull-request"); break;
      case "show-all": selected = null; renderCandidates(true); break;
      case "relink": void renderLinkSite(); break;
      case "link-site": {
        const fullName = panel.querySelector<HTMLSelectElement>("[data-field=repo]")?.value;
        if (!fullName) break;
        (button as HTMLButtonElement).disabled = true;
        void send<RepositoryBinding>({ type: "LINK_SITE", pageUrl: location.href, fullName }).then((linked) => {
          binding = linked;
          const matches = panel.querySelector<HTMLElement>(".sl-matches");
          if (matches) matches.innerHTML = `<div class="sl-loading"><i></i>${t(locale, "locating")}</div>`;
          return locateActive();
        }).catch((error) => { (button as HTMLButtonElement).disabled = false; const matches = panel.querySelector<HTMLElement>(".sl-matches"); if (matches) matches.innerHTML = `<div class="sl-warning">${escapeHtml(explain(error))}</div>`; });
        break;
      }
      case "next":
        target = null; activeSnapshot = null; selected = null; outline.style.display = "none";
        panel.innerHTML = emptyState();
        break;
      case "reload": location.reload(); break;
    }
  });

  document.addEventListener("pointermove", onPointerMove, true);
  document.addEventListener("click", onClick, true);

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    document.removeEventListener("pointermove", onPointerMove, true);
    document.removeEventListener("click", onClick, true);
    stopThemeSync();
    if (target && originalPreview) setValue(target, originalPreview.kind, originalPreview.value);
    host.remove();
    delete window.__JIMA_VIEWER__;
  }

  return { destroy };
}

const paletteIcon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22a10 10 0 1 1 10-10c0 2.8-2.2 4-4 4h-2.2a1.8 1.8 0 0 0-1.3 3.1A1.7 1.7 0 0 1 12 22Z"/><circle cx="7.5" cy="10.5" r="1.2" fill="currentColor"/><circle cx="12" cy="7" r="1.2" fill="currentColor"/><circle cx="16.5" cy="10.5" r="1.2" fill="currentColor"/></svg>`;

// Colours come from the theme tokens (src/shared/theme.ts). The host element
// carries `all:initial`, which wins over `:host` rules, so typography is set on
// .sl-shell itself and form controls inherit it explicitly (browsers give
// buttons, inputs and textareas their own system font otherwise).
// Chrome passes the page's own ::selection colours into the shadow tree
// (highlight inheritance), so a site that styles or hides its selection made
// selected text in the editor invisible: the panel sets its own.
const styles = String.raw`
  *{box-sizing:border-box}
  .sl-shell,.sl-outline{font:400 14px/1.45 var(--sl-font);letter-spacing:normal;word-spacing:normal;text-transform:none;text-align:start;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility;font-feature-settings:normal;font-variant:normal;font-kerning:normal}
  .sl-shell button,.sl-shell input,.sl-shell select,.sl-shell textarea{font:inherit;letter-spacing:inherit;color:inherit}
  .sl-shell code,.sl-shell pre{font-family:var(--sl-mono)}
  .sl-shell ::selection{background:color-mix(in srgb,var(--sl-brand) 45%,transparent);color:var(--sl-text)}
  .sl-shell{position:fixed;z-index:2;top:16px;right:16px;width:min(390px,calc(100vw - 32px));max-height:calc(100vh - 32px);display:flex;flex-direction:column;background:var(--sl-bg);color:var(--sl-text);border:1px solid var(--sl-line);border-radius:16px;box-shadow:0 24px 80px #0009;overflow:hidden;pointer-events:auto}
  .sl-shell[dir=rtl]{right:auto;left:16px}
  .sl-toolbar{height:54px;flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:0 10px 0 14px;border-bottom:1px solid var(--sl-line);background:color-mix(in srgb,var(--sl-bg) 93%,transparent);backdrop-filter:blur(14px)}
  .sl-shell[dir=rtl] .sl-toolbar{padding:0 14px 0 10px}
  .sl-brand{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:700;letter-spacing:-.01em}
  .sl-brand-icon{width:26px;height:26px;object-fit:contain;flex:0 0 auto}
  .sl-live{margin-inline-start:auto;margin-inline-end:4px;color:var(--sl-ink);font-size:12px;font-weight:500;padding:4px 9px;background:color-mix(in srgb,var(--sl-brand) 12%,transparent);border-radius:999px}
  .sl-icon{width:30px;height:30px;display:grid;place-items:center;border:0;border-radius:8px;background:transparent;color:var(--sl-muted);font-size:22px;line-height:1;cursor:pointer;padding:0}
  .sl-icon:hover,.sl-icon[aria-expanded=true]{background:var(--sl-soft);color:var(--sl-text)}
  .sl-theme{flex:0 0 auto;padding:14px 16px 12px;border-bottom:1px solid var(--sl-line);background:var(--sl-elev)}
  .sl-theme[hidden]{display:none}
  .sl-theme h3{font-size:13px;font-weight:650;margin:0 0 10px}
  .sl-panel{overflow:auto;overscroll-behavior:contain}
  .sl-empty{min-height:210px;display:grid;place-items:center;align-content:center;padding:32px;text-align:center}
  .sl-target{width:46px;height:46px;display:grid;place-items:center;border:1px solid color-mix(in srgb,var(--sl-brand) 33%,transparent);border-radius:14px;background:color-mix(in srgb,var(--sl-brand) 6%,transparent)}
  .sl-target img{width:38px;height:38px;object-fit:contain}
  .sl-empty h2{font-size:15px;line-height:1.35;margin:14px 0 4px;font-weight:650}
  .sl-empty p{font-size:12px;color:var(--sl-muted);margin:0}
  .sl-outline{display:none;position:fixed;z-index:1;top:0;left:0;pointer-events:none;border:2px solid var(--sl-brand);background:color-mix(in srgb,var(--sl-brand) 7%,transparent);border-radius:4px;box-shadow:0 0 0 1px #07120eaa,0 0 0 4px color-mix(in srgb,var(--sl-brand) 11%,transparent);transition:transform 50ms linear,width 50ms linear,height 50ms linear}
  .sl-editor,.sl-pending{padding:16px}
  .sl-section-head{display:flex;align-items:center;gap:10px;margin-bottom:14px;min-width:0}
  .sl-section-head>span{flex:0 0 auto;color:var(--sl-ink);background:color-mix(in srgb,var(--sl-brand) 8%,transparent);border:1px solid color-mix(in srgb,var(--sl-brand) 22%,transparent);border-radius:6px;padding:3px 7px;font:600 11px/1.3 var(--sl-mono)}
  .sl-section-head>code{color:var(--sl-muted);font:11px/1.4 var(--sl-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:ltr}
  .sl-section-head h2{font-size:16px;font-weight:650;margin:0}
  .sl-pending .sl-section-head>span{margin-inline-start:auto}
  .sl-field{display:block;margin:12px 0}
  .sl-field>span{display:block;color:var(--sl-muted);font-size:12px;font-weight:500;margin:0 0 6px}
  .sl-field textarea,.sl-field input,.sl-field select{width:100%;border:1px solid var(--sl-line);border-radius:9px;background:var(--sl-elev);color:var(--sl-text);font-size:14px;line-height:1.45;padding:10px 11px;outline:none;margin:0}
  .sl-field textarea{min-height:67px;resize:vertical;display:block}
  .sl-field textarea:focus,.sl-field input:focus,.sl-field select:focus{border-color:var(--sl-brand);box-shadow:0 0 0 3px color-mix(in srgb,var(--sl-brand) 14%,transparent)}
  .sl-field textarea[readonly]{color:var(--sl-muted);background:var(--sl-soft)}
  .sl-preview-state{display:flex;align-items:center;gap:7px;color:var(--sl-ink);font-size:12px}
  .sl-preview-state i{width:7px;height:7px;border-radius:50%;background:var(--sl-brand);box-shadow:0 0 0 4px color-mix(in srgb,var(--sl-brand) 12%,transparent)}
  .sl-locations{margin-top:18px;padding-top:14px;border-top:1px solid var(--sl-line)}
  .sl-locations h3{font-size:12px;color:var(--sl-muted);font-weight:600;margin:0 0 9px}
  .sl-loading{display:flex;gap:9px;align-items:center;color:var(--sl-muted);font-size:13px;padding:12px;border:1px dashed var(--sl-line);border-radius:9px}
  .sl-loading i{width:13px;height:13px;border:2px solid var(--sl-line);border-top-color:var(--sl-brand);border-radius:50%;animation:spin .7s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  .sl-hint{color:var(--sl-warn);font-size:12px;margin:0 0 8px}
  .sl-match-wrap{position:relative;margin:9px 0}
  .sl-match{position:relative;display:block;width:100%;text-align:start;border:1px solid var(--sl-line);border-radius:9px;background:var(--sl-elev);color:var(--sl-text);padding:10px 10px 28px;margin:0;cursor:pointer}
  .sl-match:hover,.sl-match.is-active{border-color:var(--sl-brand);background:color-mix(in srgb,var(--sl-brand) 5%,var(--sl-elev))}
  .sl-match>span{display:flex;justify-content:space-between;gap:8px;min-width:0}
  .sl-match strong{font:600 12px/1.4 var(--sl-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:ltr}
  .sl-match small{white-space:nowrap;color:var(--sl-ink);font-size:11px}
  .sl-match code{display:block;color:var(--sl-muted);font:11px/1.45 var(--sl-mono);white-space:pre-wrap;word-break:break-word;margin-top:6px;max-height:48px;overflow:hidden;unicode-bidi:plaintext;text-align:start}
  .sl-github{position:absolute;bottom:7px;inset-inline-start:10px;color:var(--sl-ink);font-size:11px;text-decoration:none}
  .sl-github:hover{text-decoration:underline}
  .sl-best{position:absolute;top:-8px;inset-inline-end:8px;background:var(--sl-brand);color:var(--sl-on-brand);border-radius:4px;padding:1px 6px;font-size:10px;font-weight:700;line-height:1.5;letter-spacing:.02em}
  .sl-warning,.sl-success{padding:11px;border-radius:9px;color:var(--sl-warn);background:color-mix(in srgb,var(--sl-warn) 9%,transparent);border:1px solid color-mix(in srgb,var(--sl-warn) 28%,transparent);font-size:12px;line-height:1.5}
  .sl-success{color:var(--sl-ink);background:color-mix(in srgb,var(--sl-brand) 7%,transparent);border-color:color-mix(in srgb,var(--sl-brand) 28%,transparent)}
  .sl-success a{display:block;color:var(--sl-ink);margin-top:7px}
  .sl-success code{font-size:12px}
  .sl-actions,.sl-save{display:flex;gap:8px;margin-top:16px}
  .sl-actions button{flex:1}
  .sl-primary,.sl-secondary{min-height:39px;border-radius:9px;padding:8px 12px;font-size:14px;font-weight:650;cursor:pointer}
  .sl-primary{border:0;background:var(--sl-brand);color:var(--sl-on-brand)}
  .sl-primary:hover{background:var(--sl-brand-2)}
  .sl-primary:disabled{opacity:.38;cursor:not-allowed}
  .sl-secondary{border:1px solid var(--sl-line);background:var(--sl-elev);color:var(--sl-text)}
  .sl-secondary:hover{background:var(--sl-soft)}
  .sl-link{display:block;margin:15px auto 0;border:0;background:transparent;color:var(--sl-muted);font-size:13px;cursor:pointer}
  .sl-link:hover{color:var(--sl-text)}
  .sl-change-list{display:grid;gap:10px}
  .sl-change{border:1px solid var(--sl-line);border-radius:10px;overflow:hidden;background:var(--sl-elev)}
  .sl-change>div{display:flex;align-items:center;padding:8px 10px;border-bottom:1px solid var(--sl-line)}
  .sl-change strong{font:600 11px/1.4 var(--sl-mono);overflow:hidden;text-overflow:ellipsis;direction:ltr}
  .sl-change button{margin-inline-start:auto;border:0;background:transparent;color:var(--sl-muted);cursor:pointer;font-size:18px;line-height:1}
  .sl-change p{display:flex;flex-direction:column;gap:3px;margin:0;padding:9px 10px;font-size:13px}
  .sl-change del{color:var(--sl-danger)}
  .sl-change ins{color:var(--sl-ink);text-decoration:none}
  .sl-change pre{max-height:145px;overflow:auto;margin:0;padding:10px;background:var(--sl-code-bg);color:var(--sl-code-text);border-top:1px solid var(--sl-line);font-size:11px;line-height:1.5;white-space:pre;direction:ltr;text-align:left}
  .sl-result{margin-top:12px}
  .sl-was{margin:-4px 0 12px;font-size:12px;color:var(--sl-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.sl-was span{color:var(--sl-text)}
  .sl-found{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:9px 11px;border-radius:9px;border:1px solid color-mix(in srgb,var(--sl-brand) 30%,transparent);background:color-mix(in srgb,var(--sl-brand) 7%,transparent);font-size:12px;color:var(--sl-muted)}
  .sl-found a{color:var(--sl-ink);text-decoration:none;direction:ltr;unicode-bidi:isolate}.sl-found a:hover{text-decoration:underline}.sl-found code{font-size:11px}
  .sl-link-site{display:grid;gap:8px;padding:12px;border-radius:10px;border:1px solid var(--sl-line);background:var(--sl-elev);font-size:12px}.sl-link-site strong{font-size:13px}.sl-link-site span{color:var(--sl-muted)}
  .sl-link-site select{width:100%;min-height:38px;border:1px solid var(--sl-line);border-radius:8px;background:var(--sl-bg);color:var(--sl-text);padding:6px 8px;font-size:13px}
  .sl-inline{display:inline;margin:0;padding:0;font-size:12px;text-decoration:underline;color:var(--sl-ink)}
  .sl-editor .sl-actions{margin-top:14px}.sl-editor>.sl-link{margin-top:10px;font-size:12px}.sl-editor>.sl-link:disabled{opacity:.4;cursor:default}
  .sl-next{width:100%;margin-top:10px}
  .sl-field textarea[data-field=next]{min-height:80px;font-size:15px;user-select:text;-webkit-user-select:text}
  .sl-field textarea[data-field=next][readonly]{background:var(--sl-soft);border-color:var(--sl-line);box-shadow:none}
  .sl-success strong{display:block;font-weight:650;margin-bottom:4px}.sl-success span{display:block;margin-top:4px;color:var(--sl-text)}.sl-success span code{direction:ltr;unicode-bidi:isolate}
  .sl-warning strong{display:block;font-weight:650;margin-bottom:4px}.sl-warning>span{display:block;margin-top:4px}.sl-searched code{font-size:11px;direction:ltr;unicode-bidi:isolate;color:var(--sl-text)}
`;

// Initialize only after the stylesheet constant exists. Bundlers may lower
// top-level const declarations, so starting above this point can inject an
// "undefined" stylesheet even though the UI markup itself renders.
const existing = window.__JIMA_VIEWER__;
if (existing) existing.destroy();
else window.__JIMA_VIEWER__ = createEditor();
