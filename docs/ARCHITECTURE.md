# ארכיטקטורה

## גבולות המערכת

התוסף מורכב משלושה גבולות הרשאה:

1. **Popup/Auth** — חיבור GitHub, מאגרים, ענפים ושיוך origin.
2. **Service worker** — המקום היחיד שמחזיק token ומדבר עם GitHub.
3. **Injected editor** — מקבל את DOM הלא־מהימן, מציג UI מבודד ב־Shadow DOM ושולח snapshot נתונים בלבד.

קוד האתר אינו מופעל על ידי SourceLens, וטקסט מהאתר או מהמאגר לעולם אינו מפורש כהוראה. כל תוכן שמוצג ב־UI עובר escaping.

## מסלול איתור

### מצב משופר

`@sourcelens/vite-plugin` מוסיף רק לאלמנטי DOM native מאפיין:

```html
data-sourcelens="src/Page.tsx:18:4"
```

ה־content script קורא את הרמז, וה־service worker פותח ישירות את הקובץ והענף המשויכים. הרמז משפר דירוג אך אינו עוקף אימות תוכן.

### מצב אוניברסלי

1. נאספים value, סוג מאפיין, tag, id, classes, attributes, DOM path והקשר סמוך.
2. GitHub Code Search משמש אם זמין; אחרת נסרק Git tree מוגבל לקובצי מקור עד 512KB ול־300 קבצים.
3. כל קובץ מפורש ב־Babel parser או JSON parser. HTML נבדק בדפוס שמרני.
4. מוחזרות כל ההתאמות יחד עם הקשר וציון confidence.
5. רק התאמה יחידה או התאמה בעלת confidence גבוה נבחרת מראש. בריבוי עמום נדרשת בחירה מפורשת.

## patch נקודתי

המועמד שומר offsets, SHA ותוכן המקור שנקרא. בשמירה:

1. הקובץ נקרא שוב ונבדק SHA.
2. שינויים לאותו קובץ מוחלים מה־offset הגבוה לנמוך.
3. רק תחום המחרוזת משתנה; אין formatter ואין refactor.
4. JSON/JS/TS/JSX/TSX עוברים parse מחדש.
5. GitHub Git Data API יוצר blobs נקודתיים, tree על בסיס tree קיים ו־commit עם parent מפורש.

## אחסון

- `storage.session`: GitHub token בלבד.
- `storage.local`: viewer ציבורי, bindings, שינויים ממתינים ומטא־דאטה של היסטוריה.
- אין telemetry, analytics או שרת צד שלישי.

## עקרונות כשל בטוח

- מקור דינמי שלא נמצא: הודעה ברורה, ללא ניחוש.
- טקסט מורכב המכיל child elements: לא מוצע כטקסט לעריכה, כדי לא למחוק markup.
- רמז build מיושן: fallback לחיפוש אוניברסלי.
- SHA שונה או תחביר לא תקין: עצירה לפני עדכון ref.
- קובץ בינארי/גדול/לא נגיש: דילוג, לא ניסיון שינוי.
