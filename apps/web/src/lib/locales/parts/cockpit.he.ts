// תרגום עברי: תא טייס ציות ורזרבת מס (/home), פרו־פורמה ו־ROI (/reports/proforma),
// גשר הצהרת הון טופס 1219 (/reports/nw1219), חיבורי Stripe ו־Polar, הגנות חוקיות מול רשות המסים,
// מעקב שרשרת תקבולים (/provenance), סימולטור Money Sauce (/taxximizer ו־/home), והגשה עצמית ללא רו״ח (/filings).
export default {
  // ---- /home תא טייס ציות ומזומן פנוי לאחר מס ----
  "cockpit.title": "מזומן פנוי לאחר מס ומכ״ם ציות",
  "cockpit.totalCash": "סה״כ מזומן בבנק",
  "cockpit.taxReserve": "רזרבת מס וחובות חוקיים",
  "cockpit.spendableCash": "מזומן פנוי באמת (אחרי מס)",
  "cockpit.runway": "אופק נזילות נקי",
  "cockpit.runwayGross": "אופק ברוטו: {m} חוד׳",
  "cockpit.runwayMonths": "{m} חוד׳",
  "cockpit.runwayInfinite": "תזרים חיובי",
  "cockpit.runwayDeficit": "גירעון ברזרבת מס",
  "cockpit.burnHint": "הוצאה ממוצעת {burn}/חודש",
  "cockpit.reservePct": "{pct}% מהמזומן משוריין למס",
  "cockpit.res.incomeTax": "מס הכנסה",
  "cockpit.res.btl": "ביטוח לאומי",
  "cockpit.res.pension": "פנסיה חובה",
  "cockpit.res.vat": "מע״מ נטו",
  "cockpit.res.state": "אגרות מדינה",
  "cockpit.res.none": "כל רזרבות המס השוטפות מכוסות",

  "cockpit.radar.title": "מכ״ם ציות ודיווחים",
  "cockpit.status.all": "הכול",
  "cockpit.status.blocked": "חסום",
  "cockpit.status.must_do": "לביצוע",

  // מד תקרת עוסק פטור ₪122,833
  "cockpit.patur.breachTitle": "חריגה מתקרת עוסק פטור ({pct}%)",
  "cockpit.patur.breachDetail": "המחזור (₪{turnover}) חצה את תקרת ₪{ceiling} (כולל ייצוא במע״מ 0%). יש להירשם כעוסק מורשה מיידית.",
  "cockpit.patur.critTitle": "התקרבות קריטית לתקרת עוסק פטור ({pct}%)",
  "cockpit.patur.critDetail": "נותרו ₪{left} בלבד עד תקרת ₪{ceiling} (כולל עסקאות ייצוא 0%). היערכו למעבר לעוסק מורשה.",
  "cockpit.patur.warnTitle": "התקרבות לתקרת עוסק פטור ({pct}%)",
  "cockpit.patur.warnDetail": "נותר מרווח של ₪{left} מתחת לתקרת ₪{ceiling} (כולל מכירות ייצוא במע״מ 0%).",
  "cockpit.patur.okTitle": "מחזור עוסק פטור בתוך התקרה ({pct}%)",
  "cockpit.patur.okDetail": "נותרו ₪{left} מתחת לתקרה השנתית של ₪{ceiling}.",

  // התנגשות LLC זר + עוסק זעיר
  "cockpit.cb.zairConflictTitle": "החזקת LLC זר שוללת מסלול עוסק זעיר (30%)",
  "cockpit.cb.zairConflictDetail": "החזקה ב־LLC זר חוסמת ניכוי 30% של עוסק זעיר (סעיף 87ד). הגדירו סיווג לפי חוזר 5/2004 וצרפו טופס 150.",
  "cockpit.cb.unresolvedTitle": "נדרשת הכרעת חוזר 5/2004 ({n} ישויות זרות)",
  "cockpit.cb.unresolvedDetail": "בחרו בין ייחוס שקוף (זיכוי מס זר סעיף 204) לבין חברה זרה אטומה וצרפו טופס 150.",
  "cockpit.cb.form150Title": "צירוף טופס 150 להחזקה ב־LLC זר ({y})",
  "cockpit.cb.form150Detail": "חובת הצהרה שנתית על החזקה בחבר בני אדם תושב חוץ יחד עם דוח 1301.",

  // סטייה של 15% במקדמות ביטוח לאומי + ספירה לאחור ל־31.12 לפנסיה וקרן השתלמות
  "cockpit.btl.offTitle": "מקדמות ביטוח לאומי כבויות",
  "cockpit.btl.offDetail": "הפעילו מקדמות חודשיות כדי ליהנות מניכוי 52% (סעיף 47א) כבר בשנת המס השוטפת.",
  "cockpit.btl.underTitle": "סטייה במקדמות ביטוח לאומי (+{pct}% מעל המוצהר)",
  "cockpit.btl.underDetail": "רווח בפועל ~₪{actual}/חודש לעומת ₪{declared}/חודש מוצהר. עדכנו מקדמות לפני 31.12 למניעת הפרשים ולקיבוע ניכוי 52%.",
  "cockpit.btl.overTitle": "מקדמות ביטוח לאומי גבוהות מהרווח בפועל (−{pct}%)",
  "cockpit.btl.overDetail": "רווח בפועל ~₪{actual}/חודש לעומת ₪{declared}/חודש מוצהר. ניתן להקטין מקדמות לשחרור תזרים.",
  "cockpit.btl.okTitle": "מקדמות ביטוח לאומי מכוילות",
  "cockpit.btl.okDetail": "בטווח של עד 15% מההכנסה המוצהרת (₪{declared}/חודש).",

  "cockpit.pension.dueTitle": "הפקדת פנסיה חובה עד 31.12 (נותרו {days} ימים)",
  "cockpit.pension.dueDetail": "חסרים ₪{pension} להשלמת פנסיה חובה לעצמאי (ועוד ₪{kh} תקרת קרן השתלמות מוכרת).",

  // טופס 5472 אמריקאי + דוח שנתי ויומינג
  "cockpit.us5472.doneTitle": "טופס 5472 ו־1120 פרו־פורמה הוגשו ({y})",
  "cockpit.us5472.doneDetail": "אישור משלוח פקס ל־IRS ({fax}) מתועד.",
  "cockpit.us5472.blockedTitle": "טופס 5472 חסום בגלל {n} שדות חסרים ({y})",
  "cockpit.us5472.blockedDetail": "קנס אוטומטי של $25,000 (IRC §6038A). השלימו EIN, FTIN וחלק VII לפני 15 באפריל ({due}) · פקס {fax}.",
  "cockpit.us5472.readyTitle": "שליחת טופס 5472 + 1120 פרו־פורמה לשנת {y}",
  "cockpit.us5472.readyDetail": "מועד אחרון {due} (קנס $25,000 לפי IRC §6038A). שלחו בפקס ל־IRS במספר {fax} ושמרו אישור שידור.",

  "cockpit.wy.missingDateTitle": "הגדרת תאריך התאגדות ל־LLC בוויומינג",
  "cockpit.wy.missingDateDetail": "הדוח השנתי (${fee} מינימום) חל ב־1 בחודש השנה להתאגדות החברה.",
  "cockpit.wy.overdueTitle": "איחור בדוח שנתי בוויומינג ({due})",
  "cockpit.wy.dueTitle": "דוח שנתי בוויומינג לתשלום עד {due}",
  "cockpit.wy.dueDetail": "אגרת רישיון מינימלית בסך ${fee} ב־1 לחודש יום השנה להתאגדות ({due}) באתר wyobiz.wyo.gov.",

  "cockpit.de.dueTitle": "מס LLC שנתי בדלאוור לתשלום עד {due}",
  "cockpit.de.detail": "אגרה קבועה בסך ${fee} לתשלום עד {due}.",
  "cockpit.state.missingTitle": "הגדרת מדינת התאגדות בארה״ב",
  "cockpit.state.missingDetail": "נדרש לחישוב מועדי הדוח השנתי בוויומינג או דלאוור.",

  // היגיינת ספרים וקבלות
  "cockpit.hygiene.unreviewedTitle": "{n} תנועות ממתינות לסיווג",
  "cockpit.hygiene.unreviewedDetail": "סווגו לחשבונות בספר הראשי כדי שדוח רווח והפסד ורזרבת המס יהיו מדויקים.",
  "cockpit.hygiene.transfersTitle": "{n} העברות בין־ישויות לא מקושרות",
  "cockpit.hygiene.transfersDetail": "אשרו העברות בין ה־LLC לחשבון האישי כדי למנוע ניפוח הכנסה חייבת.",
  "cockpit.hygiene.receiptsTitle": "{n} תנועות עסקיות ללא אסמכתא/קבלה",
  "cockpit.hygiene.receiptsDetail": "צרפו חשבוניות ספק או הנפיקו קבלה למוכנות מלאה לביקורת.",

  // ---- /reports: פרו־פורמה ו־ROI + גשר הצהרת הון טופס 1219 ----
  "reports.tab.proforma": "פרו־פורמה ו־ROI",
  "reports.tab.nw1219": "שווי נקי ו־1219",

  "pf.title": "תחזית פרו־פורמה ל־12 חודשים ואופק מזומנים",
  "pf.sub": "סימולציית צמיחה חודשית, נטישה, עמלות סליקה, הוצאות קבועות, שער דולר/שקל ורזרבת מס על בסיס נתוני הספרים.",
  "pf.preset.base": "תרחיש בסיס",
  "pf.preset.bull": "תרחיש אופטימי",
  "pf.preset.bear": "תרחיש שמרני",
  "pf.resetBooks": "איפוס מנתוני הספרים",
  "pf.exportCsv": "ייצוא פרו־פורמה CSV",

  "pf.driver.startingCash": "מזומן פתיחה",
  "pf.driver.baseRev": "הכנסה בחודש 1",
  "pf.driver.growth": "צמיחה חודשית (%)",
  "pf.driver.churn": "נטישה חודשית (%)",
  "pf.driver.fee": "עמלות סליקה / עלות מכר (%)",
  "pf.driver.opex": "הוצאות קבועות לחודש",
  "pf.driver.fx": "שער דולר / שקל",
  "pf.driver.tax": "רזרבת מס אפקטיבית (%)",

  "pf.kpi.rev12": "הכנסה חזויה (12 חוד׳)",
  "pf.kpi.arr12": "קצב ARR בחודש 12",
  "pf.kpi.net12": "רווח נקי אחרי מס (12 חוד׳)",
  "pf.kpi.endCash": "מזומן פנוי בסוף חודש 12",
  "pf.kpi.zeroWarn": "המזומן מתאפס בחודש {m}",
  "pf.kpi.solvent": "נזילות חיובית לאורך כל 12 החודשים",

  "pf.chart.title": "הכנסות חזויות, סך עלויות ומזומן פנוי מצטבר",
  "pf.chart.rev": "הכנסות",
  "pf.chart.out": "עלות מכר + תפעול + מס",
  "pf.chart.cash": "מזומן פנוי",

  "pf.col.month": "חודש",
  "pf.col.rev": "הכנסות",
  "pf.col.cogs": "עמלות / עלות מכר",
  "pf.col.gross": "רווח גולמי",
  "pf.col.opex": "הוצאות קבועות",
  "pf.col.ebitda": "רווח תפעולי",
  "pf.col.tax": "רזרבת מס",
  "pf.col.net": "נטו אחרי מס",
  "pf.col.spendable": "מזומן פנוי",
  "pf.col.fxEq": "שווה־ערך ({cur})",

  "pf.ue.title": "כלכלת יחידה ותשואה על ההון (Unit Economics & ROI)",
  "pf.ue.sub": "חישוב LTV, החזר CAC, נקודת איזון, ROI, ROIC, ערך נוכחי נקי (NPV) ו־IRR שנתי מהיסוד.",
  "pf.ue.in.arpu": "הכנסה ממוצעת ללקוח / רישיון (ARPU)",
  "pf.ue.in.varCost": "עלות משתנה נוספת (%)",
  "pf.ue.in.cac": "עלות רכישת לקוח (CAC)",
  "pf.ue.in.cap": "הון מושקע",
  "pf.ue.in.disc": "שיעור היוון שנתי (%)",

  "pf.ue.mrrArr": "MRR / ARR",
  "pf.ue.margins": "מרווח גולמי / מרווח תרומה",
  "pf.ue.breakEven": "מחזור חודשי לנקודת איזון",
  "pf.ue.breakEvenSub": "{n} לקוחות במחיר ARPU נוכחי",
  "pf.ue.ltv": "ערך חיי לקוח (LTV)",
  "pf.ue.ltvCac": "יחס LTV : CAC",
  "pf.ue.payback": "החזר CAC",
  "pf.ue.paybackMo": "{m} חודשים",
  "pf.ue.roi": "תשואת מזומן (ROI ל־12 חוד׳)",
  "pf.ue.roic": "תשואה שנתית על ההון (ROIC)",
  "pf.ue.npv": "ערך נוכחי נקי (NPV)",
  "pf.ue.irr": "שיעור תשואה פנימי שנתי (IRR)",
  "pf.ue.na": "לא ישים",

  // גשר הצהרת הון (טופס 1219)
  "nw1219.title": "גשר התאמת הצהרת הון (טופס 1219)",
  "nw1219.sub": "מתאים בין הון הבסיס המוצהר + רווח מצטבר − מסים − הוצאות מחיה לבין השווי הנקי בספרים לאיתור הפרשי הון לפני ביקורת.",
  "nw1219.save": "שמירת נתוני בסיס",
  "nw1219.saved": "נתוני בסיס להצהרת הון 1219 נשמרו",
  "nw1219.f.date": "תאריך הצהרת הון קודמת / בסיס",
  "nw1219.f.baseNw": "הון נקי מוצהר בתאריך הבסיס (₪, בעלות)",
  "nw1219.f.living": "אומדן הוצאות מחיה פרטיות (₪ לחודש)",
  "nw1219.f.livingHint": "משיכות פרטיות שזוהו בספרים בתקופה: {v}",
  "nw1219.f.taxOver": "דריסת מסים וביטוח לאומי ששולמו (₪, רשות)",
  "nw1219.f.taxOverHint": "מחושב אוטומטית מהספרים: {v}",
  "nw1219.f.exempt": "תקבולים פטורים / מתנות / הלוואות נוספות (₪)",
  "nw1219.f.exemptHint": "מענקי מילואים ותקבולים פטורים בספרים: {v}",
  "nw1219.f.unrealized": "התאמת רווחי שוק/שער לא ממומשים (₪)",
  "nw1219.f.unrealizedHint": "בהצהרת הון (טופס 1219) ניירות ערך ונכסים מוצהרים לפי בסיס עלות מקורי ולא שווי שוק.",

  "nw1219.status.reconciled": "מאוזן — גידול ההון תואם את מקורות ההכנסה המדווחים",
  "nw1219.status.reconciledSub": "הפער בטווח הסבירות ({pct}% על פני {m} חודשים). שמרו אסמכתאות לתקבולים פטורים והעברות מחו״ל.",
  "nw1219.status.unexplained_gain": "התראת ביקורת — הפרש הון חיובי בלתי מוסבר",
  "nw1219.status.unexplained_gainSub": "ההון הרשום (בבסיס עלות) גבוה מההון הצפוי ב־{diff}. בדקו מתנות, מענקי מילואים, יתרות פתיחה או רווחי שער/שוק לא ממומשים.",
  "nw1219.status.unexplained_deficit": "הפרש שלילי — ההון הרשום נמוך מההון הצפוי",
  "nw1219.status.unexplained_deficitSub": "ההון הרשום נמוך ב־{diff} מהצפוי, ומשקף הוצאות מחיה פרטיות גבוהות מהאומדן.",

  "nw1219.step.baseline": "1. הון נקי מוצהר בטופס 1219 ({date})",
  "nw1219.step.profit": "2. + רווח עסקי מצטבר לפני מס (ישראל + LLC)",
  "nw1219.step.exempt": "3. + תקבולים פטורים ממס, מענקים ומתנות",
  "nw1219.step.taxes": "4. − מס הכנסה וביטוח לאומי ששולמו",
  "nw1219.step.living": "5. − הוצאות מחיה פרטיות ({m} חוד׳ × {monthly})",
  "nw1219.step.expected": "הון נקי צפוי להצהרת הון כיום",
  "nw1219.step.recorded": "שווי נקי רשום כיום (אישי + LLC + נכסים)",
  "nw1219.step.costAdj": "− עליית ערך ושע״ח לא ממומשת (התאמה לבסיס עלות)",
  "nw1219.step.variance": "הפרש הון בלתי מוסבר",

  "nw1219.accounts.title": "הרכב השווי הנקי הרשום (מתורגם ל־₪)",
  "nw1219.accounts.empty": "חברו חשבונות בנק או הוסיפו נכסים אישיים כדי להציג יתרות חיות.",
  "nw1219.kind.il_bank": "בנק בישראל",
  "nw1219.kind.us_llc": "LLC ארה״ב",
  "nw1219.kind.personal_asset": "נכס אישי",
  "nw1219.kind.liability": "התחייבות",

  // ---- חיבורי Stripe ו־Polar (/connections) ----
  "connect.g.pay": "סליקה ופלטפורמות תשלומים (MoR)",
  "connect.p.stripe": "Stripe",
  "connect.p.polar": "Polar",
  "connect.f.stripeKey": "מפתח API מוגבל (rk_live_…)",
  "connect.f.polarToken": "טוקן גישה לארגון (polar_oat_…)",
  "connections.what.stripe": "תנועות יתרה (Balance Transactions), עסקאות ברוטו, עמלות סליקה של Stripe, המרות מט״ח, הכחשות עסקה והעברות נטו לבנק.",
  "connections.what.polar": "הזמנות תוספים ומוצרים דיגיטליים במודל Merchant of Record, עמלות Polar, טיפול במע״מ/מס מכירות והעברות תשלום.",
  "connections.stripe1": "בלוח הבקרה של Stripe פתחו Developers ← API keys ולחצו Create restricted key (מתחיל ב־rk_live_…).",
  "connections.stripe2": "העניקו הרשאת קריאה בלבד (Read) עבור Balance, Balance transaction sources, Charges, Payouts ו־Disputes (ללא הרשאות כתיבה).",
  "connections.stripe3": "OpenBooks מייבא מכירות ברוטו, מפריד עמלות סליקה לעלות המכר ומתאים העברות בנקאיות ל־Mercury או לחשבון הבנק.",
  "connections.polar1": "ב־Polar פתחו Settings ← Developers ← Organization Access Tokens וצרו טוקן לקריאה בלבד (מתחיל ב־polar_oat_…).",
  "connections.polar2": "סמנו את ההרשאות orders:read, transactions:read ו־payouts:read עבור הארגון שלכם.",
  "connections.polar3": "מסנכרן מכירות תוספים ותוכנה במודל Merchant of Record (ייצוא B2B בשיעור מע״מ 0% מול Polar) ומתאים תקבולים נטו.",

  // ---- הגנות חוקיות: רישום תוכנה ברשות המסים וחשבוניות ישראל ----
  "statutory.banner.title": "הבהרות ציות לחוקי רשות המסים בישראל",
  "statutory.sec36.label": "הוראות ניהול ספרים (סעיף 36):",
  "statutory.sec36.text":
    "תוכנה בפיתוח עצמי המשמשת אך ורק את עסקו היחיד של המפתח פטורה ממרשם בתי התוכנה המסחריים; הפצת תוכנת הנהלת חשבונות או הפקת מסמכים לצדדים שלישיים מחייבת תעודת רישום תוכנה בתוקף מרשות המסים.",
  "statutory.alloc.label": "חשבוניות ישראל (מספר הקצאה):",
  "statutory.alloc.text":
    "החל מ־1 ביוני 2026, כל חשבונית מס לעוסק (B2B) בסכום שמעל ₪5,000 לפני מע״מ חייבת במספר הקצאה בן 9 ספרות משע״מ כתנאי לניכוי מע״מ תשומות בידי הלקוח.",
  "statutory.alloc.drawerWarn": "חשבונית מס מעל ₪5,000 לפני מע״מ (לאחר 01.06.2026): חובה להזין מספר הקצאה בן 9 ספרות משע״מ לפני ההנפקה.",

  // ---- משטח 1: מעקב שרשרת תקבולים ועמלות מט״ח (/provenance) ----






  // ---- משטח 2: סימולטור "Money Sauce" ומהלכים בעלי תשואה גבוהה (/taxximizer ו־/home) ----


  // מחשבון סטודיו ביתי וציוד

  // מגן חייל משוחרר 36 חוד׳ ואופטימיזציית קופות

  // 9 כרטיסי ארביטראז׳ ומענקים









  // ---- משטח 3: אשף הגשה עצמית ללא רו״ח וחבילת ביקורת (/filings) ----
  "zcpa.title": "אשף הגשה עצמית ללא רו״ח וחבילת הגנה לביקורת (Zero-CPA)",
  "zcpa.sub": "ערכי שדות מדויקים לטופס 1301 מקוון, קובץ JSON לטופס 150 (חוזר 04/2026), 4 מועדי טופס 672 בביטוח לאומי וחבילת ZIP בלחיצה אחת.",
  "zcpa.bundleBtn": "הורדת חבילת Zero-CPA (.zip)",
  "zcpa.bundleBusy": "מפיק חבילה…",
  "zcpa.bundleDone": "חבילת הביקורת וההגשה העצמית (ZIP) הורדה בהצלחה",
  "zcpa.tab.1301": "1. שדות טופס 1301 מקוון",
  "zcpa.tab.150": "2. טופס 150 JSON (04/2026)",
  "zcpa.tab.672": "3. ביטוח לאומי 672 ושדה 030",
  "zcpa.tab.bundle": "4. חבילת ביקורת ובנק (6 תיקיות)",

  "zcpa.1301.intro": "העתיקו את הערכים המדויקים ישירות למערכת secapp.taxes.gov.il (דו״ח שנתי מלא ליחיד — הגשה מקוונת מלאה ללא נייר).",
  "zcpa.1301.screen": "מסך {n}",
  "zcpa.1301.copyBox": "העתקת {box}",
  "zcpa.1301.copied": "הועתק {label}: {val}",
  "zcpa.1301.zairConflict": "מנגנון הגנה פעיל: לא ניתן לשלב ניכוי 30% של עוסק זעיר יחד עם ניכוי ביטוח לאומי בשדה 030 — שדה 030 אופס אוטומטית.",
  "zcpa.b1301.track": "מסלול הגשה",
  "zcpa.b1301.trackNote": "בחרו הגשה מקוונת מלאה (ללא נייר) וצרפו קובצי PDF של האישורים השנתיים.",
  "zcpa.b1301.trackZairBlocked": "החזקה ב־LLC זר (סעיף 87ד) חוסמת עוסק זעיר — יש להגיש דוח 1301 מלא לפי הוצאות בפועל.",
  "zcpa.b1301.238": "שדה 238 — מחזור עסקאות מעסק (ללא מע״מ)",
  "zcpa.b1301.238Note": "כולל עסקאות ייצוא במע״מ 0% ומכירות בארץ לפני מע״מ.",
  "zcpa.b1301.150": "שדה 150 — הכנסה חייבת מעסק / משלח יד",
  "zcpa.b1301.150Note": "רווח נקי של העוסק בישראל לאחר ניכוי הוצאות מוכרות ופחת.",
  "zcpa.b1301.290": "שדה 290 / נספח ד׳ (1324) — הכנסה מיוחסת מ־LLC זר",
  "zcpa.b1301.290Note": "ייחוס שקוף לפי חוזר 5/2004 מתורגם לשקלים לפי שער בנק ישראל ביום כל עסקה.",
  "zcpa.b1301.030": "שדה 030 — ניכוי 52% ביטוח לאומי (סעיף 47א)",
  "zcpa.b1301.030Note": "52% מדמי הביטוח הלאומי (ללא מס בריאות) ששולמו בפועל עד 31.12 לפי האישור השנתי מאתר ps.btl.gov.il.",
  "zcpa.b1301.030ZairGuard": "אופס במסלול עוסק זעיר (לא ניתן לכפול עם ניכוי 30% נורמטיבי).",
  "zcpa.b1301.135": "שדה 135 / 268 — הפקדות לפנסיה לעצמאי",
  "zcpa.b1301.135Note": "לפי אישור שנתי למס הכנסה מקרן הפנסיה / קופת הגמל.",
  "zcpa.b1301.136": "שדה 136 — הפקדה לקרן השתלמות לעצמאי",
  "zcpa.b1301.136Note": "סך ההפקדה עד תקרת ₪20,566; הסימולטור מחשב אוטומטית את הניכוי המוכר (4.5% סעיף 17(5א)).",
  "zcpa.b1301.037": "שדה 037 — תרומות למוסדות מוכרים (סעיף 46)",
  "zcpa.b1301.037Note": "זיכוי מס של 35% בגין קבלות סעיף 46 מעל ₪207.",

  "zcpa.150.intro": "חוזר רשות המסים 04/2026 מחייב טעינת קובץ JSON מובנה לטופס 150 (`עדכון סכמה טופס 150.json`) יחד עם טופס 1301 עבור כל החזקה ב־LLC זר.",
  "zcpa.150.downloadJson": "הורדת עדכון סכמה טופס 150.json",
  "zcpa.150.copyJson": "העתקת JSON",
  "zcpa.150.year1Warn": "בדיקת שנת התאגדות ראשונה: חובה לצרף PDF של תעודת ההתאגדות (Articles of Organization) והסכם ההפעלה (Operating Agreement).",
  "zcpa.150.c5Status": "ייחוס שקוף חוזר 5/2004: {status}",
  "zcpa.150.ein": "מספר EIN / מזהה מס זר",
  "zcpa.150.profitIls": "רווח מיוחס בשקלים (₪)",

  "zcpa.672.intro": "ביטוח לאומי מתיר עד 4 תיקוני מקדמות (טופס 672) בשנה (אחד ברבעון, בשינוי הכנסה של ≥10%). תשלום בפועל עד 31.12 מזכה בניכוי 52% בשדה 030.",
  "zcpa.672.slot": "רבעון {q} ({date})",
  "zcpa.672.status.used": "נוצל",
  "zcpa.672.status.open_now": "חלון פתוח ({d} ימים)",
  "zcpa.672.status.upcoming": "עתידי ({d} ימים)",
  "zcpa.672.status.closed": "המועד חלף",
  "zcpa.672.decBadge": "מועד 10.12 לקיבוע שנת המס",
  "zcpa.672.toggleUsed": "סמן כנוצל",
  "zcpa.672.toggleClear": "פתיחה מחדש",
  "zcpa.672.drift": "פער הכנסה חודשית נוכחי: {pct}% ({ok})",
  "zcpa.672.driftOk": "≥10% זכאי לטופס 672",
  "zcpa.672.driftLow": "מתחת לסף 10%",
  "zcpa.672.box030GuideTitle": "מדריך ps.btl.gov.il ← שדה 030 בטופס 1301",
  "zcpa.672.box030Step1": "1. היכנסו לאזור האישי ב־ps.btl.gov.il ← האישורים שלי ← אישור שנתי למס הכנסה.",
  "zcpa.672.box030Step2": "2. העתיקו את סך דמי הביטוח הלאומי ששולמו בפועל בין 1.1 ל־31.12 (ללא דמי ביטוח בריאות).",
  "zcpa.672.box030Step3": "3. הזינו בשדה 030 בטופס 1301 (המערכת מנכה 52% אוטומטית; אומדן ניכוי נוכחי: ₪{est}).",

  "zcpa.bundle.intro": "מרכז בארכיון ZIP דטרמיניסטי אחד את כל תיקי ההגנה מול ה־IRS, רשות המסים בישראל, ציות בנקאי (AML) וחיתום משכנתא.",
  "zcpa.bundle.p1Title": "1. תיק הגנה של 6 תיקיות ל־IRS לפי 26 CFR §1.6038A-3(c)",
  "zcpa.bundle.p1Desc":
    "ספרי רישום מקוריים, רווח והפסד, עסקאות צדדים קשורים לחלק V בטופס 5472, הצלבה לדוח הישראלי, מסמכי התאגדות והסכמים (נדרש כי LLC בבעלות זרה מוחרג מפטורי §1.6038A-1(h)/(i)).",
  "zcpa.bundle.p2Title": "2. קובצי מבנה אחיד OPENFRMT 1.31 + טופס 150 JSON",
  "zcpa.bundle.p2Desc": "קובצי INI.TXT ו־BKMVDATA.TXT בקידוד ISO-8859-8, תמונת שדות 1301 וקובץ עדכון סכמה טופס 150.json.",
  "zcpa.bundle.p3Title": "3. תיק מקור כספים לבנק בישראל (AML) ואישור למשכיר",
  "zcpa.bundle.p3Desc": "תיעוד נתיב הכספים מ־Polar/Stripe/ASCAP ← חשבון Mercury LLC ← המרת Wise/IBKR ← בנק בישראל בצירוף הצהרת חוזר 5/2004.",
  "zcpa.bundle.p4Title": "4. דוח הכנסות ביניים בן עמוד אחד למשכנתא",
  "zcpa.bundle.p4Desc": "סיכום תזרים לפני מס מתחילת השנה, רווחיות תפעולית ורזרבות מס בפורמט מותאם לחיתום משכנתא לעצמאים.",

  // ---- Navigation, Todo & Sleek Disclosure ----
  "todo.more": "עוד {n} פריטים",
  "cockpit.more": "עוד {n} פריטים",

  // ---- /leverage (Perks, Benefits & Opportunities) ----


  // ---- Clean Workspace Tabs (Filings, Tax, Taxximizer, Provenance, You) ----
  "filings.tab.timeline": "מועדי הגשה",
  "filings.tab.guided": "הגשה מונחית",
  "filings.tab.setup": "כלים והגדרות",
  "us5472.tab.file": "1. הכנה והגשה",
  "us5472.tab.entity": "2. חברה ובעלים",
  "us5472.tab.forms": "3. W-8BEN ו־1042-S",
  "usind.tab.summary": "סיכום",
  "usind.tab.lines": "שורות ומקדמות",
  "usind.tab.profile": "פרופיל ורכב",
  "il1301.tools": "מילוי אוטומטי ל־1301",
  "txm.tab.compare": "השוואה וגרף",
  "txm.tab.moves": "מהלכים וחיסכון",
  "txm.tab.rules": "חוקים והנחות",
  "you.cb.rulesToggle": "כללים והערות חישוב",
};
