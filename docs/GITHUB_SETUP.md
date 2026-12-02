# הגדרת GitHub

## הדרך הפשוטה (ברירת המחדל)

בחלון של JimaViewer לוחצים **התחברות ל־GitHub**. דף החיבור פותח את
`https://github.com/settings/tokens/new?scopes=repo&description=JimaViewer`,
שבו השם וההרשאה (`repo`) כבר ממולאים. לוחצים **Generate token**, מעתיקים ומדביקים.

- "לזכור במחשב הזה" (מסומן כברירת מחדל) שומר את המפתח ב־`chrome.storage.local` של התוסף, כך שסגירת הדפדפן לא מנתקת. בלי הסימון המפתח נשמר רק ב־`storage.session` ונמחק בסגירת הדפדפן.
- המפתח נקרא רק על ידי ה־service worker ונשלח רק ל־`api.github.com`. שום קוד שרץ בדפי אתרים לא קורא אותו.
- **התנתקות** מוחקת אותו משני המקומות. אפשר גם לבטל אותו בכל רגע ב־GitHub (Settings → Developer settings → Tokens).
- מי שמעדיף הרשאה מצומצמת יכול ליצור במקומו fine-grained token (ראו למטה) ולהדביק אותו באותו שדה.

## אפשרות להפצה: OAuth Device Flow (תחת "אפשרויות מתקדמות")

ל־MVP אין backend מרכזי ואין client secret מוטמע. כל מתקין יכול ליצור OAuth App משלו:

1. ב־GitHub פתחו **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. הגדירו שם ו־Homepage URL. Callback URL אינו משמש ב־Device Flow ויכול להיות כתובת האתר שלכם.
3. לאחר היצירה הפעילו **Enable Device Flow** בהגדרות האפליקציה.
4. העתיקו את **Client ID** בלבד. אין להזין או לארוז client secret.
5. בדף החיבור פתחו **אפשרויות מתקדמות**, הזינו את ה־Client ID ולחצו **התחברות עם קוד חד־פעמי**.
6. הקלידו את הקוד החד־פעמי בדף GitHub שנפתח.

התוסף מבקש `repo read:user`, הדרוש לקריאת מאגר פרטי וליצירת branch/commit/PR. הטוקן נשמר ב־`chrome.storage.session`, מוגבל ל־trusted extension contexts ונמחק עם סיום session או Log out.

## אפשרות פיתוח: Fine-grained token

צרו Fine-grained Personal Access Token רק עבור מאגרי הבדיקה, עם:

- Metadata: Read
- Contents: Read and write
- Pull requests: Read and write

הדביקו אותו בצעד 2 של דף החיבור. אין לשמור אותו בקוד, בקובץ `.env`, ב־Git או בצילום מסך.

## הרשאות מאגר והתנגשויות

- הכפתור הראשי הוא **שמירה באתר** (commit ישיר לענף המחובר). Pull Request זמין כאפשרות משנית, ואז האתר משתנה רק אחרי merge.
- שמירה ישירה מותרת רק אם GitHub מאשר כתיבה לענף.
- לפני כל כתיבה JimaViewer קורא שוב כל קובץ ומשווה SHA ל־SHA שנקרא בזמן האיתור.
- במקרה של שינוי מקביל, הפעולה נעצרת לפני יצירת blob או commit.
- לא נעשה force push.
