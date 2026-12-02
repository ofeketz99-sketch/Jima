# הגדרת GitHub

## אפשרות מומלצת להפצה: OAuth Device Flow

ל־MVP אין backend מרכזי ואין client secret מוטמע. כל מתקין יכול ליצור OAuth App משלו:

1. ב־GitHub פתחו **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. הגדירו שם ו־Homepage URL. Callback URL אינו משמש ב־Device Flow ויכול להיות כתובת האתר שלכם.
3. לאחר היצירה הפעילו **Enable Device Flow** בהגדרות האפליקציה.
4. העתיקו את **Client ID** בלבד. אין להזין או לארוז client secret.
5. ב־SourceLens הזינו Client ID ולחצו **Connect with device flow**.
6. הקלידו את הקוד החד־פעמי בדף GitHub שנפתח.

התוסף מבקש `repo read:user`, הדרוש לקריאת מאגר פרטי וליצירת branch/commit/PR. הטוקן נשמר ב־`chrome.storage.session`, מוגבל ל־trusted extension contexts ונמחק עם סיום session או Log out.

## אפשרות פיתוח: Fine-grained token

צרו Fine-grained Personal Access Token רק עבור מאגרי הבדיקה, עם:

- Metadata: Read
- Contents: Read and write
- Pull requests: Read and write

הדביקו אותו בשדה החלופי. גם כאן הטוקן נשמר רק ב־session. אין לשמור אותו בקוד, בקובץ `.env`, ב־Git או בצילום מסך.

## הרשאות מאגר והתנגשויות

- Pull Request הוא מצב ברירת המחדל.
- שמירה ישירה מותרת רק אם GitHub מאשר כתיבה לענף.
- לפני כל כתיבה SourceLens קורא שוב כל קובץ ומשווה SHA ל־SHA שנקרא בזמן האיתור.
- במקרה של שינוי מקביל, הפעולה נעצרת לפני יצירת blob או commit.
- לא נעשה force push.
