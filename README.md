<p align="center">
  <img src="assets/branding/jimaviewer-pinscher-master.png" width="128" alt="JimaViewer pinscher icon">
</p>

# JimaViewer

JimaViewer הוא תוסף Chromium עצמאי לעריכה ויזואלית, נקודתית ובטוחה של טקסטים וקישורים באתר קיים, ולשמירת השינוי בקוד המקור ב־GitHub. אין במוצר מודל AI, שירות LLM, יצירת קוד או תלות בספק אירוח.

גרסת MVP זו מממשת מסלול אמיתי: בחירת אלמנט באתר → איתור מועמדים ב־HTML/JS/TS/JSX/TSX/JSON → תצוגה מקדימה מיידית → בחירת מקור → צבירת שינויים → diff → בדיקת SHA ותחביר → commit ישיר או ענף ו־Pull Request.

## מה עובד

- תוסף Manifest V3 שנבנה ל־Chrome, Edge ו־Vivaldi.
- הפעלה לפי דרישה עם `activeTab`; אין הרשאת קריאה קבועה לכל האתרים.
- שכבת בחירה וחלונית עריכה ב־Shadow DOM, עם מצב בהיר/כהה, עברית/אנגלית ו־RTL/LTR.
- בחירת צבעי ממשק: ערכת צבעים (אוטומטי/בהיר/כהה/חצות) וצבע הדגשה מוכן או מותאם אישית, מכפתור הפלטה בחלונית או מה־popup. הבחירה נשמרת ומסונכרנת.
- כותרות, פסקאות, טקסט כפתורים ותפריטים, `href`, `placeholder`, `aria-label`, `title` ו־`alt`.
- איתור AST למחרוזות, JSXText, מאפייני JSX, משתנים, מערכים, אובייקטים וקובצי JSON.
- איתור HTML/Vue/Svelte/Astro (כולל entities ושבירות שורה), Markdown/YAML, ומצב universal למאגרים ללא שינוי build.
- תוסף Vite אופציונלי שמוסיף מיקום מקור מפורש לאלמנטים מקומפלים.
- הצגת מספר התאמות והקשר; אין שינוי אוטומטי כשאין התאמה אמינה.
- תצוגה מקדימה, ביטול, רשימת שינויים ממתינים ו־diff.
- OAuth Device Flow ללא client secret, וכן token עדין ברמת session לצורכי פיתוח.
- שמירה בטוחה דרך Git Data API: blobs → tree → commit → ref → PR.
- עצירה כאשר SHA הקובץ השתנה, ולידציית תחביר לפני כתיבה, ללא force push.
- היסטוריה מקומית של commits ו־PRs וקישור ישיר ל־GitHub.
- אפליקציית React/Vite אמיתית תחת `demo/`, עם build mapping פעיל.

## איך משתמשים (בקצרה)

1. מתקינים פעם אחת (`npm install`, `npm run build`, טוענים את `dist` ב־Vivaldi/Chrome/Edge). ההסבר המלא נמצא ב[הוראות ההתקנה](docs/INSTALL.md).
2. לוחצים על JimaViewer ← **התחברות ל־GitHub**, יוצרים מפתח בלחיצה ומדביקים.
3. באתר: קליק ימני ← **עריכת הדף עם JimaViewer** (או Alt+Shift+E), לוחצים על טקסט, כותבים ולוחצים **שמירה באתר**.

## התחלה מהירה

```bash
npm install
npm run check
```

ה־build של התוסף נמצא ב־`dist/`. אפליקציית ההדגמה:

```bash
npm run dev:demo
```

פתחו `http://localhost:3000`, טענו את התוסף לפי [הוראות ההתקנה](docs/INSTALL.md), חברו את origin למאגר שמכיל את הפרויקט, והפעילו **Edit this page**.

## מבנה

```text
src/background.ts                 service worker, storage and orchestration
src/content.ts                    selector, Shadow DOM editor and live preview
src/lib/locator.ts                AST/JSON/HTML source locator and ranking
src/lib/patcher.ts                minimal byte-range patch, diff and validation
src/lib/github.ts                 auth, reads, conflict checks, commit and PR
packages/vite-plugin-jimaviewer/  optional explicit build mapping
demo/                             real React/Vite demonstration project
tests/                            locator, patch, mapping and GitHub safety tests
```

## מסמכים

- [התקנה ב־Chrome וב־Vivaldi](docs/INSTALL.md)
- [הגדרת GitHub](docs/GITHUB_SETUP.md)
- [ארכיטקטורה ואיומי בטיחות](docs/ARCHITECTURE.md)
- [מחקר פרויקטים קיימים ורישיונות](docs/RESEARCH.md)
- [בדיקות והדגמה מלאה](docs/TESTING.md)
- [מגבלות מפורשות](docs/LIMITATIONS.md)

## פקודות

| פקודה | תוצאה |
| --- | --- |
| `npm test` | בדיקות אוטומטיות |
| `npm run build` | תוסף unpacked תחת `dist/` |
| `npm run build:demo` | build ייצור של הדמו תחת `demo-dist/` |
| `npm run check` | type-check, tests ושני ה־builds |
| `npm run package` | ZIP להתקנה ידנית תחת `artifacts/` |

הקוד בפרויקט זה נכתב באופן עצמאי. לא הועתק קוד מהפרויקטים שנבדקו במחקר.
