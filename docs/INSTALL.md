# התקנה ב־Chrome, Edge ו־Vivaldi

## בניית התוסף

1. התקינו Node.js 20 ומעלה.
2. מתיקיית הפרויקט הריצו `npm install` ואז `npm run build`.
3. תיקיית ההתקנה היא `dist/`. לחלופין הריצו `npm run package` כדי לקבל ZIP, חלצו אותו לפני הטעינה.

## Chrome

1. פתחו `chrome://extensions`.
2. הפעילו **Developer mode**.
3. לחצו **Load unpacked**.
4. בחרו את התיקייה `dist/`.
5. הצמידו את JimaViewer לסרגל הדפדפן.

## Vivaldi

1. פתחו `vivaldi://extensions`.
2. הפעילו **Developer mode**.
3. לחצו **Load unpacked** ובחרו את `dist/`.
4. ודאו שהרחבות מוצגות בסרגל, או פתחו אותן מתפריט ההרחבות.

## Edge

פתחו `edge://extensions`, הפעילו **Developer mode**, לחצו **Load unpacked** ובחרו את `dist/`.

## שימוש ראשון

1. פתחו את popup התוסף וחברו GitHub לפי `GITHUB_SETUP.md`.
2. באתר שברצונכם לערוך, בחרו מאגר וענף ולחצו **Save project**.
3. לחצו **Edit this page**. ההרשאה לאתר ניתנת רק בעקבות פעולה זו באמצעות `activeTab`.
4. עברו מעל אלמנט נתמך ולחצו עליו.
5. בחרו התאמה בקוד, ערכו וצרפו לשינויים.
6. בדקו את ה־diff ובחרו Pull Request (ברירת המחדל) או שמירה ישירה.

דפי מערכת כגון `chrome://` אינם ניתנים לעריכה על ידי תוספים.
