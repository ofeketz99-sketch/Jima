import { applyCandidate, lineDiff } from "./lib/patcher";
import { localeForPage, t, type Locale } from "./shared/i18n";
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
  root.innerHTML = `<style>${styles}</style><div class="sl-shell" dir="${rtl ? "rtl" : "ltr"}">
    <div class="sl-toolbar"><span class="sl-brand"><img class="sl-brand-icon" src="${brandIcon}" alt="">${t(locale, "product")}</span><span class="sl-live">${t(locale, "editMode")}</span><button class="sl-icon" data-action="close" aria-label="${t(locale, "close")}">×</button></div>
    <main class="sl-panel"><section class="sl-empty"><div class="sl-target"><img src="${brandIcon}" alt=""></div><h2>${t(locale, "chooseElement")}</h2><p>HTML · React · Vite · Next.js</p></section></main>
  </div><div class="sl-outline"></div>`;

  const panel = root.querySelector<HTMLElement>(".sl-panel")!;
  const outline = root.querySelector<HTMLElement>(".sl-outline")!;
  let target: HTMLElement | null = null;
  let originalPreview: { kind: EditableKind; value: string } | null = null;
  let activeSnapshot: ElementSnapshot | null = null;
  let binding: RepositoryBinding | null = null;
  let candidates: SourceCandidate[] = [];
  let selected: SourceCandidate | null = null;
  let destroyed = false;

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
    return value.replace(/\s+/gu, " ").trim();
  }

  function valueFor(element: HTMLElement, kind: EditableKind): string {
    if (kind === "text") return normalize(element.innerText || element.textContent || "");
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

  function candidateCard(item: SourceCandidate, index: number): string {
    const active = selected?.id === item.id ? " is-active" : "";
    const percent = Math.round(item.confidence * 100);
    const githubUrl = binding ? `https://github.com/${encodeURIComponent(binding.owner)}/${encodeURIComponent(binding.repo)}/blob/${encodeURIComponent(binding.branch)}/${item.path.split("/").map(encodeURIComponent).join("/")}#L${item.line}` : "";
    return `<div class="sl-match-wrap"><button class="sl-match${active}" data-candidate="${escapeHtml(item.id)}">
      <span><strong>${escapeHtml(item.path)}</strong><small>${item.line}:${item.column + 1} · ${percent}%${item.explicit ? " · mapped" : ""}</small></span>
      <code>${escapeHtml(item.context.slice(0, 180))}</code>
      ${index === 0 ? '<b class="sl-best">Best match</b>' : ""}
    </button>${githubUrl ? `<a class="sl-github" href="${escapeHtml(githubUrl)}" target="_blank" rel="noreferrer">${t(locale, "openGithub")}</a>` : ""}</div>`;
  }

  function renderEditor(snapshot: ElementSnapshot, kinds: EditableKind[], loading = true): void {
    panel.innerHTML = `<section class="sl-editor">
      <div class="sl-section-head"><span>${escapeHtml(snapshot.tagName)}</span><code>${escapeHtml(snapshot.domPath)}</code></div>
      ${kinds.length > 1 ? `<label class="sl-field"><span>Property</span><select data-field="kind">${kinds.map((kind) => `<option value="${kind}"${kind === snapshot.kind ? " selected" : ""}>${kind}</option>`).join("")}</select></label>` : ""}
      <label class="sl-field"><span>${t(locale, "original")}</span><textarea readonly>${escapeHtml(snapshot.value)}</textarea></label>
      <label class="sl-field"><span>${t(locale, "replacement")}</span><textarea data-field="next">${escapeHtml(snapshot.value)}</textarea></label>
      <div class="sl-preview-state"><i></i>${t(locale, "preview")}</div>
      <div class="sl-locations"><h3>${t(locale, "location")}</h3><div class="sl-matches">${loading ? `<div class="sl-loading"><i></i>${t(locale, "locating")}</div>` : ""}</div></div>
      <div class="sl-actions"><button class="sl-secondary" data-action="cancel">${t(locale, "cancel")}</button><button class="sl-primary" data-action="stage" disabled>${t(locale, "stage")}</button></div>
    </section>`;
  }

  function renderCandidates(): void {
    const matches = panel.querySelector<HTMLElement>(".sl-matches");
    if (!matches) return;
    if (!candidates.length) matches.innerHTML = `<div class="sl-warning">${t(locale, "noMatch")}</div>`;
    else {
      matches.innerHTML = `${candidates.length > 1 ? `<p class="sl-hint">${t(locale, "chooseMatch")}</p>` : ""}${candidates.map(candidateCard).join("")}`;
      selected = candidates.length === 1 || candidates[0].confidence >= 0.9 ? candidates[0] : null;
      if (selected) matches.querySelector(`[data-candidate="${CSS.escape(selected.id)}"]`)?.classList.add("is-active");
    }
    const stage = panel.querySelector<HTMLButtonElement>("[data-action=stage]");
    if (stage) stage.disabled = !selected;
  }

  async function selectElement(element: HTMLElement, kind?: EditableKind): Promise<void> {
    const kinds = editableKinds(element);
    if (!kinds.length) return;
    target = element;
    const chosenKind = kind && kinds.includes(kind) ? kind : kinds[0];
    activeSnapshot = snapshotFor(element, chosenKind);
    originalPreview = { kind: chosenKind, value: activeSnapshot.value };
    candidates = [];
    selected = null;
    moveOutline(element);
    renderEditor(activeSnapshot, kinds, true);
    try {
      const result = await send<{ binding: RepositoryBinding; candidates: SourceCandidate[] }>({ type: "LOCATE_SOURCE", pageUrl: location.href, snapshot: activeSnapshot });
      binding = result.binding;
      candidates = result.candidates;
      renderCandidates();
    } catch (error) {
      const message = error instanceof Error && error.message === "SITE_NOT_CONNECTED"
        ? (locale === "he" ? "האתר עדיין לא משויך למאגר. פתחו את התוסף והוסיפו פרויקט." : "This site is not connected to a repository. Open the extension to add it.")
        : (error instanceof Error ? error.message : String(error));
      const matches = panel.querySelector<HTMLElement>(".sl-matches");
      if (matches) matches.innerHTML = `<div class="sl-warning">${escapeHtml(message)}</div>`;
    }
  }

  function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]!);
  }

  async function showPending(): Promise<void> {
    if (!binding) return;
    const staged = await send<StagedChange[]>({ type: "LIST_STAGED", bindingId: binding.id });
    const diffs = staged.map((change) => {
      let diff = "";
      try { diff = lineDiff(change.candidate.source, applyCandidate(change.candidate.source, change.candidate, change.nextValue), change.candidate.path); }
      catch { diff = `${change.candidate.path}: preview unavailable`; }
      return `<article class="sl-change"><div><strong>${escapeHtml(change.candidate.path)}:${change.candidate.line}</strong><button data-remove="${change.id}">×</button></div><p><del>${escapeHtml(change.snapshot.value)}</del><ins>${escapeHtml(change.nextValue)}</ins></p><pre>${escapeHtml(diff)}</pre></article>`;
    }).join("");
    panel.innerHTML = `<section class="sl-pending"><div class="sl-section-head"><h2>${t(locale, "pending")}</h2><span>${staged.length}</span></div>
      <div class="sl-change-list">${diffs || `<div class="sl-warning">${locale === "he" ? "אין שינויים ממתינים" : "No pending changes"}</div>`}</div>
      ${staged.length ? `<label class="sl-field"><span>Commit message</span><input data-field="message" value="Update website copy with JimaViewer"></label>
      <div class="sl-save"><button class="sl-primary" data-action="commit-pr">${t(locale, "savePr")}</button><button class="sl-secondary" data-action="commit-direct">${t(locale, "saveDirect")}</button></div>` : ""}
      <button class="sl-link" data-action="back">${locale === "he" ? "חזרה לבחירה" : "Back to selection"}</button>
      <div class="sl-result"></div></section>`;
  }

  async function stageCurrent(): Promise<void> {
    const input = panel.querySelector<HTMLTextAreaElement>("[data-field=next]");
    if (!target || !activeSnapshot || !selected || !binding || !input) return;
    const change: StagedChange = {
      id: crypto.randomUUID(),
      bindingId: binding.id,
      pageUrl: location.href,
      snapshot: activeSnapshot,
      candidate: selected,
      nextValue: input.value,
      createdAt: Date.now(),
    };
    await send({ type: "STAGE_CHANGE", change });
    await showPending();
  }

  async function commit(mode: "pull-request" | "direct"): Promise<void> {
    if (!binding) return;
    const resultBox = panel.querySelector<HTMLElement>(".sl-result");
    const message = panel.querySelector<HTMLInputElement>("[data-field=message]")?.value || "Update website copy with JimaViewer";
    panel.querySelectorAll<HTMLButtonElement>("button").forEach((button) => { button.disabled = true; });
    try {
      const result = await send<{ operation: { prUrl?: string; commitSha: string } }>({ type: "COMMIT_CHANGES", bindingId: binding.id, mode, message });
      if (resultBox) resultBox.innerHTML = `<div class="sl-success">${t(locale, "saved")}${result.operation.prUrl ? `<a href="${escapeHtml(result.operation.prUrl)}" target="_blank">Pull Request</a>` : `<code>${result.operation.commitSha.slice(0, 8)}</code>`}</div>`;
    } catch (error) {
      const isConflict = error instanceof Error && (error as Error & { code?: string }).code === "CONFLICT";
      if (resultBox) resultBox.innerHTML = `<div class="sl-warning">${isConflict ? t(locale, "conflict") : escapeHtml(error instanceof Error ? error.message : String(error))}</div>`;
      panel.querySelectorAll<HTMLButtonElement>("button").forEach((button) => { button.disabled = false; });
    }
  }

  function onPointerMove(event: PointerEvent): void {
    const element = event.target;
    if (!(element instanceof HTMLElement) || element === host || host.contains(element)) return;
    if (!editableKinds(element).length) { outline.style.display = "none"; return; }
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

  root.addEventListener("input", (event) => {
    const input = event.target as HTMLTextAreaElement;
    if (input.matches("[data-field=next]") && target && activeSnapshot) setValue(target, activeSnapshot.kind, input.value);
  });

  root.addEventListener("change", (event) => {
    const select = event.target as HTMLSelectElement;
    if (select.matches("[data-field=kind]") && target) {
      if (originalPreview) setValue(target, originalPreview.kind, originalPreview.value);
      void selectElement(target, select.value as EditableKind);
    }
  });

  root.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLElement>("button");
    if (!button) return;
    const candidateId = button.dataset.candidate;
    if (candidateId) {
      selected = candidates.find((item) => item.id === candidateId) ?? null;
      root.querySelectorAll(".sl-match").forEach((item) => item.classList.toggle("is-active", (item as HTMLElement).dataset.candidate === candidateId));
      const stage = panel.querySelector<HTMLButtonElement>("[data-action=stage]");
      if (stage) stage.disabled = !selected;
      return;
    }
    const removeId = button.dataset.remove;
    if (removeId && binding) {
      void send({ type: "REMOVE_STAGED", bindingId: binding.id, changeId: removeId }).then(showPending);
      return;
    }
    switch (button.dataset.action) {
      case "close": destroy(); break;
      case "cancel":
        if (target && originalPreview) setValue(target, originalPreview.kind, originalPreview.value);
        target = null; activeSnapshot = null; outline.style.display = "none";
        panel.innerHTML = `<section class="sl-empty"><div class="sl-target"><img src="${brandIcon}" alt=""></div><h2>${t(locale, "chooseElement")}</h2><p>HTML · React · Vite · Next.js</p></section>`;
        break;
      case "stage": void stageCurrent(); break;
      case "commit-pr": void commit("pull-request"); break;
      case "commit-direct": void commit("direct"); break;
      case "back":
        panel.innerHTML = `<section class="sl-empty"><div class="sl-target"><img src="${brandIcon}" alt=""></div><h2>${t(locale, "chooseElement")}</h2><p>HTML · React · Vite · Next.js</p></section>`;
        break;
    }
  });

  document.addEventListener("pointermove", onPointerMove, true);
  document.addEventListener("click", onClick, true);

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    document.removeEventListener("pointermove", onPointerMove, true);
    document.removeEventListener("click", onClick, true);
    if (target && originalPreview) setValue(target, originalPreview.kind, originalPreview.value);
    host.remove();
    delete window.__JIMA_VIEWER__;
  }

  return { destroy };
}

const styles = String.raw`
  :host{--sl-bg:#0d1117;--sl-elev:#161b22;--sl-soft:#21262d;--sl-line:#30363d;--sl-text:#f0f6fc;--sl-muted:#8b949e;--sl-brand:#71e6b1;--sl-brand-2:#4dc792;--sl-warn:#f2cc60;color-scheme:dark;position:fixed;inset:0;z-index:2147483646;pointer-events:none;font:14px/1.45 Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  *{box-sizing:border-box}.sl-shell{position:fixed;top:16px;right:16px;width:min(390px,calc(100vw - 32px));max-height:calc(100vh - 32px);display:flex;flex-direction:column;background:var(--sl-bg);color:var(--sl-text);border:1px solid var(--sl-line);border-radius:16px;box-shadow:0 24px 80px #0009;overflow:hidden;pointer-events:auto}.sl-shell[dir=rtl]{right:auto;left:16px}.sl-toolbar{height:54px;display:flex;align-items:center;gap:10px;padding:0 14px;border-bottom:1px solid var(--sl-line);background:#0d1117ee;backdrop-filter:blur(14px)}.sl-brand{display:flex;align-items:center;gap:8px;font-weight:760;letter-spacing:-.02em}.sl-brand-icon{width:26px;height:26px;object-fit:contain;flex:0 0 auto}.sl-live{margin-inline-start:auto;color:var(--sl-brand);font-size:12px;padding:4px 8px;background:#71e6b115;border-radius:999px}.sl-icon{width:30px;height:30px;border:0;border-radius:8px;background:transparent;color:var(--sl-muted);font-size:22px;cursor:pointer}.sl-icon:hover{background:var(--sl-soft);color:var(--sl-text)}.sl-panel{overflow:auto;overscroll-behavior:contain}.sl-empty{min-height:210px;display:grid;place-items:center;align-content:center;padding:32px;text-align:center}.sl-target{width:46px;height:46px;display:grid;place-items:center;color:var(--sl-brand);border:1px solid #71e6b155;border-radius:14px;background:#71e6b10d;font-size:25px}.sl-target img{width:38px;height:38px;object-fit:contain}.sl-empty h2{font-size:15px;margin:14px 0 3px;font-weight:650}.sl-empty p{font-size:12px;color:var(--sl-muted);margin:0}.sl-outline{display:none;position:fixed;top:0;left:0;pointer-events:none;border:2px solid var(--sl-brand);background:#71e6b112;border-radius:4px;box-shadow:0 0 0 1px #07120eaa,0 0 0 4px #71e6b11c;transition:transform 50ms linear,width 50ms linear,height 50ms linear}.sl-editor,.sl-pending{padding:16px}.sl-section-head{display:flex;align-items:center;gap:10px;margin-bottom:14px;min-width:0}.sl-section-head>span{flex:0 0 auto;color:var(--sl-brand);background:#71e6b112;border:1px solid #71e6b133;border-radius:6px;padding:3px 7px;font:600 11px ui-monospace,monospace}.sl-section-head>code{color:var(--sl-muted);font:11px ui-monospace,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.sl-section-head h2{font-size:16px;margin:0}.sl-pending .sl-section-head>span{margin-inline-start:auto}.sl-field{display:block;margin:12px 0}.sl-field>span{display:block;color:var(--sl-muted);font-size:12px;margin:0 0 6px}.sl-field textarea,.sl-field input,.sl-field select{width:100%;border:1px solid var(--sl-line);border-radius:9px;background:var(--sl-elev);color:var(--sl-text);font:14px/1.45 inherit;padding:10px 11px;outline:none}.sl-field textarea{min-height:67px;resize:vertical}.sl-field textarea:focus,.sl-field input:focus,.sl-field select:focus{border-color:var(--sl-brand);box-shadow:0 0 0 3px #71e6b11a}.sl-field textarea[readonly]{color:var(--sl-muted);background:#11161c}.sl-preview-state{display:flex;align-items:center;gap:7px;color:var(--sl-brand);font-size:12px}.sl-preview-state i{width:7px;height:7px;border-radius:50%;background:var(--sl-brand);box-shadow:0 0 0 4px #71e6b118}.sl-locations{margin-top:18px;padding-top:14px;border-top:1px solid var(--sl-line)}.sl-locations h3{font-size:12px;color:var(--sl-muted);font-weight:550;margin:0 0 9px}.sl-loading{display:flex;gap:9px;align-items:center;color:var(--sl-muted);padding:12px;border:1px dashed var(--sl-line);border-radius:9px}.sl-loading i{width:13px;height:13px;border:2px solid var(--sl-line);border-top-color:var(--sl-brand);border-radius:50%;animation:spin .7s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}.sl-hint{color:var(--sl-warn);font-size:12px;margin:0 0 8px}.sl-match-wrap{position:relative;margin:7px 0}.sl-match{position:relative;display:block;width:100%;text-align:start;border:1px solid var(--sl-line);border-radius:9px;background:var(--sl-elev);color:var(--sl-text);padding:10px 10px 27px;margin:0;cursor:pointer}.sl-match:hover,.sl-match.is-active{border-color:var(--sl-brand);background:#71e6b10b}.sl-match>span{display:flex;justify-content:space-between;gap:8px}.sl-match strong{font:600 12px ui-monospace,monospace;overflow:hidden;text-overflow:ellipsis}.sl-match small{white-space:nowrap;color:var(--sl-brand);font-size:10px}.sl-match code{display:block;color:var(--sl-muted);font:10px/1.4 ui-monospace,monospace;white-space:pre-wrap;margin-top:6px;max-height:44px;overflow:hidden}.sl-github{position:absolute;bottom:7px;inset-inline-start:10px;color:var(--sl-brand);font-size:10px;text-decoration:none}.sl-github:hover{text-decoration:underline}.sl-best{position:absolute;top:-7px;inset-inline-end:8px;background:var(--sl-brand);color:#07120e;border-radius:4px;padding:1px 5px;font-size:8px;text-transform:uppercase}.sl-warning,.sl-success{padding:11px;border-radius:9px;color:#f5d97b;background:#f2cc6012;border:1px solid #f2cc6040;font-size:12px}.sl-success{color:var(--sl-brand);background:#71e6b10f;border-color:#71e6b13f}.sl-success a{display:block;color:var(--sl-brand);margin-top:7px}.sl-actions,.sl-save{display:flex;gap:8px;margin-top:16px}.sl-actions button{flex:1}.sl-primary,.sl-secondary{min-height:39px;border-radius:9px;padding:8px 12px;font-weight:650;cursor:pointer}.sl-primary{border:0;background:var(--sl-brand);color:#06130d}.sl-primary:hover{background:var(--sl-brand-2)}.sl-primary:disabled{opacity:.38;cursor:not-allowed}.sl-secondary{border:1px solid var(--sl-line);background:var(--sl-elev);color:var(--sl-text)}.sl-link{display:block;margin:15px auto 0;border:0;background:transparent;color:var(--sl-muted);cursor:pointer}.sl-change-list{display:grid;gap:10px}.sl-change{border:1px solid var(--sl-line);border-radius:10px;overflow:hidden;background:var(--sl-elev)}.sl-change>div{display:flex;align-items:center;padding:8px 10px;border-bottom:1px solid var(--sl-line)}.sl-change strong{font:600 11px ui-monospace,monospace;overflow:hidden;text-overflow:ellipsis}.sl-change button{margin-inline-start:auto;border:0;background:transparent;color:var(--sl-muted);cursor:pointer;font-size:18px}.sl-change p{display:flex;flex-direction:column;gap:3px;margin:0;padding:9px 10px;font-size:12px}.sl-change del{color:#ff938a}.sl-change ins{color:var(--sl-brand);text-decoration:none}.sl-change pre{max-height:145px;overflow:auto;margin:0;padding:10px;background:#090c10;color:#b1bac4;border-top:1px solid var(--sl-line);font:10px/1.5 ui-monospace,monospace;white-space:pre}.sl-result{margin-top:12px}
  @media (prefers-color-scheme:light){:host{--sl-bg:#fff;--sl-elev:#f6f8fa;--sl-soft:#eef1f4;--sl-line:#d8dee4;--sl-text:#1f2328;--sl-muted:#656d76;--sl-brand:#087f5b;--sl-brand-2:#066b4d;--sl-warn:#9a6700;color-scheme:light}.sl-toolbar{background:#ffffffed}.sl-match,.sl-field textarea,.sl-field input,.sl-field select{box-shadow:0 1px 0 #1f23280a}.sl-field textarea[readonly]{background:#f3f4f6}.sl-change pre{background:#f6f8fa;color:#3d444d}.sl-primary{color:#fff}}
`;

// Initialize only after the stylesheet constant exists. Bundlers may lower
// top-level const declarations, so starting above this point can inject an
// "undefined" stylesheet even though the UI markup itself renders.
const existing = window.__JIMA_VIEWER__;
if (existing) existing.destroy();
else window.__JIMA_VIEWER__ = createEditor();
