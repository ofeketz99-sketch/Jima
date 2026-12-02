# מגבלות ידועות של MVP

המגבלות הבאות מוצגות במפורש כדי שלא לטעון לדיוק שאינו קיים:

- שחזור בלחיצה אחת עדיין אינו ממומש. ה־popup שומר קישורים ל־commit/PR; שחזור נעשה כרגע דרך פעולות revert הבטוחות של GitHub.
- סטטוס deployment אינו נאסף באופן אחיד. לאחר PR מוצג הקישור; פריסה נשארת באחריות Netlify/Vercel/GitHub Pages או ספק אחר.
- GitHub OAuth App דורש Client ID של המתקין או של מפיץ התוסף. אין backend מרכזי או client secret בחבילה.
- GitHub Code Search עשוי לא לכלול מיד ענף חדש; fallback סורק עד 300 קובצי מקור ועד 512KB לקובץ. מאגרים גדולים זקוקים למיפוי build.
- Next.js נתמך ברמת קוד React/TSX ומיפוי build כאשר המאפיינים נשמרים ב־DOM. Server Components, מיניפיקציה והסרת attributes עשויים להגביל את הרמז.
- טקסט שמורכב ממספר child elements אינו נערך אוטומטית ב־V1. החלפת `textContent` הייתה מוחקת markup, ולכן SourceLens עוצר בהתאם לעקרון “לא לנחש”.
- Template literals עם expressions אינם ניתנים לעריכה כמחרוזת תצוגה אחת.
- תוכן ממסד נתונים, CMS, API, feature flag או runtime state אינו משתנה; מתקבלת הודעת “לא נמצא מקור מהימן”.
- היסטוריית SourceLens היא מטא־דאטה מקומית בלבד; GitHub נשאר מקור האמת.
- אין עדיין package מפורסם ל־npm או Chrome Web Store; ההתקנה היא unpacked/ZIP.
- Vivaldi תומך בתוספי Chromium MV3, אך וריאציות גרסה עשויות להשפיע על popup ו־`storage.session`; היעד המוצהר הוא Vivaldi עדכני המבוסס Chromium 120 ומעלה.
