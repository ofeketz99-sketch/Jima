# מחקר קוד פתוח

הבדיקה בוצעה ב־1 בדצמבר 2026 מול המאגרים המקוריים. המימוש של JimaViewer עצמאי ואינו מעתיק קוד מהם.

## LocatorJS

- מאגר: <https://github.com/infi-pc/locatorjs>
- נבדק commit `52e6739` מ־2026-11-01.
- רישיון: MIT (קובץ `LICENSE` במאגר).
- תובנה שימושית: רמז build מפורש הוא הדרך האמינה ביותר לעבור מאלמנט React בחזרה לקובץ ולשורה.
- אי־התאמה למוצר: הזרימה המרכזית פותחת IDE מקומי; JimaViewer חייב לעבוד ללא checkout או IDE.

## Vibedit

- מאגר: <https://github.com/welingtondesosa/vibedit>
- נבדק commit `d6285aa` מ־2026-04-28.
- רישיון: MIT.
- תובנה שימושית: כתיבה מבוססת AST עדיפה על regex, ובידוד overlay הוא חיוני.
- אי־התאמה למוצר: Vibedit כותב לקבצים באמצעות שרת Node מקומי ו־ts-morph. JimaViewer עובד מול GitHub API ואינו דורש שרת פיתוח מקומי.

## Source Patch

- מאגר: <https://github.com/MrRobz/Source-Patch>
- נבדק commit `42f1db3` מ־2023-01-01.
- נמצא Manifest V3 ותהליך שמטרתו יצירת Pull Request.
- במאגר שנבדק לא נמצא קובץ רישיון. לכן לא נעשה שימוש בקוד, assets או מבנה קבצים שלו.
- התובנה המוצרית בלבד: Pull Request כברירת מחדל מתאים יותר לשכבת עריכה בטוחה משינוי ישיר.

## החלטות

- מיפוי build קטן בדומה לקטגוריית הבעיה של LocatorJS, אך מימוש חדש כתוסף Vite עצמאי.
- AST parsing בדפדפן, ללא שרת המקומי של Vibedit.
- GitHub Device Flow הרשמי ללא secret מוטמע, לפי <https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps>.
- GitHub Git Data API ל־minimal tree update, עם SHA conflict gate לפני כל כתיבה.
