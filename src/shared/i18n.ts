import type { ThemeLabels } from "./theme";

export type Locale = "he" | "en";

const copy = {
  he: {
    product: "JimaViewer",
    editMode: "מצב עריכה",
    chooseElement: "בחרו טקסט, קישור או שדה באתר",
    locating: "מאתר את המקור בקוד…",
    noMatch: "הטקסט לא נמצא בקוד של המאגר המשויך.",
    searchedIn: "חיפשנו ב:",
    noMatchHelp: "אם האתר נבנה ממאגר או מענף אחר, שנו את השיוך בתוסף (Save project). רק אם הטקסט מגיע ממסד נתונים, CMS או API אין קובץ שאפשר לערוך.",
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
    savedPrNote: "השינוי נמצא ב־Pull Request ועדיין לא באתר. האתר יתעדכן רק אחרי merge לענף {branch} וסיום הפריסה.",
    openPr: "פתיחת ה־Pull Request",
    savedDirectNote: "נשמר ישירות לענף {branch}. האתר יתעדכן כשהפריסה תסתיים, בדרך כלל תוך דקה–שתיים. אם האתר נבנה מענף אחר, השינוי לא יופיע בו.",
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
    noMatch: "This text was not found in the connected repository.",
    searchedIn: "Searched in:",
    noMatchHelp: "If the site is built from another repository or branch, change the connection in the extension (Save project). Only text served by a database, CMS or API has no file to edit.",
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
    savedPrNote: "The change is in a pull request, not on the site yet. The site updates only after it is merged into {branch} and deployed.",
    openPr: "Open the pull request",
    savedDirectNote: "Saved directly to {branch}. The site updates when the deploy finishes, usually within a minute or two. If the site is built from another branch, the change will not appear there.",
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

const errors: Record<Locale, Record<string, string>> = {
  he: {
    NOT_AUTHENTICATED: "התוסף לא מחובר ל־GitHub (החיבור נמחק כשהדפדפן נסגר). פתחו את התוסף והתחברו מחדש.",
    AUTH_INVALID: "GitHub דחה את החיבור: ה־token פג תוקף או בוטל. פתחו את התוסף, התנתקו והתחברו מחדש.",
    SITE_NOT_CONNECTED: "העמוד הזה עדיין לא משויך למאגר. פתחו את התוסף, בחרו מאגר וענף ולחצו Save project.",
    BINDING_NOT_FOUND: "שיוך הפרויקט נמחק. פתחו את התוסף ושייכו את האתר מחדש.",
    NO_ACCESS: "ל־token אין הרשאה למאגר הזה. ב־fine-grained token צריך לבחור את המאגר ולתת Contents: Read and write ו־Pull requests: Read and write.",
    REPO_NOT_FOUND: "המאגר או הענף לא נמצאו, או שה־token לא כולל את המאגר הזה. בדקו את השיוך בתוסף.",
    RATE_LIMITED: "הגעתם למגבלת הבקשות של GitHub. נסו שוב בעוד כמה דקות.",
    OFFLINE: "אין חיבור ל־GitHub. בדקו את החיבור לאינטרנט ונסו שוב.",
    NO_STAGED_CHANGES: "אין שינויים לשמירה.",
  },
  en: {
    NOT_AUTHENTICATED: "The extension is not connected to GitHub (the connection is cleared when the browser closes). Open the extension and connect again.",
    AUTH_INVALID: "GitHub rejected the connection: the token expired or was revoked. Open the extension, log out and connect again.",
    SITE_NOT_CONNECTED: "This page is not connected to a repository yet. Open the extension, choose a repository and branch, and press Save project.",
    BINDING_NOT_FOUND: "The project connection was removed. Open the extension and connect the site again.",
    NO_ACCESS: "The token has no access to this repository. A fine-grained token needs this repository with Contents and Pull requests set to Read and write.",
    REPO_NOT_FOUND: "The repository or branch was not found, or the token does not include this repository. Check the connection in the extension.",
    RATE_LIMITED: "GitHub's request limit was reached. Try again in a few minutes.",
    OFFLINE: "GitHub cannot be reached. Check the internet connection and try again.",
    NO_STAGED_CHANGES: "There are no changes to save.",
  },
};

export function errorText(locale: Locale, code: string): string | null {
  return errors[locale][code] ?? null;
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
