// Shared look of the in-page editor and the popup: fonts, palettes and the
// user's chosen interface colours. Everything is expressed as CSS custom
// properties so both surfaces stay in sync.

export type ThemeMode = "auto" | "dark" | "light" | "midnight";

export interface UiTheme {
  mode: ThemeMode;
  accent: string;
}

export const THEME_STORAGE_KEY = "uiTheme";

export const DEFAULT_THEME: UiTheme = { mode: "auto", accent: "#71e6b1" };

export const ACCENT_PRESETS: ReadonlyArray<{ id: string; value: string }> = [
  { id: "mint", value: "#71e6b1" },
  { id: "sky", value: "#58a6ff" },
  { id: "violet", value: "#a78bfa" },
  { id: "rose", value: "#f472b6" },
  { id: "amber", value: "#f5b14c" },
  { id: "coral", value: "#ff7b72" },
];

export const THEME_MODES: readonly ThemeMode[] = ["auto", "light", "dark", "midnight"];

// Fonts that exist on the machine. Inter and ui-monospace were referenced
// before, but Inter is rarely installed and Chrome only resolves
// ui-monospace on macOS, so Windows fell back to Courier/Times-like faces.
// Segoe UI, SF and Roboto all ship Hebrew glyphs, so RTL text stays in one face.
export const UI_FONT = `system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Noto Sans","Noto Sans Hebrew","Arial Hebrew",sans-serif`;
export const MONO_FONT = `ui-monospace,"Cascadia Mono","Cascadia Code","SF Mono",SFMono-Regular,Menlo,Consolas,"Liberation Mono","Courier New",monospace`;

interface Palette {
  scheme: "dark" | "light";
  bg: string;
  elev: string;
  soft: string;
  line: string;
  text: string;
  muted: string;
  warn: string;
  danger: string;
  codeBg: string;
  codeText: string;
}

const PALETTES: Record<Exclude<ThemeMode, "auto">, Palette> = {
  dark: { scheme: "dark", bg: "#0d1117", elev: "#161b22", soft: "#21262d", line: "#30363d", text: "#f0f6fc", muted: "#8b949e", warn: "#f2cc60", danger: "#ff938a", codeBg: "#090c10", codeText: "#b1bac4" },
  light: { scheme: "light", bg: "#ffffff", elev: "#f6f8fa", soft: "#eef1f4", line: "#d8dee4", text: "#1f2328", muted: "#656d76", warn: "#9a6700", danger: "#cf222e", codeBg: "#f6f8fa", codeText: "#3d444d" },
  midnight: { scheme: "dark", bg: "#0b1020", elev: "#121a2e", soft: "#1a2440", line: "#26324f", text: "#eef2ff", muted: "#8e9bbd", warn: "#f2cc60", danger: "#ff938a", codeBg: "#070b16", codeText: "#b8c2e0" },
};

const HEX = /^#[0-9a-f]{6}$/iu;

export function sanitizeTheme(raw: unknown): UiTheme {
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<UiTheme>;
  const mode = THEME_MODES.includes(value.mode as ThemeMode) ? value.mode as ThemeMode : DEFAULT_THEME.mode;
  const accent = typeof value.accent === "string" && HEX.test(value.accent) ? value.accent.toLowerCase() : DEFAULT_THEME.accent;
  return { mode, accent };
}

function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("")}`;
}

function mix(a: string, b: string, amountOfB: number): string {
  const ca = rgb(a);
  const cb = rgb(b);
  return toHex([0, 1, 2].map((i) => ca[i] + (cb[i] - ca[i]) * amountOfB) as [number, number, number]);
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Moves the accent toward black or white until it reads as text on `bg`. */
function readableOn(accent: string, bg: string, minimum = 4.5): string {
  const toward = luminance(bg) > 0.5 ? "#000000" : "#ffffff";
  for (let step = 0; step <= 20; step += 1) {
    const candidate = mix(accent, toward, step * 0.05);
    if (contrast(candidate, bg) >= minimum) return candidate;
  }
  return toward;
}

function varsFor(palette: Palette, accent: string): string {
  // On light backgrounds a pale accent is fine as a fill but not as text,
  // so the fill and the "ink" (accent-coloured text) are separate tokens.
  const fill = palette.scheme === "light" && contrast(accent, palette.bg) < 1.6 ? readableOn(accent, palette.bg, 3) : accent;
  const onFill = contrast(fill, "#000000") >= contrast(fill, "#ffffff") ? "#07120e" : "#ffffff";
  const ink = readableOn(accent, palette.bg);
  const hover = mix(fill, "#000000", 0.12);
  return [
    `color-scheme:${palette.scheme}`,
    `--sl-bg:${palette.bg}`,
    `--sl-elev:${palette.elev}`,
    `--sl-soft:${palette.soft}`,
    `--sl-line:${palette.line}`,
    `--sl-text:${palette.text}`,
    `--sl-muted:${palette.muted}`,
    `--sl-warn:${palette.warn}`,
    `--sl-danger:${palette.danger}`,
    `--sl-code-bg:${palette.codeBg}`,
    `--sl-code-text:${palette.codeText}`,
    `--sl-brand:${fill}`,
    `--sl-brand-2:${hover}`,
    `--sl-on-brand:${onFill}`,
    `--sl-ink:${ink}`,
    `--sl-font:${UI_FONT}`,
    `--sl-mono:${MONO_FONT}`,
  ].join(";");
}

/** CSS that defines every theme token on `selector` for the chosen theme. */
export function themeCss(theme: UiTheme, selector: string): string {
  const safe = sanitizeTheme(theme);
  if (safe.mode !== "auto") return `${selector}{${varsFor(PALETTES[safe.mode], safe.accent)}}`;
  return `${selector}{${varsFor(PALETTES.dark, safe.accent)}}@media (prefers-color-scheme:light){${selector}{${varsFor(PALETTES.light, safe.accent)}}}`;
}

export interface ThemeLabels {
  appearance: string;
  mode: string;
  modes: Record<ThemeMode, string>;
  accent: string;
  custom: string;
  reset: string;
}

/** Markup for the colour controls. Values are fixed or validated hex, so no escaping is needed. */
export function themeControlsHtml(theme: UiTheme, labels: ThemeLabels): string {
  const safe = sanitizeTheme(theme);
  const custom = !ACCENT_PRESETS.some((preset) => preset.value === safe.accent);
  return `<div class="th-group"><span class="th-label">${labels.mode}</span><div class="th-modes" role="radiogroup">${THEME_MODES.map((mode) => `<button type="button" role="radio" aria-checked="${mode === safe.mode}" class="th-mode${mode === safe.mode ? " is-on" : ""}" data-theme-mode="${mode}">${labels.modes[mode]}</button>`).join("")}</div></div>
    <div class="th-group"><span class="th-label">${labels.accent}</span><div class="th-swatches">${ACCENT_PRESETS.map((preset) => `<button type="button" class="th-swatch${preset.value === safe.accent ? " is-on" : ""}" style="--sw:${preset.value}" data-theme-accent="${preset.value}" aria-label="${preset.id}" aria-pressed="${preset.value === safe.accent}"></button>`).join("")}<label class="th-swatch th-custom${custom ? " is-on" : ""}" style="--sw:${safe.accent}" title="${labels.custom}"><input type="color" data-theme-custom value="${safe.accent}" aria-label="${labels.custom}"></label></div></div>
    <button type="button" class="th-reset" data-theme-reset>${labels.reset}</button>`;
}

export const THEME_CONTROLS_CSS = `.th-group{margin:0 0 12px}.th-label{display:block;color:var(--sl-muted);font-size:12px;margin:0 0 6px}.th-modes{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:3px;border:1px solid var(--sl-line);border-radius:9px;background:var(--sl-elev)}.th-mode{min-height:30px;border:0;border-radius:6px;background:transparent;color:var(--sl-muted);font:inherit;font-size:12px;font-weight:600;cursor:pointer;padding:4px}.th-mode:hover{color:var(--sl-text)}.th-mode.is-on{background:var(--sl-brand);color:var(--sl-on-brand)}.th-swatches{display:flex;flex-wrap:wrap;gap:8px}.th-swatch{position:relative;width:28px;height:28px;min-height:0;padding:0;border-radius:50%;border:2px solid var(--sl-bg);background:var(--sw);box-shadow:0 0 0 1px var(--sl-line);cursor:pointer}.th-swatch.is-on{box-shadow:0 0 0 2px var(--sl-text)}.th-custom{background:conic-gradient(#ff7b72,#f5b14c,#71e6b1,#58a6ff,#a78bfa,#f472b6,#ff7b72);overflow:hidden}.th-custom.is-on{background:var(--sw)}.th-custom input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;border:0;padding:0}.th-reset{border:0;background:transparent;color:var(--sl-muted);font:inherit;font-size:12px;cursor:pointer;padding:2px 0;min-height:0}.th-reset:hover{color:var(--sl-text);text-decoration:underline}`;

/** Reads a theme change out of a click/input event on the controls, or null. */
export function themeFromEvent(event: Event, current: UiTheme): UiTheme | null {
  const element = event.target as HTMLElement | null;
  if (!element) return null;
  if (event.type === "input" || event.type === "change") {
    if (element instanceof HTMLInputElement && element.matches("[data-theme-custom]")) return sanitizeTheme({ ...current, accent: element.value });
    return null;
  }
  const button = element.closest<HTMLElement>("[data-theme-mode],[data-theme-accent],[data-theme-reset]");
  if (!button) return null;
  if (button.dataset.themeMode) return sanitizeTheme({ ...current, mode: button.dataset.themeMode });
  if (button.dataset.themeAccent) return sanitizeTheme({ ...current, accent: button.dataset.themeAccent });
  if (button.hasAttribute("data-theme-reset")) return { ...DEFAULT_THEME };
  return null;
}

export async function loadTheme(): Promise<UiTheme> {
  const stored = await chrome.storage.local.get(THEME_STORAGE_KEY);
  return sanitizeTheme(stored[THEME_STORAGE_KEY]);
}

export async function saveTheme(theme: UiTheme): Promise<void> {
  await chrome.storage.local.set({ [THEME_STORAGE_KEY]: sanitizeTheme(theme) });
}

export function onThemeChange(callback: (theme: UiTheme) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes[THEME_STORAGE_KEY]) callback(sanitizeTheme(changes[THEME_STORAGE_KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
