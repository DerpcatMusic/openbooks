// ספרים שאי אפשר לשנות בשקט: ביטול מסמכים שהופקו, מקור והעתק בהדפסה, תצוגת ההיסטוריה (יומן השינויים) והודעות תאריך הסגירה.
export default {
  "invoices.kind.credit": "מסמך ביטול",
  "invoices.doc.credit": "מסמך ביטול",
  "invoices.short.credit": "ביטול",
  "invoices.status.cancelled": "מבוטל",
  "invoices.status.credit": "מסמך ביטול",
  "integrity.lockedHint": "אי אפשר לשנות או למחוק מסמך שהופק. כדי לבטל אותו, מפיקים מסמך ביטול.",
  "integrity.cancel": "ביטול המסמך",
  "integrity.cancelAsk": "להפיק מסמך ביטול ל{doc} {number}? יינתן לו מספר משלו, המסמך המקורי יישאר בספרים ויסומן כמבוטל, ואי אפשר לחזור מזה.",
  "integrity.cancelIssue": "הפקת מסמך ביטול",
  "integrity.cancelDone": "{doc} {number} בוטל במסמך ביטול {credit}",
  "integrity.cancelledBy": "בוטל במסמך ביטול {number}",
  "integrity.cancels": "מבטל את {doc} {ref}",
  "integrity.printOriginal": "הדפסת מקור",
  "integrity.printCopy": "הדפסת העתק",
  "integrity.printHint": "ההדפסה הראשונה היא המקור; כל הדפסה אחריה מסומנת „העתק נאמן למקור”.",
  "integrity.printedN": { one: "הודפס פעם אחת", other: "הודפס {n} פעמים" },
  "integrity.closedImport":
    "הייבוא האחרון מהבנק ניסה לשנות את התקופה הסגורה (עד {date}): {added} שורות חדשות, {removed} שהוסרו ו-{changed} ששונו לא נכנסו. הספרים הסגורים נשארו כפי שהיו.",
  "integrity.brokenSplits": {
    one: "פיצול של תנועה אחת כבר לא מסתכם לסכום שלה (ייבוא חוזר שינה אותו), ולכן היא מוצגת לא מפוצלת. פתחו אותה כדי לתקן את הפיצול.",
    other: "הפיצולים של {n} תנועות כבר לא מסתכמים לסכומים שלהן (ייבוא חוזר שינה אותם), ולכן הן מוצגות לא מפוצלות. פתחו אותן כדי לתקן את הפיצולים.",
  },
};
