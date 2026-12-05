// Integrated 3-Statement Financial Engine & 12–36 Month Rolling Pro-Forma Forecaster.
// Pure TypeScript, zero side effects, deterministic cent-accurate double-entry invariants.

const r2 = (n: number) => Math.round(n * 100) / 100 + 0;

export type AccountingBasis = "accrual" | "cash";
export type ScenarioName = "BASE" | "BULL" | "BEAR";

export interface RevenueBreakdown {
  product?: number | undefined;
  subscription?: number | undefined;
  royalty?: number | undefined;
  other?: number | undefined;
}

export interface CogsBreakdown {
  processingFees?: number | undefined;
  morSplits?: number | undefined;
  contractorPayouts?: number | undefined;
  hosting?: number | undefined;
  other?: number | undefined;
}

export interface OpeningBalanceSheetInput {
  cashAndEquivalents?: number | undefined;
  pendingProcessorBalances?: number | undefined;
  accountsReceivable?: number | undefined;
  prepaids?: number | undefined;
  netFixedAssets?: number | undefined;
  accountsPayable?: number | undefined;
  creditCards?: number | undefined;
  deferredRevenue?: number | undefined;
  taxAndVatPayable?: number | undefined;
  debt?: number | undefined;
  contributedCapital?: number | undefined;
  /** Optional: when omitted, auto-reconciles opening Assets - Liabilities - ContributedCapital - CTA. */
  retainedEarnings?: number | undefined;
  cta?: number | undefined;
}

export interface PeriodActivityInput {
  /** Period identifier, e.g. "2026-01". */
  period: string;
  /** Accrual revenue (number or stream breakdown). */
  revenue: number | RevenueBreakdown;
  /** Cost of goods sold (number or breakdown: payment processing, MoR splits, direct contractors, hosting). */
  cogs?: number | CogsBreakdown | undefined;
  /** Cash operating expenses (excluding D&A). */
  opexCash?: number | undefined;
  /** Non-cash depreciation & amortization of fixed/IP assets. */
  depreciationAndAmortization?: number | undefined;
  /** Net interest income (positive) or interest expense (negative). */
  netInterest?: number | undefined;
  /** Realized FX gain (positive) or loss (negative) settled in cash. */
  realizedFxGainLoss?: number | undefined;
  /** Unrealized FX gain (positive) or loss (negative) on open balances. */
  unrealizedFxGainLoss?: number | undefined;
  /** Income tax & social insurance (Bituach Leumi) provision for the period. */
  taxProvision?: number | undefined;
  // Working capital period changes (accrual movements)
  deltaPendingProcessor?: number | undefined;
  deltaAccountsReceivable?: number | undefined;
  deltaPrepaids?: number | undefined;
  deltaAccountsPayable?: number | undefined;
  deltaCreditCards?: number | undefined;
  deltaDeferredRevenue?: number | undefined;
  /** Change in tax & VAT payable (e.g. taxProvision - cashTaxesPaid + netVatCollected). */
  deltaTaxAndVatPayable?: number | undefined;
  // Investing & Financing activities
  capex?: number | undefined;
  assetDisposals?: number | undefined;
  ownerContributions?: number | undefined;
  ownerDistributions?: number | undefined;
  deltaDebt?: number | undefined;
  /** Period change in Cumulative Translation Adjustment (CTA) in Equity. */
  deltaCta?: number | undefined;
  /** Optional explicit FX effect on cash; defaults to `unrealizedFxGainLoss + deltaCta` to preserve cash/CTA reconciliation. */
  fxEffectOnCash?: number | undefined;
}

export interface IncomeStatement {
  period: string;
  basis: AccountingBasis;
  revenue: number;
  revenueBreakdown: Required<RevenueBreakdown>;
  cogs: number;
  cogsBreakdown: Required<CogsBreakdown>;
  grossProfit: number;
  opexCash: number;
  ebitda: number;
  depreciationAndAmortization: number;
  ebit: number;
  netInterest: number;
  realizedFxGainLoss: number;
  unrealizedFxGainLoss: number;
  netInterestAndFx: number;
  ebt: number;
  taxProvision: number;
  netIncome: number;
}

export interface BalanceSheet {
  period: string;
  basis: AccountingBasis;
  assets: {
    cashAndEquivalents: number;
    pendingProcessorBalances: number;
    accountsReceivable: number;
    prepaids: number;
    netFixedAssets: number;
    totalAssets: number;
  };
  liabilities: {
    accountsPayable: number;
    creditCards: number;
    deferredRevenue: number;
    taxAndVatPayable: number;
    debt: number;
    totalLiabilities: number;
  };
  equity: {
    contributedCapital: number;
    retainedEarnings: number;
    cta: number;
    totalEquity: number;
  };
  /** Explicit accounting identity check: round2(totalAssets - (totalLiabilities + totalEquity)). */
  balanceSheetDiscrepancy: number;
  isBalanced: boolean;
}

export interface CashFlowStatement {
  period: string;
  basis: AccountingBasis;
  beginningCash: number;
  netIncome: number;
  depreciationAndAmortization: number;
  /** Non-cash add-back: `-unrealizedFxGainLoss` (positive when an unrealized FX loss reduced Net Income). */
  unrealizedFxLoss: number;
  deltaPendingProcessor: number;
  deltaAccountsReceivable: number;
  deltaPrepaids: number;
  deltaAccountsPayable: number;
  deltaCreditCards: number;
  deltaDeferredRevenue: number;
  deltaTaxAndVatPayable: number;
  cfo: number;
  capex: number;
  assetDisposals: number;
  cfi: number;
  ownerContributions: number;
  ownerDistributions: number;
  deltaDebt: number;
  cff: number;
  fxEffectOnCash: number;
  netChangeInCash: number;
  endingCash: number;
  cashReconciliationDiscrepancy: number;
}

export interface ThreeStatementPeriod {
  period: string;
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
  cashFlowStatement: CashFlowStatement;
}

export interface ThreeStatementModel {
  basis: AccountingBasis;
  currency: string;
  openingBalanceSheet: BalanceSheet;
  periods: ThreeStatementPeriod[];
  totals: {
    revenue: number;
    cogs: number;
    grossProfit: number;
    opexCash: number;
    ebitda: number;
    depreciationAndAmortization: number;
    ebit: number;
    netInterestAndFx: number;
    ebt: number;
    taxProvision: number;
    netIncome: number;
    cfo: number;
    cfi: number;
    cff: number;
    endingCash: number;
    maxBalanceSheetDiscrepancy: number;
    allBalanced: boolean;
  };
}

export interface ThreeStatementOptions {
  basis?: AccountingBasis | undefined;
  currency?: string | undefined;
  opening?: OpeningBalanceSheetInput | undefined;
  /** Throw if `Math.abs(balanceSheetDiscrepancy) > 0.01` (default true). */
  strictInvariant?: boolean | undefined;
}

function normalizeRevenue(rev: number | RevenueBreakdown): { total: number; breakdown: Required<RevenueBreakdown> } {
  if (typeof rev === "number") {
    return { total: rev, breakdown: { product: 0, subscription: 0, royalty: 0, other: rev } };
  }
  const product = rev.product ?? 0;
  const subscription = rev.subscription ?? 0;
  const royalty = rev.royalty ?? 0;
  const other = rev.other ?? 0;
  return {
    total: product + subscription + royalty + other,
    breakdown: { product, subscription, royalty, other },
  };
}

function normalizeCogs(cogs: number | CogsBreakdown | undefined): { total: number; breakdown: Required<CogsBreakdown> } {
  if (cogs === undefined) {
    return { total: 0, breakdown: { processingFees: 0, morSplits: 0, contractorPayouts: 0, hosting: 0, other: 0 } };
  }
  if (typeof cogs === "number") {
    return { total: cogs, breakdown: { processingFees: 0, morSplits: 0, contractorPayouts: 0, hosting: 0, other: cogs } };
  }
  const processingFees = cogs.processingFees ?? 0;
  const morSplits = cogs.morSplits ?? 0;
  const contractorPayouts = cogs.contractorPayouts ?? 0;
  const hosting = cogs.hosting ?? 0;
  const other = cogs.other ?? 0;
  return {
    total: processingFees + morSplits + contractorPayouts + hosting + other,
    breakdown: { processingFees, morSplits, contractorPayouts, hosting, other },
  };
}

function makeBalanceSheet(
  period: string,
  basis: AccountingBasis,
  raw: {
    cashAndEquivalents: number;
    pendingProcessorBalances: number;
    accountsReceivable: number;
    prepaids: number;
    netFixedAssets: number;
    accountsPayable: number;
    creditCards: number;
    deferredRevenue: number;
    taxAndVatPayable: number;
    debt: number;
    contributedCapital: number;
    retainedEarnings: number;
    cta: number;
  },
  strictInvariant: boolean,
): BalanceSheet {
  const cashAndEquivalents = r2(raw.cashAndEquivalents);
  const pendingProcessorBalances = r2(raw.pendingProcessorBalances);
  const accountsReceivable = r2(raw.accountsReceivable);
  const prepaids = r2(raw.prepaids);
  const netFixedAssets = r2(raw.netFixedAssets);
  const totalAssets = r2(cashAndEquivalents + pendingProcessorBalances + accountsReceivable + prepaids + netFixedAssets);

  const accountsPayable = r2(raw.accountsPayable);
  const creditCards = r2(raw.creditCards);
  const deferredRevenue = r2(raw.deferredRevenue);
  const taxAndVatPayable = r2(raw.taxAndVatPayable);
  const debt = r2(raw.debt);
  const totalLiabilities = r2(accountsPayable + creditCards + deferredRevenue + taxAndVatPayable + debt);

  const contributedCapital = r2(raw.contributedCapital);
  const retainedEarnings = r2(raw.retainedEarnings);
  const cta = r2(raw.cta);
  const totalEquity = r2(contributedCapital + retainedEarnings + cta);

  const balanceSheetDiscrepancy = r2(totalAssets - (totalLiabilities + totalEquity));
  const isBalanced = Math.abs(balanceSheetDiscrepancy) <= 0.01;
  if (strictInvariant && !isBalanced) {
    throw new Error(
      `Balance sheet invariant violated in period ${period}: Assets (${totalAssets}) != Liabilities (${totalLiabilities}) + Equity (${totalEquity}), discrepancy=${balanceSheetDiscrepancy}`,
    );
  }

  return {
    period,
    basis,
    assets: {
      cashAndEquivalents,
      pendingProcessorBalances,
      accountsReceivable,
      prepaids,
      netFixedAssets,
      totalAssets,
    },
    liabilities: {
      accountsPayable,
      creditCards,
      deferredRevenue,
      taxAndVatPayable,
      debt,
      totalLiabilities,
    },
    equity: {
      contributedCapital,
      retainedEarnings,
      cta,
      totalEquity,
    },
    balanceSheetDiscrepancy,
    isBalanced,
  };
}

/**
 * Integrated 3-Statement Builder (Income Statement, Balance Sheet with Retained Earnings rollforward,
 * and Indirect-Method Cash Flow Statement) supporting both `"accrual"` and `"cash"` bases.
 * Guarantees `|TotalAssets - (TotalLiabilities + TotalEquity)| <= 0.01` and exact Ending Cash reconciliation.
 */
export function buildThreeStatements(inputs: readonly PeriodActivityInput[], opts: ThreeStatementOptions = {}): ThreeStatementModel {
  const basis: AccountingBasis = opts.basis ?? "accrual";
  const currency = opts.currency ?? "ILS";
  const strictInvariant = opts.strictInvariant ?? true;
  const op = opts.opening ?? {};

  // Unrounded running state prevents cumulative rounding drift across 36+ periods while keeping every period snapshot cent-exact.
  let cash = op.cashAndEquivalents ?? 0;
  let pendingProc = basis === "accrual" ? (op.pendingProcessorBalances ?? 0) : 0;
  let ar = basis === "accrual" ? (op.accountsReceivable ?? 0) : 0;
  let prepaids = basis === "accrual" ? (op.prepaids ?? 0) : 0;
  let fixedAssets = op.netFixedAssets ?? 0;

  let ap = basis === "accrual" ? (op.accountsPayable ?? 0) : 0;
  let cards = op.creditCards ?? 0;
  let defRev = basis === "accrual" ? (op.deferredRevenue ?? 0) : 0;
  let taxPay = basis === "accrual" ? (op.taxAndVatPayable ?? 0) : 0;
  let debt = op.debt ?? 0;

  let contribCap = op.contributedCapital ?? 0;
  let cta = op.cta ?? 0;

  const initAssets = cash + pendingProc + ar + prepaids + fixedAssets;
  const initLiab = ap + cards + defRev + taxPay + debt;
  let retained =
    op.retainedEarnings !== undefined && basis === "accrual"
      ? op.retainedEarnings
      : op.retainedEarnings !== undefined && basis === "cash" && Math.abs(initAssets - (initLiab + contribCap + op.retainedEarnings + cta)) <= 0.01
        ? op.retainedEarnings
        : initAssets - initLiab - contribCap - cta;

  const openingBalanceSheet = makeBalanceSheet(
    "OPENING",
    basis,
    {
      cashAndEquivalents: cash,
      pendingProcessorBalances: pendingProc,
      accountsReceivable: ar,
      prepaids,
      netFixedAssets: fixedAssets,
      accountsPayable: ap,
      creditCards: cards,
      deferredRevenue: defRev,
      taxAndVatPayable: taxPay,
      debt,
      contributedCapital: contribCap,
      retainedEarnings: retained,
      cta,
    },
    strictInvariant,
  );

  const periods: ThreeStatementPeriod[] = [];

  for (const inp of inputs) {
    const revNorm = normalizeRevenue(inp.revenue);
    const cogsNorm = normalizeCogs(inp.cogs);

    const rawDProc = inp.deltaPendingProcessor ?? 0;
    const rawDAr = inp.deltaAccountsReceivable ?? 0;
    const rawDPrep = inp.deltaPrepaids ?? 0;
    const rawDAp = inp.deltaAccountsPayable ?? 0;
    const rawDCards = inp.deltaCreditCards ?? 0;
    const rawDDefRev = inp.deltaDeferredRevenue ?? 0;
    const rawDTaxPay = inp.deltaTaxAndVatPayable ?? 0;

    const da = inp.depreciationAndAmortization ?? 0;
    const netInterest = inp.netInterest ?? 0;
    const realizedFx = inp.realizedFxGainLoss ?? 0;
    const rawUnrealizedFx = inp.unrealizedFxGainLoss ?? 0;
    const rawDeltaCta = inp.deltaCta ?? 0;
    const fxOnCash = inp.fxEffectOnCash !== undefined ? inp.fxEffectOnCash : rawUnrealizedFx + rawDeltaCta;

    // Under cash basis, working-capital accruals fold directly into cash revenue/expenses/taxes so P&L reflects cash receipts & disbursements.
    let revenue: number;
    let cogs: number;
    let opexCash: number;
    let taxProvision: number;
    let unrealizedFx: number;
    let dProc: number;
    let dAr: number;
    let dPrep: number;
    let dAp: number;
    let dCards: number;
    let dDefRev: number;
    let dTaxPay: number;
    let dCta: number;

    if (basis === "accrual") {
      revenue = revNorm.total;
      cogs = cogsNorm.total;
      opexCash = inp.opexCash ?? 0;
      taxProvision = inp.taxProvision ?? 0;
      unrealizedFx = rawUnrealizedFx;
      dProc = rawDProc;
      dAr = rawDAr;
      dPrep = rawDPrep;
      dAp = rawDAp;
      dCards = rawDCards;
      dDefRev = rawDDefRev;
      dTaxPay = rawDTaxPay;
      // Preserve CTA balancing if caller passed custom fxEffectOnCash different from unrealizedFx + rawDeltaCta
      dCta = fxOnCash - unrealizedFx;
    } else {
      revenue = revNorm.total - rawDAr - rawDProc + rawDDefRev;
      cogs = cogsNorm.total - rawDAp;
      opexCash = (inp.opexCash ?? 0) + rawDPrep;
      taxProvision = (inp.taxProvision ?? 0) - rawDTaxPay;
      unrealizedFx = 0;
      dProc = 0;
      dAr = 0;
      dPrep = 0;
      dAp = 0;
      dCards = rawDCards;
      dDefRev = 0;
      dTaxPay = 0;
      dCta = fxOnCash;
    }

    const grossProfit = revenue - cogs;
    const ebitda = grossProfit - opexCash;
    const ebit = ebitda - da;
    const netInterestAndFx = netInterest + realizedFx + unrealizedFx;
    const ebt = ebit + netInterestAndFx;
    const netIncome = ebt - taxProvision;

    const revScale = revNorm.total !== 0 ? revenue / revNorm.total : 1;
    const cogsScale = cogsNorm.total !== 0 ? cogs / cogsNorm.total : 1;

    const incomeStatement: IncomeStatement = {
      period: inp.period,
      basis,
      revenue: r2(revenue),
      revenueBreakdown: {
        product: r2(revNorm.breakdown.product * revScale),
        subscription: r2(revNorm.breakdown.subscription * revScale),
        royalty: r2(revNorm.breakdown.royalty * revScale),
        other: r2(revNorm.breakdown.other * revScale),
      },
      cogs: r2(cogs),
      cogsBreakdown: {
        processingFees: r2(cogsNorm.breakdown.processingFees * cogsScale),
        morSplits: r2(cogsNorm.breakdown.morSplits * cogsScale),
        contractorPayouts: r2(cogsNorm.breakdown.contractorPayouts * cogsScale),
        hosting: r2(cogsNorm.breakdown.hosting * cogsScale),
        other: r2(cogsNorm.breakdown.other * cogsScale),
      },
      grossProfit: r2(grossProfit),
      opexCash: r2(opexCash),
      ebitda: r2(ebitda),
      depreciationAndAmortization: r2(da),
      ebit: r2(ebit),
      netInterest: r2(netInterest),
      realizedFxGainLoss: r2(realizedFx),
      unrealizedFxGainLoss: r2(unrealizedFx),
      netInterestAndFx: r2(netInterestAndFx),
      ebt: r2(ebt),
      taxProvision: r2(taxProvision),
      netIncome: r2(netIncome),
    };

    const beginningCash = cash;
    const unrealizedFxLoss = -unrealizedFx;
    const cfo = netIncome + da + unrealizedFxLoss - dProc - dAr - dPrep + dAp + dCards + dDefRev + dTaxPay;

    const capex = inp.capex ?? 0;
    const assetDisposals = inp.assetDisposals ?? 0;
    const cfi = -capex + assetDisposals;

    const ownerContributions = inp.ownerContributions ?? 0;
    const ownerDistributions = inp.ownerDistributions ?? 0;
    const deltaDebt = inp.deltaDebt ?? 0;
    const cff = ownerContributions - ownerDistributions + deltaDebt;

    const netChangeInCash = cfo + cfi + cff + fxOnCash;
    const endingCash = beginningCash + netChangeInCash;

    // Advance Balance Sheet accounts
    cash = endingCash;
    pendingProc += dProc;
    ar += dAr;
    prepaids += dPrep;
    fixedAssets += capex - assetDisposals - da;

    ap += dAp;
    cards += dCards;
    defRev += dDefRev;
    taxPay += dTaxPay;
    debt += deltaDebt;

    contribCap += ownerContributions;
    retained += netIncome - ownerDistributions;
    cta += dCta;

    const balanceSheet = makeBalanceSheet(
      inp.period,
      basis,
      {
        cashAndEquivalents: cash,
        pendingProcessorBalances: pendingProc,
        accountsReceivable: ar,
        prepaids,
        netFixedAssets: fixedAssets,
        accountsPayable: ap,
        creditCards: cards,
        deferredRevenue: defRev,
        taxAndVatPayable: taxPay,
        debt,
        contributedCapital: contribCap,
        retainedEarnings: retained,
        cta,
      },
      strictInvariant,
    );

    const cashFlowStatement: CashFlowStatement = {
      period: inp.period,
      basis,
      beginningCash: r2(beginningCash),
      netIncome: r2(netIncome),
      depreciationAndAmortization: r2(da),
      unrealizedFxLoss: r2(unrealizedFxLoss),
      deltaPendingProcessor: r2(dProc),
      deltaAccountsReceivable: r2(dAr),
      deltaPrepaids: r2(dPrep),
      deltaAccountsPayable: r2(dAp),
      deltaCreditCards: r2(dCards),
      deltaDeferredRevenue: r2(dDefRev),
      deltaTaxAndVatPayable: r2(dTaxPay),
      cfo: r2(cfo),
      capex: r2(capex),
      assetDisposals: r2(assetDisposals),
      cfi: r2(cfi),
      ownerContributions: r2(ownerContributions),
      ownerDistributions: r2(ownerDistributions),
      deltaDebt: r2(deltaDebt),
      cff: r2(cff),
      fxEffectOnCash: r2(fxOnCash),
      netChangeInCash: r2(netChangeInCash),
      endingCash: r2(endingCash),
      cashReconciliationDiscrepancy: r2(r2(endingCash) - balanceSheet.assets.cashAndEquivalents),
    };

    periods.push({ period: inp.period, incomeStatement, balanceSheet, cashFlowStatement });
  }

  const sumBy = (fn: (p: ThreeStatementPeriod) => number) => r2(periods.reduce((s, p) => s + fn(p), 0));
  const maxDisc = periods.reduce(
    (m, p) => Math.max(m, Math.abs(p.balanceSheet.balanceSheetDiscrepancy)),
    Math.abs(openingBalanceSheet.balanceSheetDiscrepancy),
  );

  return {
    basis,
    currency,
    openingBalanceSheet,
    periods,
    totals: {
      revenue: sumBy((p) => p.incomeStatement.revenue),
      cogs: sumBy((p) => p.incomeStatement.cogs),
      grossProfit: sumBy((p) => p.incomeStatement.grossProfit),
      opexCash: sumBy((p) => p.incomeStatement.opexCash),
      ebitda: sumBy((p) => p.incomeStatement.ebitda),
      depreciationAndAmortization: sumBy((p) => p.incomeStatement.depreciationAndAmortization),
      ebit: sumBy((p) => p.incomeStatement.ebit),
      netInterestAndFx: sumBy((p) => p.incomeStatement.netInterestAndFx),
      ebt: sumBy((p) => p.incomeStatement.ebt),
      taxProvision: sumBy((p) => p.incomeStatement.taxProvision),
      netIncome: sumBy((p) => p.incomeStatement.netIncome),
      cfo: sumBy((p) => p.cashFlowStatement.cfo),
      cfi: sumBy((p) => p.cashFlowStatement.cfi),
      cff: sumBy((p) => p.cashFlowStatement.cff),
      endingCash: periods.at(-1)?.balanceSheet.assets.cashAndEquivalents ?? openingBalanceSheet.assets.cashAndEquivalents,
      maxBalanceSheetDiscrepancy: r2(maxDisc),
      allBalanced: maxDisc <= 0.01,
    },
  };
}

// ---------- 12–36 Month Rolling Pro-Forma Engine ----------

export interface ProductStreamDriver {
  id: string;
  name: string;
  currency?: "USD" | "ILS" | undefined;
  /** Baseline monthly unique visitors / store traffic at t = 0. */
  monthlyTraffic: number;
  /** Compound monthly traffic growth rate (e.g. 0.03 = +3%/mo). */
  monthlyTrafficGrowthRate?: number | undefined;
  /** Checkout conversion rate in [0, 1] (e.g. 0.025 = 2.5%). */
  conversionRate: number;
  /** Average selling price in stream currency. */
  asp: number;
  /** Refund / chargeback rate in [0, 1] (e.g. 0.03 = 3%). */
  refundRate?: number | undefined;
  /** Launch or promo multipliers keyed by 0-based month index or "YYYY-MM" (e.g. { "2026-11": 2.5 } for Black Friday / plugin launch). */
  promoMultipliers?: Readonly<Record<string, number>> | undefined;
  /** Optional MoR / platform revenue split rate specific to this stream (e.g. Polar 0.04). */
  morSplitRate?: number | undefined;
}

export interface SubscriptionStreamDriver {
  id: string;
  name: string;
  currency?: "USD" | "ILS" | undefined;
  /** Active subscribers entering month 0 (`Subs_{-1}`). */
  initialSubscribers: number;
  /** New subscribers added in month 0. */
  monthlyNewSubscribers: number;
  /** Compound monthly growth rate of `monthlyNewSubscribers`. */
  newSubscriberGrowthRate?: number | undefined;
  /** Monthly subscriber churn rate in [0, 1] (`Subs_t = Subs_{t-1} * (1 - monthlyChurn) + newSubs_t`). */
  monthlyChurnRate: number;
  /** Monthly average revenue per user in stream currency. */
  arpu: number;
  /** Optional direct contractor payout per session and monthly session count (e.g. AnatoMe instructor sessions). */
  instructorSessionsPerMonth?: number | undefined;
  instructorPayoutPerSession?: number | undefined;
}

export interface ScheduledCatalogRelease {
  /** 0-based month index or "YYYY-MM". */
  month: number | string;
  /** Initial monthly gross royalty boost in stream currency on release month. */
  initialMonthlyGross: number;
  /** Monthly post-release decay/growth rate (e.g. -0.05 = -5%/mo decay). Default -0.04. */
  monthlyRateAfterRelease?: number | undefined;
}

export interface RoyaltyStreamDriver {
  id: string;
  name: string;
  currency?: "USD" | "ILS" | undefined;
  /** Baseline monthly gross catalog royalties at month 0. */
  baselineMonthlyGross: number;
  /** Monthly catalog growth (positive) or decay (negative) rate (e.g. -0.015 = -1.5%/mo decay). */
  monthlyCatalogRate?: number | undefined;
  /** Scheduled track/album releases adding incremental royalty curves. */
  scheduledReleases?: readonly ScheduledCatalogRelease[] | undefined;
  /** US / foreign tax withholding rate deducted at source (e.g. 0.10 under US-IL treaty Art. 14). Creditable against home tax. */
  usWithholdingRate?: number | undefined;
  /** Distributor split % (if any) treated as COGS. */
  distributorFeeRate?: number | undefined;
}

export interface CostAndTaxDrivers {
  /** Percentage payment-processing fee on product + subscription gross volume (e.g. Stripe 0.061 cross-border or 0.029 domestic). */
  processorFeePct?: number | undefined;
  /** Fixed per-transaction fee in `processorFixedFeeCurrency` (default USD, e.g. $0.30). */
  processorFixedFeePerTxn?: number | undefined;
  processorFixedFeeCurrency?: "USD" | "ILS" | undefined;
  /** Direct contractor revenue-share % across total revenue (in addition to stream-level session payouts). */
  contractorRevSharePct?: number | undefined;
  /** Variable cloud/CDN hosting % of revenue. */
  hostingVariablePct?: number | undefined;
  /** Fixed monthly cash OpEx (SaaS tools, infra baseline, bookkeeping, legal/registered agent) in reporting currency (or `fixedBurnCurrency`). */
  fixedMonthlyBurn: number;
  fixedBurnCurrency?: "USD" | "ILS" | undefined;
  /** Monthly compound drift on fixed OpEx (e.g. 0.005). */
  fixedBurnMonthlyGrowthRate?: number | undefined;
  /** CapEx schedule keyed by 0-based month index or "YYYY-MM", in reporting currency. */
  capexSchedule?: Readonly<Record<string, number>> | undefined;
  /** Useful life in months for straight-line depreciation of fixed assets (default 36). */
  depreciationUsefulLifeMonths?: number | undefined;
  /** Effective combined Income Tax + Bituach Leumi reserve rate on positive EBT (e.g. 0.28). */
  effectiveTaxAndBtlRate?: number | undefined;
  /** Whether taxes remain accrued in `taxAndVatPayable` / ring-fenced reserve (`true`, default) or are remitted quarterly/monthly. */
  payTaxesQuarterly?: boolean | undefined;
  /** Optional monthly owner distribution in reporting currency. */
  monthlyOwnerDistribution?: number | undefined;
}

export interface ScenarioMultipliers {
  trafficMultiplier?: number | undefined;
  conversionMultiplier?: number | undefined;
  aspMultiplier?: number | undefined;
  newSubscribersMultiplier?: number | undefined;
  churnMultiplier?: number | undefined;
  royaltyMultiplier?: number | undefined;
  fixedBurnMultiplier?: number | undefined;
  usdIlsShiftPct?: number | undefined;
}

export interface ProFormaConfig {
  /** Start month "YYYY-MM" (e.g. "2027-01"). */
  startMonth: string;
  /** Forecast horizon in months (12–36 typical; supports 1..120, default 12). */
  months?: number | undefined;
  /** Reporting base currency ("ILS" or "USD", default "ILS"). */
  reportingCurrency?: "ILS" | "USD" | undefined;
  /** USD/ILS exchange rate: constant number, array per month, or function `(monthIdx, ym) => rate`. Default 3.65. */
  usdIls?: number | readonly number[] | ((monthIndex: number, ym: string) => number) | undefined;
  basis?: AccountingBasis | undefined;
  opening?: OpeningBalanceSheetInput | undefined;
  /** Opening earmarked tax reserve already included inside opening cash (default `opening?.taxAndVatPayable ?? 0`). */
  initialTaxReserve?: number | undefined;
  productStreams?: readonly ProductStreamDriver[] | undefined;
  subscriptionStreams?: readonly SubscriptionStreamDriver[] | undefined;
  royaltyStreams?: readonly RoyaltyStreamDriver[] | undefined;
  costs: CostAndTaxDrivers;
  /** Which scenarios to run (default `["BASE", "BULL", "BEAR"]`). */
  scenarios?: readonly ScenarioName[] | undefined;
  /** Optional custom multipliers overriding the built-in BULL / BEAR presets. */
  scenarioOverrides?: Partial<Record<ScenarioName, ScenarioMultipliers>> | undefined;
}

export interface ProFormaMonthRow {
  monthIndex: number;
  period: string;
  usdIls: number;
  productUnits: number;
  activeSubscribers: number;
  mrr: number;
  arr: number;
  productRevenue: number;
  subscriptionRevenue: number;
  royaltyGrossRevenue: number;
  usWithholdingCreditable: number;
  totalRevenue: number;
  totalCogs: number;
  grossProfit: number;
  opexCash: number;
  ebitda: number;
  netIncome: number;
  cfo: number;
  cumulativeCash: number;
  taxReserveBalance: number;
  /** Cash freely spendable after subtracting ring-fenced tax/VAT/BTL liabilities (`cumulativeCash - taxReserveBalance`). */
  unencumberedCash: number;
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
  cashFlowStatement: CashFlowStatement;
}

export interface ScenarioForecast {
  scenario: ScenarioName;
  months: ProFormaMonthRow[];
  statements: ThreeStatementModel;
  /** First month ("YYYY-MM") where EBITDA >= 0 (and operating cash flow >= 0), or null if never reached. */
  breakEvenMonth: string | null;
  breakEvenMonthIndex: number | null;
  summary: {
    totalRevenue: number;
    totalGrossProfit: number;
    totalEbitda: number;
    totalNetIncome: number;
    endingCash: number;
    endingTaxReserve: number;
    endingUnencumberedCash: number;
    minCash: number;
    minUnencumberedCash: number;
    endingMrr: number;
    endingArr: number;
    endingSubscribers: number;
    breakEvenMonth: string | null;
    breakEvenMonthIndex: number | null;
  };
}

export interface ProFormaForecastResult {
  reportingCurrency: "ILS" | "USD";
  horizonMonths: number;
  startMonth: string;
  endMonth: string;
  scenarios: Record<ScenarioName, ScenarioForecast>;
  comparison: {
    revenueSpreadBullBear: number;
    ebitdaSpreadBullBear: number;
    endingCashSpreadBullBear: number;
    unencumberedCashSpreadBullBear: number;
    baseBreakEvenMonth: string | null;
    bullBreakEvenMonth: string | null;
    bearBreakEvenMonth: string | null;
    elapsedMs: number;
  };
}

const DEFAULT_SCENARIO_MULTIPLIERS: Readonly<Record<ScenarioName, Required<ScenarioMultipliers>>> = {
  BASE: {
    trafficMultiplier: 1,
    conversionMultiplier: 1,
    aspMultiplier: 1,
    newSubscribersMultiplier: 1,
    churnMultiplier: 1,
    royaltyMultiplier: 1,
    fixedBurnMultiplier: 1,
    usdIlsShiftPct: 0,
  },
  BULL: {
    trafficMultiplier: 1.25,
    conversionMultiplier: 1.12,
    aspMultiplier: 1.05,
    newSubscribersMultiplier: 1.3,
    churnMultiplier: 0.8,
    royaltyMultiplier: 1.2,
    fixedBurnMultiplier: 0.98,
    usdIlsShiftPct: 0.03,
  },
  BEAR: {
    trafficMultiplier: 0.75,
    conversionMultiplier: 0.88,
    aspMultiplier: 0.95,
    newSubscribersMultiplier: 0.7,
    churnMultiplier: 1.25,
    royaltyMultiplier: 0.85,
    fixedBurnMultiplier: 1.05,
    usdIlsShiftPct: -0.04,
  },
};

function addMonths(ym: string, offset: number): string {
  const total = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + offset;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

function resolveUsdIls(spec: ProFormaConfig["usdIls"], monthIdx: number, ym: string, shiftPct: number): number {
  let base = 3.65;
  if (typeof spec === "number") base = spec;
  else if (typeof spec === "function") base = spec(monthIdx, ym);
  else if (Array.isArray(spec) && spec.length > 0) base = spec[Math.min(monthIdx, spec.length - 1)]!;
  return Math.max(0.0001, base * (1 + shiftPct));
}

function toBase(amount: number, from: "USD" | "ILS", reporting: "ILS" | "USD", usdIls: number): number {
  if (from === reporting) return amount;
  return reporting === "ILS" ? amount * usdIls : amount / usdIls;
}

function lookupSchedule(map: Readonly<Record<string, number>> | undefined, monthIdx: number, ym: string, fallback = 0): number {
  if (!map) return fallback;
  if (ym in map) return map[ym]!;
  const idxKey = String(monthIdx);
  if (idxKey in map) return map[idxKey]!;
  return fallback;
}

function runSingleScenario(config: ProFormaConfig, scenario: ScenarioName): ScenarioForecast {
  const horizon = Math.max(1, Math.min(120, Math.trunc(config.months ?? 12)));
  const reporting = config.reportingCurrency ?? "ILS";
  const mult: Required<ScenarioMultipliers> = {
    ...DEFAULT_SCENARIO_MULTIPLIERS[scenario],
    ...config.scenarioOverrides?.[scenario],
  };

  const products = config.productStreams ?? [];
  const subs = config.subscriptionStreams ?? [];
  const royalties = config.royaltyStreams ?? [];
  const costs = config.costs;

  const subCounts = subs.map((s) => Math.max(0, s.initialSubscribers));
  const usefulLife = Math.max(1, costs.depreciationUsefulLifeMonths ?? 36);
  let depreciableBase = config.opening?.netFixedAssets ?? 0;
  let remainingFixedBook = depreciableBase;

  const periodInputs: PeriodActivityInput[] = [];
  const metaPerMonth: {
    usdIls: number;
    productUnits: number;
    activeSubscribers: number;
    mrr: number;
    productRev: number;
    subRev: number;
    royaltyRev: number;
    usWithholdingBase: number;
    taxReserveEnd: number;
  }[] = [];

  let runningTaxReserve = config.initialTaxReserve ?? config.opening?.taxAndVatPayable ?? 0;

  for (let m = 0; m < horizon; m++) {
    const ym = addMonths(config.startMonth, m);
    const usdIls = resolveUsdIls(config.usdIls, m, ym, mult.usdIlsShiftPct);

    let productRevBase = 0;
    let totalUnits = 0;
    let grossTxnCount = 0;
    let morSplitsBase = 0;
    let cardProcessedRevBase = 0;

    // 1. One-Time Product / Plugin Streams
    for (const p of products) {
      const cur = p.currency ?? "USD";
      const growth = (1 + (p.monthlyTrafficGrowthRate ?? 0)) ** m;
      const promo = lookupSchedule(p.promoMultipliers, m, ym, 1);
      const traffic = Math.max(0, p.monthlyTraffic * mult.trafficMultiplier * growth * promo);
      const conv = Math.min(1, Math.max(0, p.conversionRate * mult.conversionMultiplier));
      const asp = Math.max(0, p.asp * mult.aspMultiplier);
      const refund = Math.min(1, Math.max(0, p.refundRate ?? 0));

      const grossOrders = traffic * conv;
      const netRevNative = grossOrders * asp * (1 - refund);
      const netRevBase = toBase(netRevNative, cur, reporting, usdIls);

      productRevBase += netRevBase;
      totalUnits += grossOrders * (1 - refund);

      if ((p.morSplitRate ?? 0) > 0) {
        morSplitsBase += netRevBase * p.morSplitRate!;
      } else {
        cardProcessedRevBase += toBase(grossOrders * asp, cur, reporting, usdIls);
        grossTxnCount += grossOrders;
      }
    }

    // 2. Subscription / SaaS / VOD Streams
    let subRevBase = 0;
    let totalActiveSubs = 0;
    let sessionPayoutsBase = 0;

    for (let i = 0; i < subs.length; i++) {
      const s = subs[i]!;
      const cur = s.currency ?? reporting;
      const prev = subCounts[i]!;
      const churn = Math.min(1, Math.max(0, s.monthlyChurnRate * mult.churnMultiplier));
      const newGrowth = (1 + (s.newSubscriberGrowthRate ?? 0)) ** m;
      const added = Math.max(0, s.monthlyNewSubscribers * mult.newSubscribersMultiplier * newGrowth);
      const nextSubs = Math.max(0, prev * (1 - churn) + added);
      subCounts[i] = nextSubs;

      const mrrNative = nextSubs * Math.max(0, s.arpu * mult.aspMultiplier);
      const mrrBase = toBase(mrrNative, cur, reporting, usdIls);

      subRevBase += mrrBase;
      totalActiveSubs += nextSubs;
      cardProcessedRevBase += mrrBase;
      grossTxnCount += nextSubs;

      if ((s.instructorSessionsPerMonth ?? 0) > 0 && (s.instructorPayoutPerSession ?? 0) > 0) {
        sessionPayoutsBase += toBase(s.instructorSessionsPerMonth! * s.instructorPayoutPerSession!, cur, reporting, usdIls);
      }
    }

    // 3. Royalty / Catalog Streams
    let royaltyRevBase = 0;
    let usWithholdingBase = 0;
    let distributorFeesBase = 0;

    for (const r of royalties) {
      const cur = r.currency ?? "USD";
      const baseCurve = Math.max(0, r.baselineMonthlyGross * (1 + (r.monthlyCatalogRate ?? 0)) ** m);
      let releaseBoost = 0;
      for (const rel of r.scheduledReleases ?? []) {
        const relMonthIdx =
          typeof rel.month === "number"
            ? rel.month
            : Math.round((+rel.month.slice(0, 4) - +config.startMonth.slice(0, 4)) * 12 + (+rel.month.slice(5, 7) - +config.startMonth.slice(5, 7)));
        if (m >= relMonthIdx) {
          const age = m - relMonthIdx;
          const decay = rel.monthlyRateAfterRelease ?? -0.04;
          releaseBoost += Math.max(0, rel.initialMonthlyGross * (1 + decay) ** age);
        }
      }
      const grossNative = (baseCurve + releaseBoost) * mult.royaltyMultiplier;
      const grossBase = toBase(grossNative, cur, reporting, usdIls);
      royaltyRevBase += grossBase;

      const whRate = Math.min(1, Math.max(0, r.usWithholdingRate ?? 0));
      usWithholdingBase += grossBase * whRate;
      if ((r.distributorFeeRate ?? 0) > 0) {
        distributorFeesBase += grossBase * r.distributorFeeRate!;
      }
    }

    const totalRevBase = productRevBase + subRevBase + royaltyRevBase;

    // 4. Variable & Fixed Costs
    const procPctFee = cardProcessedRevBase * Math.max(0, costs.processorFeePct ?? 0);
    const fixedTxnFeeCur = costs.processorFixedFeeCurrency ?? "USD";
    const procFixedFee = toBase(grossTxnCount * Math.max(0, costs.processorFixedFeePerTxn ?? 0), fixedTxnFeeCur, reporting, usdIls);
    const processingFees = procPctFee + procFixedFee;

    const contractorPayouts = sessionPayoutsBase + totalRevBase * Math.max(0, costs.contractorRevSharePct ?? 0);
    const hosting = totalRevBase * Math.max(0, costs.hostingVariablePct ?? 0);
    const totalMorAndDist = morSplitsBase + distributorFeesBase;

    const fixedBurnCur = costs.fixedBurnCurrency ?? reporting;
    const burnGrowth = (1 + (costs.fixedBurnMonthlyGrowthRate ?? 0)) ** m;
    const opexCash = toBase(Math.max(0, costs.fixedMonthlyBurn * mult.fixedBurnMultiplier * burnGrowth), fixedBurnCur, reporting, usdIls);

    const capex = Math.max(0, lookupSchedule(costs.capexSchedule, m, ym, 0));
    depreciableBase += capex;
    remainingFixedBook += capex;
    const monthlyDa = Math.min(remainingFixedBook, depreciableBase / usefulLife);
    remainingFixedBook = Math.max(0, remainingFixedBook - monthlyDa);

    const ebit = totalRevBase - (processingFees + totalMorAndDist + contractorPayouts + hosting) - opexCash - monthlyDa;
    const grossHomeTax = ebit > 0 ? ebit * Math.min(1, Math.max(0, costs.effectiveTaxAndBtlRate ?? 0)) : 0;
    // Foreign withholding paid at source reduces net remaining home tax cash reserve needed, while total tax provision reflects max(grossHomeTax, usWithholding)
    const totalTaxProvision = Math.max(grossHomeTax, usWithholdingBase);
    const incrementalHomeTaxPayable = Math.max(0, grossHomeTax - usWithholdingBase);

    // US withholding is deducted at payout (cash paid immediately), whereas home tax & BTL accumulate in tax payable / reserve until remitted
    let cashHomeTaxRemitted = 0;
    if (costs.payTaxesQuarterly && (m + 1) % 3 === 0) {
      cashHomeTaxRemitted = runningTaxReserve + incrementalHomeTaxPayable;
    }
    const deltaTaxPayable = incrementalHomeTaxPayable - cashHomeTaxRemitted;
    runningTaxReserve = Math.max(0, runningTaxReserve + deltaTaxPayable);

    periodInputs.push({
      period: ym,
      revenue: {
        product: productRevBase,
        subscription: subRevBase,
        royalty: royaltyRevBase,
        other: 0,
      },
      cogs: {
        processingFees,
        morSplits: totalMorAndDist,
        contractorPayouts,
        hosting,
        other: 0,
      },
      opexCash,
      depreciationAndAmortization: monthlyDa,
      taxProvision: totalTaxProvision,
      deltaTaxAndVatPayable: deltaTaxPayable,
      capex,
      ownerDistributions: costs.monthlyOwnerDistribution ?? 0,
    });

    metaPerMonth.push({
      usdIls,
      productUnits: totalUnits,
      activeSubscribers: totalActiveSubs,
      mrr: subRevBase,
      productRev: productRevBase,
      subRev: subRevBase,
      royaltyRev: royaltyRevBase,
      usWithholdingBase,
      taxReserveEnd: runningTaxReserve,
    });
  }

  const statements = buildThreeStatements(periodInputs, {
    basis: config.basis ?? "accrual",
    currency: reporting,
    opening: config.opening,
    strictInvariant: true,
  });

  let breakEvenMonth: string | null = null;
  let breakEvenMonthIndex: number | null = null;

  const months: ProFormaMonthRow[] = statements.periods.map((st, idx) => {
    const meta = metaPerMonth[idx]!;
    const cumCash = st.balanceSheet.assets.cashAndEquivalents;
    const taxRes = r2(meta.taxReserveEnd);
    const unencumbered = r2(cumCash - taxRes);

    if (breakEvenMonth === null && st.incomeStatement.ebitda >= 0 && st.cashFlowStatement.cfo >= 0) {
      breakEvenMonth = st.period;
      breakEvenMonthIndex = idx + 1;
    }

    return {
      monthIndex: idx + 1,
      period: st.period,
      usdIls: r2(meta.usdIls),
      productUnits: r2(meta.productUnits),
      activeSubscribers: r2(meta.activeSubscribers),
      mrr: r2(meta.mrr),
      arr: r2(meta.mrr * 12),
      productRevenue: r2(meta.productRev),
      subscriptionRevenue: r2(meta.subRev),
      royaltyGrossRevenue: r2(meta.royaltyRev),
      usWithholdingCreditable: r2(meta.usWithholdingBase),
      totalRevenue: st.incomeStatement.revenue,
      totalCogs: st.incomeStatement.cogs,
      grossProfit: st.incomeStatement.grossProfit,
      opexCash: st.incomeStatement.opexCash,
      ebitda: st.incomeStatement.ebitda,
      netIncome: st.incomeStatement.netIncome,
      cfo: st.cashFlowStatement.cfo,
      cumulativeCash: cumCash,
      taxReserveBalance: taxRes,
      unencumberedCash: unencumbered,
      incomeStatement: st.incomeStatement,
      balanceSheet: st.balanceSheet,
      cashFlowStatement: st.cashFlowStatement,
    };
  });

  const last = months.at(-1);
  const minCash = months.length ? Math.min(...months.map((m) => m.cumulativeCash)) : statements.openingBalanceSheet.assets.cashAndEquivalents;
  const minUnencumberedCash = months.length
    ? Math.min(...months.map((m) => m.unencumberedCash))
    : r2(statements.openingBalanceSheet.assets.cashAndEquivalents - (config.initialTaxReserve ?? config.opening?.taxAndVatPayable ?? 0));

  return {
    scenario,
    months,
    statements,
    breakEvenMonth,
    breakEvenMonthIndex,
    summary: {
      totalRevenue: statements.totals.revenue,
      totalGrossProfit: statements.totals.grossProfit,
      totalEbitda: statements.totals.ebitda,
      totalNetIncome: statements.totals.netIncome,
      endingCash: statements.totals.endingCash,
      endingTaxReserve: last?.taxReserveBalance ?? 0,
      endingUnencumberedCash: last?.unencumberedCash ?? minUnencumberedCash,
      minCash: r2(minCash),
      minUnencumberedCash: r2(minUnencumberedCash),
      endingMrr: last?.mrr ?? 0,
      endingArr: last?.arr ?? 0,
      endingSubscribers: last?.activeSubscribers ?? 0,
      breakEvenMonth,
      breakEvenMonthIndex,
    },
  };
}

/**
 * 12–36 Month Rolling Multi-Stream Pro-Forma Forecaster across `BASE`, `BULL`, and `BEAR` scenarios.
 * Models product/plugin launches, SaaS/VOD subscriptions, music catalog royalties with US withholding,
 * variable processing/MoR/contractor splits, CapEx + D&A, FX paths, and ring-fenced tax reserves in <10ms.
 */
export function forecastProForma(config: ProFormaConfig): ProFormaForecastResult {
  const t0 = performance.now();
  const reportingCurrency = config.reportingCurrency ?? "ILS";
  const horizonMonths = Math.max(1, Math.min(120, Math.trunc(config.months ?? 12)));
  const wanted = new Set<ScenarioName>(config.scenarios?.length ? config.scenarios : ["BASE", "BULL", "BEAR"]);
  // Always compute BASE, BULL, BEAR when comparing or requested
  const allNames: readonly ScenarioName[] = ["BASE", "BULL", "BEAR"];
  const scenarios = {} as Record<ScenarioName, ScenarioForecast>;
  for (const name of allNames) {
    if (wanted.has(name) || config.scenarios === undefined) {
      scenarios[name] = runSingleScenario(config, name);
    }
  }
  // Ensure any omitted scenario falls back to BASE so Record<ScenarioName, ScenarioForecast> is always total and type-safe
  const fallback = scenarios.BASE ?? runSingleScenario(config, "BASE");
  scenarios.BASE ??= fallback;
  scenarios.BULL ??= runSingleScenario(config, "BULL");
  scenarios.BEAR ??= runSingleScenario(config, "BEAR");

  const elapsedMs = r2(performance.now() - t0);

  return {
    reportingCurrency,
    horizonMonths,
    startMonth: config.startMonth,
    endMonth: addMonths(config.startMonth, horizonMonths - 1),
    scenarios,
    comparison: {
      revenueSpreadBullBear: r2(scenarios.BULL.summary.totalRevenue - scenarios.BEAR.summary.totalRevenue),
      ebitdaSpreadBullBear: r2(scenarios.BULL.summary.totalEbitda - scenarios.BEAR.summary.totalEbitda),
      endingCashSpreadBullBear: r2(scenarios.BULL.summary.endingCash - scenarios.BEAR.summary.endingCash),
      unencumberedCashSpreadBullBear: r2(scenarios.BULL.summary.endingUnencumberedCash - scenarios.BEAR.summary.endingUnencumberedCash),
      baseBreakEvenMonth: scenarios.BASE.breakEvenMonth,
      bullBreakEvenMonth: scenarios.BULL.breakEvenMonth,
      bearBreakEvenMonth: scenarios.BEAR.breakEvenMonth,
      elapsedMs,
    },
  };
}
