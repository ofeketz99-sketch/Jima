import type { ApiResult, DeviceFlowStart, ExtensionMessage } from "./shared/types";
import { errorText, type Locale } from "./shared/i18n";
import { loadTheme, themeCss } from "./shared/theme";

// Sign-in page, opened in its own tab so it stays put while the user creates
// a key on GitHub in another tab (a popup closes as soon as focus leaves it).

const locale: Locale = navigator.languages.some((language) => language.toLowerCase().startsWith("he")) || Intl.DateTimeFormat().resolvedOptions().timeZone === "Asia/Jerusalem" ? "he" : "en";
document.documentElement.lang = locale;
document.documentElement.dir = locale === "he" ? "rtl" : "ltr";

const app = document.querySelector<HTMLElement>("#app")!;
const themeStyle = document.head.appendChild(document.createElement("style"));
void loadTheme().then((theme) => { themeStyle.textContent = themeCss(theme, ":root"); }).catch(() => undefined);

// A classic token with the `repo` scope, prefilled. GitHub supports these
// query parameters, so the user only has to press "Generate token".
const TOKEN_URL = "https://github.com/settings/tokens/new?scopes=repo&description=JimaViewer";

const copy = {
  he: {
    title: "חיבור JimaViewer ל־GitHub",
    lead: "שני צעדים, פעם אחת. אחר כך פשוט לוחצים על טקסט באתר ומשנים אותו.",
    step1: "יוצרים מפתח גישה",
    step1Help: "בדף שייפתח הכול כבר ממולא. גללו לתחתית, לחצו על <b>Generate token</b>, והעתיקו את המפתח (מתחיל ב־<code>ghp_</code>).",
    open: "פתיחת GitHub ליצירת מפתח",
    step2: "מדביקים אותו כאן",
    placeholder: "הדביקו כאן את המפתח",
    remember: "לזכור במחשב הזה (לא צריך להתחבר שוב אחרי סגירת הדפדפן)",
    connect: "חיבור",
    checking: "בודק…",
    done: "מחובר!",
    doneHelp: "חזרו לאתר שלכם ולחצו על JimaViewer, או קליק ימני בדף ← \"עריכת הדף עם JimaViewer\". אפשר לסגור את הלשונית הזו.",
    wrongFormat: "זה לא נראה כמו מפתח של GitHub. הוא מתחיל ב־ghp_ או ב־github_pat_.",
    badKey: "GitHub לא מכיר את המפתח הזה (אולי הועתק חלקית או נמחק). צרו מפתח חדש בצעד 1 והדביקו אותו שוב.",
    safety: "המפתח נשמר רק בתוך התוסף בדפדפן הזה ונשלח רק ל־GitHub. אפשר לבטל אותו בכל רגע בהגדרות GitHub.",
    advanced: "אפשרויות מתקדמות (OAuth App משלכם)",
    clientId: "Client ID של OAuth App עם Device Flow",
    deviceStart: "התחברות עם קוד חד־פעמי",
    deviceCode: "הקלידו את הקוד הזה בדף של GitHub שנפתח:",
    copyCode: "העתקה",
    waiting: "ממתין לאישור ב־GitHub…",
    expired: "הקוד פג תוקף. נסו שוב.",
  },
  en: {
    title: "Connect JimaViewer to GitHub",
    lead: "Two steps, once. After that you just click text on your site and change it.",
    step1: "Create an access key",
    step1Help: "Everything on the page that opens is already filled in. Scroll to the bottom, press <b>Generate token</b>, and copy the key (it starts with <code>ghp_</code>).",
    open: "Open GitHub to create a key",
    step2: "Paste it here",
    placeholder: "Paste the key here",
    remember: "Remember on this computer (no need to sign in again after closing the browser)",
    connect: "Connect",
    checking: "Checking…",
    done: "Connected!",
    doneHelp: "Go back to your site and click JimaViewer, or right-click the page → \"Edit this page with JimaViewer\". You can close this tab.",
    wrongFormat: "This does not look like a GitHub key. It starts with ghp_ or github_pat_.",
    badKey: "GitHub does not recognise this key (it may be partly copied or deleted). Create a new key in step 1 and paste it again.",
    safety: "The key is stored only inside the extension in this browser and is sent only to GitHub. You can revoke it at any time in your GitHub settings.",
    advanced: "Advanced (your own OAuth App)",
    clientId: "OAuth App client ID with Device Flow",
    deviceStart: "Sign in with a one-time code",
    deviceCode: "Enter this code on the GitHub page that opened:",
    copyCode: "Copy",
    waiting: "Waiting for approval on GitHub…",
    expired: "The code expired. Try again.",
  },
}[locale];

const send = async <T>(message: ExtensionMessage): Promise<T> => {
  const response = await chrome.runtime.sendMessage(message) as ApiResult<T>;
  if (!response.ok) throw Object.assign(new Error(response.error || "Unknown error"), { code: response.code });
  return response.data as T;
};

function explain(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  if (code === "AUTH_INVALID") return copy.badKey;
  return (code && errorText(locale, code)) || (error instanceof Error ? error.message : String(error));
}

function showError(text: string): void {
  const box = document.querySelector<HTMLElement>("#error");
  if (box) box.innerHTML = text ? `<div class="error"></div>` : "";
  if (box?.firstElementChild) box.firstElementChild.textContent = text;
}

function showDone(): void {
  app.innerHTML = `<div class="success"><div class="check">✓</div><h1>${copy.done}</h1><p class="muted">${copy.doneHelp}</p></div>`;
}

async function renderSetup(): Promise<void> {
  const { oauthClientId = "" } = await chrome.storage.local.get("oauthClientId") as { oauthClientId?: string };
  app.innerHTML = `<h1>${copy.title}</h1><p class="muted">${copy.lead}</p>
    <ol class="wizard">
      <li><span class="num">1</span><div><strong>${copy.step1}</strong><p class="muted">${copy.step1Help}</p><button class="primary" id="open">${copy.open}</button></div></li>
      <li><span class="num">2</span><div><strong>${copy.step2}</strong>
        <input id="token" type="password" autocomplete="off" spellcheck="false" placeholder="${copy.placeholder}" dir="ltr">
        <label class="check"><input type="checkbox" id="remember" checked><span>${copy.remember}</span></label>
        <button class="primary" id="connect">${copy.connect}</button><div id="error"></div></div></li>
    </ol>
    <p class="muted small">${copy.safety}</p>
    <details class="settings"><summary>${copy.advanced}</summary><div class="card">
      <label class="field"><span>${copy.clientId}</span><input id="client-id" dir="ltr" value=""></label>
      <button id="device">${copy.deviceStart}</button></div></details>`;
  const clientInput = document.querySelector<HTMLInputElement>("#client-id")!;
  clientInput.value = oauthClientId;
  const tokenInput = document.querySelector<HTMLInputElement>("#token")!;
  const connectButton = document.querySelector<HTMLButtonElement>("#connect")!;

  document.querySelector("#open")!.addEventListener("click", () => {
    void chrome.tabs.create({ url: TOKEN_URL });
    tokenInput.focus();
  });

  const connect = async () => {
    const token = tokenInput.value.trim();
    if (!/^(gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}$/u.test(token)) { showError(copy.wrongFormat); return; }
    showError("");
    connectButton.disabled = true;
    connectButton.textContent = copy.checking;
    try {
      await send({ type: "SET_TOKEN", token, remember: document.querySelector<HTMLInputElement>("#remember")!.checked });
      showDone();
    } catch (error) {
      connectButton.disabled = false;
      connectButton.textContent = copy.connect;
      showError(explain(error));
    }
  };
  connectButton.addEventListener("click", () => void connect());
  tokenInput.addEventListener("keydown", (event) => { if (event.key === "Enter") void connect(); });
  // Pasting the key is the last step: connect right away.
  tokenInput.addEventListener("paste", () => setTimeout(() => { if (tokenInput.value.trim().length > 30) void connect(); }, 0));

  document.querySelector("#device")!.addEventListener("click", () => {
    const clientId = clientInput.value.trim();
    if (!clientId) return;
    void chrome.storage.local.set({ oauthClientId: clientId }).then(() => deviceFlow(clientId)).catch((error) => showError(explain(error)));
  });
}

async function deviceFlow(clientId: string): Promise<void> {
  const flow = await send<DeviceFlowStart>({ type: "START_DEVICE_FLOW", clientId });
  app.innerHTML = `<h1>${copy.title}</h1><p>${copy.deviceCode}</p>
    <div class="code-box"><code dir="ltr"></code><button id="copy">${copy.copyCode}</button></div>
    <button class="primary" id="open">GitHub</button><div class="status">${copy.waiting}</div><div id="error"></div>`;
  app.querySelector(".code-box code")!.textContent = flow.user_code;
  document.querySelector("#copy")?.addEventListener("click", () => void navigator.clipboard.writeText(flow.user_code));
  document.querySelector("#open")?.addEventListener("click", () => void chrome.tabs.create({ url: flow.verification_uri }));
  await chrome.tabs.create({ url: flow.verification_uri });
  const deadline = Date.now() + flow.expires_in * 1000;
  let interval = Math.max(flow.interval, 5) * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, interval));
    const result = await send<{ access_token?: string; error?: string; error_description?: string }>({ type: "POLL_DEVICE_FLOW", clientId, deviceCode: flow.device_code });
    if (result.access_token) { showDone(); return; }
    if (result.error === "slow_down") interval += 5000;
    else if (result.error && result.error !== "authorization_pending") throw new Error(result.error_description || result.error);
  }
  throw new Error(copy.expired);
}

void renderSetup().catch((error) => showError(explain(error)));
