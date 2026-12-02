import type { ApiResult, DeviceFlowStart, ExtensionMessage } from "./shared/types";
import { loadTheme, themeCss } from "./shared/theme";

const app = document.querySelector<HTMLElement>("#app")!;
const themeStyle = document.head.appendChild(document.createElement("style"));
void loadTheme().then((theme) => { themeStyle.textContent = themeCss(theme, ":root"); }).catch(() => undefined);
const send = async <T>(message: ExtensionMessage): Promise<T> => {
  const response = await chrome.runtime.sendMessage(message) as ApiResult<T>;
  if (!response.ok) throw new Error(response.error || "Unknown error");
  return response.data as T;
};

async function run(): Promise<void> {
  const { oauthClientId: clientId } = await chrome.storage.local.get("oauthClientId") as { oauthClientId?: string };
  if (!clientId) throw new Error("Missing OAuth client ID. Return to the extension and try again.");
  const flow = await send<DeviceFlowStart>({ type: "START_DEVICE_FLOW", clientId });
  app.innerHTML = `<h1>Authorize JimaViewer</h1><p>Use this one-time code on GitHub. This page will finish automatically.</p>
    <div class="code-box"><code>${flow.user_code}</code><button id="copy">Copy code</button></div>
    <ol class="steps"><li>Open GitHub’s device authorization page.</li><li>Paste the code and approve access.</li><li>Return here. JimaViewer will verify the connection.</li></ol>
    <button class="primary" id="open">Open GitHub</button><div id="status" class="status">Waiting for authorization…</div>`;
  document.querySelector("#copy")?.addEventListener("click", () => void navigator.clipboard.writeText(flow.user_code));
  document.querySelector("#open")?.addEventListener("click", () => void chrome.tabs.create({ url: flow.verification_uri }));
  await chrome.tabs.create({ url: flow.verification_uri });
  const deadline = Date.now() + flow.expires_in * 1000;
  let interval = Math.max(flow.interval, 5) * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, interval));
    const result = await send<{ access_token?: string; error?: string; error_description?: string }>({ type: "POLL_DEVICE_FLOW", clientId, deviceCode: flow.device_code });
    if (result.access_token) {
      app.innerHTML = `<div class="success"><div class="check">✓</div><h1>GitHub connected</h1><p class="muted">You can close this tab and activate JimaViewer on your site.</p></div>`;
      return;
    }
    if (result.error === "slow_down") interval += 5000;
    else if (result.error && result.error !== "authorization_pending") throw new Error(result.error_description || result.error);
  }
  throw new Error("The authorization code expired. Start again from the extension.");
}

void run().catch((error) => { app.innerHTML = `<div class="error">${error instanceof Error ? error.message : String(error)}</div>`; });
