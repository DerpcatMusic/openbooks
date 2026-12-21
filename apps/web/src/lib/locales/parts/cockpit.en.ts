// Compliance Cockpit (/home), Rolling Pro-Formas & Unit Economics (/reports/proforma),
// Form 1219 Capital Declaration Bridge (/reports/nw1219), Stripe/Polar connectors, ITA Statutory Safeguards,
// Cross-Rail Payout Provenance (/provenance), Money Sauce (/taxximizer & /home), and Zero-CPA Self-Filing (/filings).
export default {
  // ---- /home Active Compliance Cockpit & Spendable Cash Ring-Fence ----
  "cockpit.title": "Spendable cash & compliance radar",
  "cockpit.totalCash": "Total cash",
  "cockpit.taxReserve": "Tax & statutory reserve",
  "cockpit.spendableCash": "Spendable after-tax cash",
  "cockpit.runway": "Unencumbered runway",
  "cockpit.runwayGross": "Gross cash runway: {m} mo",
  "cockpit.runwayMonths": "{m} mo",
  "cockpit.runwayInfinite": "Cash-flow positive",
  "cockpit.runwayDeficit": "Reserve deficit",
  "cockpit.burnHint": "Avg outflow {burn}/mo",
  "cockpit.reservePct": "{pct}% of cash ring-fenced",
  "cockpit.res.incomeTax": "Income tax",
  "cockpit.res.btl": "Bituach Leumi",
  "cockpit.res.pension": "Mandatory pension",
  "cockpit.res.vat": "Net VAT",
  "cockpit.res.state": "State fees",
  "cockpit.res.none": "All tracked tax reserves settled",

  "cockpit.radar.title": "Compliance radar",
  "cockpit.status.all": "All",
  "cockpit.status.blocked": "Blocked",
  "cockpit.status.must_do": "Must do",

  // Osek Patur ₪122,833 gauge
  "cockpit.patur.breachTitle": "Osek Patur ceiling breached ({pct}%)",
  "cockpit.patur.breachDetail": "Turnover ₪{turnover} exceeds ₪{ceiling} (incl. 0% exports). Register as Osek Murshe immediately.",
  "cockpit.patur.critTitle": "Osek Patur ceiling critical ({pct}%)",
  "cockpit.patur.critDetail": "Only ₪{left} left below ₪{ceiling} (0% exports count toward ceiling). Prepare Osek Murshe transition.",
  "cockpit.patur.warnTitle": "Approaching Osek Patur ceiling ({pct}%)",
  "cockpit.patur.warnDetail": "₪{left} headroom left below ₪{ceiling} (incl. 0%-VAT export sales).",
  "cockpit.patur.okTitle": "Osek Patur turnover within ceiling ({pct}%)",
  "cockpit.patur.okDetail": "₪{left} remaining below the ₪{ceiling} annual threshold.",

  // Foreign LLC + Osek Zair conflict
  "cockpit.cb.zairConflictTitle": "Foreign LLC disqualifies Osek Zair 30% deduction",
  "cockpit.cb.zairConflictDetail": "Owning a foreign LLC closes Osek Zair (§87ד). Resolve Circular 5/2004 look-through + file Form 150.",
  "cockpit.cb.unresolvedTitle": "Resolve Circular 5/2004 position ({n} foreign LLC)",
  "cockpit.cb.unresolvedDetail": "Choose transparent look-through (§204 FTC) vs opaque company treatment and attach Form 150.",
  "cockpit.cb.form150Title": "Attach Form 150 for {y} foreign LLC holding",
  "cockpit.cb.form150Detail": "Mandatory annual declaration of foreign entity holdings alongside Form 1301.",

  // Bituach Leumi 15% drift & Dec 31 Pension/KH
  "cockpit.btl.offTitle": "Bituach Leumi advances turned off",
  "cockpit.btl.offDetail": "Enable monthly advances so 52% (§47A) is deductible inside the tax year.",
  "cockpit.btl.underTitle": "Bituach Leumi advance drift (+{pct}% above declared)",
  "cockpit.btl.underDetail":
    "Actual profit ~₪{actual}/mo vs ₪{declared}/mo declared. Raise advances before Dec 31 to avoid arrears & capture 52% §47A deduction.",
  "cockpit.btl.overTitle": "Bituach Leumi advances exceed actual profit (−{pct}%)",
  "cockpit.btl.overDetail": "Actual profit ~₪{actual}/mo vs ₪{declared}/mo declared. Adjust advances to free monthly cash.",
  "cockpit.btl.okTitle": "Bituach Leumi advances aligned",
  "cockpit.btl.okDetail": "Within 15% of declared ₪{declared}/mo basis.",

  "cockpit.pension.dueTitle": "Dec 31 mandatory pension deposit ({days}d left)",
  "cockpit.pension.dueDetail": "₪{pension} mandatory pension still unfunded (plus ₪{kh} Keren Hishtalmut tax-shelter room).",

  // US Form 5472 + Pro-Forma 1120 & State standing
  "cockpit.us5472.doneTitle": "Form 5472 + Pro-Forma 1120 filed ({y})",
  "cockpit.us5472.doneDetail": "IRS fax {fax} confirmation recorded.",
  "cockpit.us5472.blockedTitle": "Form 5472 blocked on {n} missing fields ({y})",
  "cockpit.us5472.blockedDetail": "$25,000 strict-liability penalty (IRC §6038A). Complete EIN, FTIN & Part VII before Apr 15 ({due}) · fax {fax}.",
  "cockpit.us5472.readyTitle": "Fax Form 5472 + Pro-Forma 1120 for {y}",
  "cockpit.us5472.readyDetail": "Due {due} ($25,000 penalty under IRC §6038A). Fax packet to IRS Ogden at {fax} and keep confirmation.",

  "cockpit.wy.missingDateTitle": "Set Wyoming LLC formation date",
  "cockpit.wy.missingDateDetail": "Annual report (${fee} min) is due the 1st day of the formation anniversary month.",
  "cockpit.wy.overdueTitle": "Wyoming Annual Report past due ({due})",
  "cockpit.wy.dueTitle": "Wyoming Annual Report due {due}",
  "cockpit.wy.dueDetail": "${fee} minimum license fee due on the 1st day of formation anniversary month ({due}) at wyobiz.wyo.gov.",

  "cockpit.de.dueTitle": "Delaware LLC Annual Tax due {due}",
  "cockpit.de.detail": "${fee} flat annual tax due {due}.",
  "cockpit.state.missingTitle": "Set US state of formation",
  "cockpit.state.missingDetail": "Required to track Wyoming / Delaware annual report deadlines.",

  // Bookkeeping hygiene
  "cockpit.hygiene.unreviewedTitle": "{n} uncategorized transactions",
  "cockpit.hygiene.unreviewedDetail": "Assign ledger accounts so P&L and tax reserves stay exact.",
  "cockpit.hygiene.transfersTitle": "{n} unlinked cross-entity transfers",
  "cockpit.hygiene.transfersDetail": "Confirm LLC ↔ personal transfers so internal moves never inflate income.",
  "cockpit.hygiene.receiptsTitle": "{n} business items missing receipts/docs",
  "cockpit.hygiene.receiptsDetail": "Attach vendor invoices or issue receipts for audit readiness.",

  // ---- /reports: Pro-Forma & ROI + Form 1219 Net-Worth Bridge ----
  "reports.tab.proforma": "Pro-Forma & ROI",
  "reports.tab.nw1219": "Net Worth & 1219",

  "pf.title": "12-Month Rolling Pro-Forma & Cash Runway",
  "pf.sub": "Stress-test monthly growth, churn, processor fees, fixed OpEx, FX, and tax reserves from live books.",
  "pf.preset.base": "Base",
  "pf.preset.bull": "Bull",
  "pf.preset.bear": "Bear",
  "pf.resetBooks": "Seed from books",
  "pf.exportCsv": "Export Pro-Forma CSV",

  "pf.driver.startingCash": "Starting cash",
  "pf.driver.baseRev": "Month-1 revenue",
  "pf.driver.growth": "Monthly growth (%)",
  "pf.driver.churn": "Monthly churn (%)",
  "pf.driver.fee": "Processor / COGS fee (%)",
  "pf.driver.opex": "Monthly fixed OpEx",
  "pf.driver.fx": "USD / ILS rate",
  "pf.driver.tax": "Effective tax reserve (%)",

  "pf.kpi.rev12": "12m projected revenue",
  "pf.kpi.arr12": "Month-12 ARR run-rate",
  "pf.kpi.net12": "12m after-tax profit",
  "pf.kpi.endCash": "Month-12 spendable cash",
  "pf.kpi.zeroWarn": "Cash depleted in Month {m}",
  "pf.kpi.solvent": "Solvent all 12 months",

  "pf.chart.title": "Projected revenue, total costs & spendable cash",
  "pf.chart.rev": "Revenue",
  "pf.chart.out": "COGS + OpEx + Tax",
  "pf.chart.cash": "Spendable cash",

  "pf.col.month": "Month",
  "pf.col.rev": "Revenue",
  "pf.col.cogs": "COGS / Fees",
  "pf.col.gross": "Gross profit",
  "pf.col.opex": "Fixed OpEx",
  "pf.col.ebitda": "Operating P&L",
  "pf.col.tax": "Tax reserve",
  "pf.col.net": "After-tax net",
  "pf.col.spendable": "Spendable cash",
  "pf.col.fxEq": "FX equiv ({cur})",

  "pf.ue.title": "Unit Economics & Capital Return Calculator",
  "pf.ue.sub": "First-principles LTV, CAC payback, break-even revenue, ROI, ROIC, NPV and annualized IRR.",
  "pf.ue.in.arpu": "ARPU / license price",
  "pf.ue.in.varCost": "Extra variable cost (%)",
  "pf.ue.in.cac": "CAC per customer",
  "pf.ue.in.cap": "Invested capital",
  "pf.ue.in.disc": "Annual discount rate (%)",

  "pf.ue.mrrArr": "MRR / ARR",
  "pf.ue.margins": "Gross / Contribution margin",
  "pf.ue.breakEven": "Break-even monthly revenue",
  "pf.ue.breakEvenSub": "{n} customers at current ARPU",
  "pf.ue.ltv": "Customer LTV",
  "pf.ue.ltvCac": "LTV : CAC",
  "pf.ue.payback": "CAC payback",
  "pf.ue.paybackMo": "{m} months",
  "pf.ue.roi": "12m Cash ROI",
  "pf.ue.roic": "Annual ROIC",
  "pf.ue.npv": "12m NPV",
  "pf.ue.irr": "Annualized IRR",
  "pf.ue.na": "N/A",

  // Form 1219 Net-Worth Bridge (הצהרת הון)
  "nw1219.title": "Form 1219 Capital Declaration Bridge (הצהרת הון)",
  "nw1219.sub": "Reconciles prior Form 1219 net worth + cumulative profit − taxes − living expenses against current accounts before an ITA audit.",
  "nw1219.save": "Save baseline",
  "nw1219.saved": "Form 1219 baseline saved",
  "nw1219.f.date": "Baseline Form 1219 date",
  "nw1219.f.baseNw": "Declared baseline net worth (₪, at cost)",
  "nw1219.f.living": "Est. personal living expenses (₪ / month)",
  "nw1219.f.livingHint": "Books personal outflows in span: {v}",
  "nw1219.f.taxOver": "Taxes & BTL paid override (₪, optional)",
  "nw1219.f.taxOverHint": "Auto from books: {v}",
  "nw1219.f.exempt": "Extra exempt inflows / gifts / loans (₪)",
  "nw1219.f.exemptHint": "IDF grants & exempt rows in books: {v}",
  "nw1219.f.unrealized": "Unrealized market/FX gains adjustment (₪)",
  "nw1219.f.unrealizedHint": "Form 1219 values securities & assets at original cost basis (עלות), not market value.",

  "nw1219.status.reconciled": "Reconciled — capital growth matches reported sources",
  "nw1219.status.reconciledSub": "Variance is within audit tolerance ({pct}% over {m} months). Keep vouchers for exempt inflows and foreign transfers.",
  "nw1219.status.unexplained_gain": "Audit alert — positive unexplained capital increase (הפרש הון חיובי)",
  "nw1219.status.unexplained_gainSub":
    "Recorded cost-basis net worth exceeds expected capital by {diff}. Verify unreported gifts, IDF grants, pre-baseline balances, or unrealized FX/market gains.",
  "nw1219.status.unexplained_deficit": "Negative variance — recorded net worth below expected",
  "nw1219.status.unexplained_deficitSub": "Recorded capital is {diff} lower than expected, indicating higher actual personal living expenses than estimated.",

  "nw1219.step.baseline": "1. Baseline Form 1219 net worth ({date})",
  "nw1219.step.profit": "2. + Cumulative pre-tax business profit (IL + LLC)",
  "nw1219.step.exempt": "3. + Tax-exempt inflows, grants & gifts",
  "nw1219.step.taxes": "4. − Income tax & Bituach Leumi paid",
  "nw1219.step.living": "5. − Personal living expenses ({m} mo × {monthly})",
  "nw1219.step.expected": "Expected Form 1219 net worth today",
  "nw1219.step.recorded": "Current recorded net worth (personal + LLC + assets)",
  "nw1219.step.costAdj": "− Unrealized market/FX appreciation (cost-basis adj.)",
  "nw1219.step.variance": "Unexplained variance (הפרש הון)",

  "nw1219.accounts.title": "Recorded net worth components (converted to ₪)",
  "nw1219.accounts.empty": "Connect bank accounts or add personal assets to populate live balances.",
  "nw1219.kind.il_bank": "IL Bank",
  "nw1219.kind.us_llc": "US LLC",
  "nw1219.kind.personal_asset": "Personal asset",
  "nw1219.kind.liability": "Liability",

  // ---- Stripe & Polar connectors (/connections) ----
  "connect.g.pay": "Payment processors & MoR",
  "connect.p.stripe": "Stripe",
  "connect.p.polar": "Polar",
  "connect.f.stripeKey": "Restricted API key (rk_live_…)",
  "connect.f.polarToken": "Organization access token (polar_oat_…)",
  "connections.what.stripe": "Balance transactions, gross charges, Stripe processing fees, FX conversions, disputes and net bank payouts.",
  "connections.what.polar": "Merchant-of-Record plugin & digital orders, Polar MoR fees, sales-tax/VAT handling and net payouts.",
  "connections.stripe1": "In Stripe Dashboard → Developers → API keys, click Create restricted key (starts with rk_live_…).",
  "connections.stripe2": "Enable Read access for Balance, Balance transaction sources, Charges, Payouts, and Disputes (never grant Write scopes).",
  "connections.stripe3": "OpenBooks imports gross sales, separates Stripe fees into COGS/fees, and matches payouts to Mercury or your bank.",
  "connections.polar1": "In Polar → Settings → Developers → Organization Access Tokens, create a read-only token (starts with polar_oat_…).",
  "connections.polar2": "Select scopes orders:read, transactions:read, and payouts:read for your organization.",
  "connections.polar3": "Syncs Merchant-of-Record software/plugin sales (0%-VAT export B2B payout to Polar) and reconciles net settlements.",

  // ---- ITA Software Registry & Israel Invoice Statutory Safeguard Banner ----
  "statutory.banner.title": "Israeli Tax Authority (ITA) Statutory Safeguards",
  "statutory.sec36.label": "Bookkeeping Directives §36:",
  "statutory.sec36.text":
    "Self-built software used strictly for the developer's own single business is exempt from commercial vendor registration; distributing accounting/invoicing software to third parties requires formal ITA Software Registration (תעודת רישום תוכנה).",
  "statutory.alloc.label": "Israel Invoice (מספר הקצאה):",
  "statutory.alloc.text":
    "From June 1, 2026, B2B tax invoices (חשבונית מס) above ₪5,000 before VAT require a real-time 9-digit SHAAM allocation number so the customer can deduct input VAT.",
  "statutory.alloc.drawerWarn":
    "B2B tax invoice exceeds ₪5,000 before VAT (post-2026-06-01): enter a 9-digit SHAAM allocation number (מספר הקצאה) before issuing.",

  // ---- Surface 1: Cross-Rail Payout Provenance Explorer (/provenance) ----






  // ---- Surface 2: "Money Sauce" Opportunity & Pre-Tax Simulator (/taxximizer & /home) ----


  // Studio simulator

  // IDF 36m Shield & Wrapper Optimizer

  // 9 Arbitrage & Grant Cards









  // ---- Surface 3: Zero-CPA Self-Filing & Audit Bundle Hub (/filings) ----
  "zcpa.title": "Zero-CPA Self-Filing & Audit Bundle Wizard",
  "zcpa.sub": "Autonomous Form 1301 online box values, Circular 04/2026 Form 150 JSON, Bituach Leumi Form 672 4x/yr slots, and 1-click IRS/ITA/AML ZIP.",
  "zcpa.bundleBtn": "Download Zero-CPA Bundle (.zip)",
  "zcpa.bundleBusy": "Building bundle…",
  "zcpa.bundleDone": "Zero-CPA audit & self-filing ZIP downloaded",
  "zcpa.tab.1301": "1. Form 1301 Online Boxes",
  "zcpa.tab.150": "2. Form 150 JSON (04/2026)",
  "zcpa.tab.672": "3. BTL Form 672 (4x/yr) & Box 030",
  "zcpa.tab.bundle": "4. Audit & Bank Bundle (6-Folder)",

  "zcpa.1301.intro": "Copy exact values straight into secapp.taxes.gov.il (דו״ח שנתי מלא ליחיד — Full Paperless Online Track).",
  "zcpa.1301.screen": "Screen {n}",
  "zcpa.1301.copyBox": "Copy {box}",
  "zcpa.1301.copied": "Copied {label}: {val}",
  "zcpa.1301.zairConflict":
    "Guardrail active: Osek Zair 30% standard deduction cannot be combined with Box 030 Bituach Leumi deduction — Box 030 zeroed automatically.",
  "zcpa.b1301.track": "Filing track",
  "zcpa.b1301.trackNote": "Select Full Paperless Online submission; attach PDF vouchers digitally.",
  "zcpa.b1301.trackZairBlocked": "Foreign LLC ownership (§87ד) disqualifies Osek Zair — file Full Online 1301 with actual expenses.",
  "zcpa.b1301.238": "Box 238 — Business turnover (excl. VAT)",
  "zcpa.b1301.238Note": "Includes 0%-VAT export invoices and domestic sales before VAT.",
  "zcpa.b1301.150": "Box 150 — Taxable business profit",
  "zcpa.b1301.150Note": "Net Israeli sole-proprietor profit after allowed business expenses & depreciation.",
  "zcpa.b1301.290": "Box 290 / Form 1324 — Foreign LLC attributed income",
  "zcpa.b1301.290Note": "Circular 5/2004 transparent look-through income converted at BoI transaction dates.",
  "zcpa.b1301.030": "Box 030 — Bituach Leumi 52% deduction (§47A)",
  "zcpa.b1301.030Note": "52% of Bituach Leumi (excl. health tax) actually paid in cash by Dec 31 per ps.btl.gov.il certificate.",
  "zcpa.b1301.030ZairGuard": "Zeroed on Osek Zair track (cannot double-claim with 30% deemed deduction).",
  "zcpa.b1301.135": "Box 135 / 268 — Self-employed pension",
  "zcpa.b1301.135Note": "Deposits confirmed on annual provident fund tax certificate (אישור שנתי למס הכנסה).",
  "zcpa.b1301.136": "Box 136 — Self-employed Keren Hishtalmut",
  "zcpa.b1301.136Note": "Total deposited up to ₪20,566 ceiling; portal computes 4.5% §17(5A) deductible slice.",
  "zcpa.b1301.037": "Box 037 — §46 Approved donations",
  "zcpa.b1301.037Note": "35% tax credit on receipts ≥₪207 from §46 charities.",

  "zcpa.150.intro": "ITA Circular 04/2026 requires structured Online Form 150 upload (`עדכון סכמה טופס 150.json`) alongside Form 1301 for every foreign LLC.",
  "zcpa.150.downloadJson": "Download עדכון סכמה טופס 150.json",
  "zcpa.150.copyJson": "Copy JSON",
  "zcpa.150.year1Warn": "Year-1 Incorporation Check: attach Articles of Organization + Operating Agreement PDFs to your Form 1301/150 submission.",
  "zcpa.150.c5Status": "Circular 5/2004 Look-Through: {status}",
  "zcpa.150.ein": "Foreign EIN / TIN",
  "zcpa.150.profitIls": "Attributed profit (₪)",

  "zcpa.672.intro":
    "Bituach Leumi allows max 4 Form 672 advance amendments/year (1 per quarter, ≥10% income change). Cash paid by Dec 31 feeds Form 1301 Box 030 (52% deduction).",
  "zcpa.672.slot": "Quarter {q} ({date})",
  "zcpa.672.status.used": "Used",
  "zcpa.672.status.open_now": "Open window ({d}d left)",
  "zcpa.672.status.upcoming": "Upcoming ({d}d)",
  "zcpa.672.status.closed": "Window passed",
  "zcpa.672.decBadge": "Dec 10 Cash-Basis Cutoff",
  "zcpa.672.toggleUsed": "Mark slot used",
  "zcpa.672.toggleClear": "Reopen",
  "zcpa.672.drift": "Current monthly profit drift: {pct}% ({ok})",
  "zcpa.672.driftOk": "≥10% eligible for Form 672",
  "zcpa.672.driftLow": "<10% threshold",
  "zcpa.672.box030GuideTitle": "ps.btl.gov.il → Form 1301 Box 030 Guide",
  "zcpa.672.box030Step1": "1. Log in to ps.btl.gov.il → האישורים שלי (My Certificates) → אישור שנתי למס הכנסה.",
  "zcpa.672.box030Step2": "2. Copy total National Insurance contributions paid in cash Jan 1–Dec 31 (excluding health insurance).",
  "zcpa.672.box030Step3": "3. Enter into Form 1301 Box 030 (portal deducts 52% automatically; est. deduction now: ₪{est}).",

  "zcpa.bundle.intro": "Compiles all US IRS, Israeli Tax Authority, Bank AML, and Mortgage underwriting defense files into a single deterministic archive.",
  "zcpa.bundle.p1Title": "1. IRS 26 CFR §1.6038A-3(c) 6-Folder Safe Harbor",
  "zcpa.bundle.p1Desc":
    "Original entry books, P&L, Form 5472 Part V related-party ledger, foreign return cross-ref, ownership & agreements (required because foreign-owned DEs are carved out of §1.6038A-1(h)/(i) exemptions).",
  "zcpa.bundle.p2Title": "2. ITA OPENFRMT 1.31 + Form 150 JSON",
  "zcpa.bundle.p2Desc": "ISO-8859-8 INI.TXT + BKMVDATA.TXT uniform files, Form 1301 box snapshot, and Circular 04/2026 Form 150 JSON.",
  "zcpa.bundle.p3Title": "3. Israeli Bank AML & Landlord Verification Dossier",
  "zcpa.bundle.p3Desc":
    "Source-of-funds provenance trail linking Polar/Stripe/ASCAP → Mercury LLC → Wise/IBKR → Israeli bank with Circular 5/2004 attestation.",
  "zcpa.bundle.p4Title": "4. Mortgage Underwriting 1-Pager",
  "zcpa.bundle.p4Desc": "Standardized YTD pre-tax cash generation, operating margin, and tax-reserve summary for Israeli bank underwriting.",

  // ---- Navigation, Todo & Sleek Disclosure ----
  "todo.more": "{n} more items",
  "cockpit.more": "{n} more items",

  // ---- /leverage (Perks, Benefits & Opportunities) ----


  // ---- Clean Workspace Tabs (Filings, Tax, Taxximizer, Provenance, You) ----
  "filings.tab.timeline": "Deadlines",
  "filings.tab.guided": "Guided filing",
  "filings.tab.setup": "Tools & settings",
  "us5472.tab.file": "1. Prepare & file",
  "us5472.tab.entity": "2. Entity & owner",
  "us5472.tab.forms": "3. W-8BEN & 1042-S",
  "usind.tab.summary": "Summary",
  "usind.tab.lines": "Form lines & estimates",
  "usind.tab.profile": "Profile & vehicle",
  "il1301.tools": "Online 1301 auto-fill",
  "txm.tab.compare": "Compare & chart",
  "txm.tab.moves": "Moves & savings",
  "txm.tab.rules": "Laws & assumptions",
  "you.cb.rulesToggle": "Calculation notes & rules",
};
