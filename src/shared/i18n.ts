import type { ThemeLabels } from "./theme";

export type Locale = "he" | "en";

const copy = {
  he: {
    product: "JimaViewer",
    editMode: "מצב עריכה",
    chooseElement: "בחרו טקסט, קישור או שדה באתר",
    locating: "מאתר את המקור בקוד…",
    noMatch: "לא נמצא מקור מהימן בקוד. ייתכן שהתוכן מגיע ממסד נתונים או משירות חיצוני.",
    original: "תוכן מקורי",
    replacement: "תוכן חדש",
    location: "מיקום בקוד",
    preview: "תצוגה מקדימה",
    stage: "הוסף לשינויים",
    cancel: "ביטול",
    pending: "שינויים ממתינים",
    savePr: "יצירת Pull Request",
    saveDirect: "שמירה ישירה",
    discard: "בטל שינוי",
    openGithub: "פתיחה ב־GitHub",
    chooseMatch: "נמצאו כמה התאמות. בחרו את המקור הנכון.",
    diff: "הבדלים לפני שמירה",
    conflict: "הקוד השתנה מאז תחילת העריכה. רעננו ונסו שוב.",
    saved: "השינוי נשמר ב־GitHub",
    close: "סגירה",
    appearance: "צבעי הממשק",
    themeMode: "ערכת צבעים",
    modeAuto: "אוטומטי",
    modeLight: "בהיר",
    modeDark: "כהה",
    modeMidnight: "חצות",
    accent: "צבע הדגשה",
    customColor: "צבע מותאם אישית",
    resetTheme: "איפוס לברירת המחדל",
    property: "מאפיין",
    bestMatch: "התאמה מובילה",
    commitMessage: "הודעת commit",
    mapped: "ממופה",
  },
  en: {
    product: "JimaViewer",
    editMode: "Edit mode",
    chooseElement: "Select text, a link, or a field on the page",
    locating: "Locating the source…",
    noMatch: "No reliable source was found. The content may come from a database or external service.",
    original: "Original content",
    replacement: "New content",
    location: "Source location",
    preview: "Live preview",
    stage: "Add change",
    cancel: "Cancel",
    pending: "Pending changes",
    savePr: "Create pull request",
    saveDirect: "Save directly",
    discard: "Discard change",
    openGithub: "Open on GitHub",
    chooseMatch: "Several matches were found. Choose the correct source.",
    diff: "Review code changes",
    conflict: "The source changed after editing began. Refresh and try again.",
    saved: "Saved to GitHub",
    close: "Close",
    appearance: "Interface colors",
    themeMode: "Theme",
    modeAuto: "Auto",
    modeLight: "Light",
    modeDark: "Dark",
    modeMidnight: "Midnight",
    accent: "Accent color",
    customColor: "Custom color",
    resetTheme: "Reset to default",
    property: "Property",
    bestMatch: "Best match",
    commitMessage: "Commit message",
    mapped: "mapped",
  },
} as const;

export function localeForPage(): Locale {
  const language = document.documentElement.lang || navigator.language;
  return language.toLowerCase().startsWith("he") ? "he" : "en";
}

export function themeLabels(locale: Locale): ThemeLabels {
  return {
    appearance: t(locale, "appearance"),
    mode: t(locale, "themeMode"),
    modes: { auto: t(locale, "modeAuto"), light: t(locale, "modeLight"), dark: t(locale, "modeDark"), midnight: t(locale, "modeMidnight") },
    accent: t(locale, "accent"),
    custom: t(locale, "customColor"),
    reset: t(locale, "resetTheme"),
  };
}

export function t(locale: Locale, key: keyof (typeof copy)["en"]): string {
  return copy[locale][key];
}
