// First-Principles Business Math, Unit Economics, Working Capital & Capital Budgeting.
// Pure TypeScript, zero side effects, edge-case-safe (zero-division and non-finite guarded).

const r2 = (n: number) => Math.round(n * 100) / 100 + 0;
const finite = (n: number) => Number.isFinite(n);

// ---------- Return Metrics ----------

/**
 * Standard Return on Investment from final value and initial cost:
 * `ROI = (finalValue - cost) / cost` (where `netProfit = finalValue - cost`).
 * For callers passing pre-computed `netProfit = finalValue - cost` directly, see `roiFromProfit(netProfit, cost)`.
 * Returns `null` when `cost <= 0` or inputs are non-finite.
 */
export function roi(finalValue: number, cost: number): number | null {
  if (!finite(finalValue) || !finite(cost) || cost <= 0) return null;
  return (finalValue - cost) / cost + 0;
}

/**
 * Net-profit variant of Return on Investment: `ROI = netProfit / cost`.
 * Equivalent to `roi(cost + netProfit, cost)`. Returns `null` when `cost <= 0` or inputs are non-finite.
 */
export function roiFromProfit(netProfit: number, cost: number): number | null {
  if (!finite(netProfit) || !finite(cost) || cost <= 0) return null;
  return netProfit / cost + 0;
}

/**
 * Return on Invested Capital: `ROIC = NOPAT / InvestedCapital`,
 * where `NOPAT = ebit * (1 - taxRate)` and `InvestedCapital = totalDebt + totalEquity - excessCash`.
 * Returns `null` when `InvestedCapital <= 0`, `taxRate < 0`, `taxRate > 1`, or inputs are non-finite.
 */
export function roic(ebit: number, taxRate: number, totalDebt: number, totalEquity: number, excessCash = 0): number | null {
  if (!finite(ebit) || !finite(taxRate) || !finite(totalDebt) || !finite(totalEquity) || !finite(excessCash)) return null;
  if (taxRate < 0 || taxRate > 1) return null;
  const investedCapital = totalDebt + totalEquity - excessCash;
  if (investedCapital <= 0) return null;
  const nopat = ebit * (1 - taxRate);
  return nopat / investedCapital + 0;
}

/**
 * Return on Equity: `ROE = netIncome / avgEquity`.
 * Returns `null` when `avgEquity <= 0` or inputs are non-finite.
 */
export function roe(netIncome: number, avgEquity: number): number | null {
  if (!finite(netIncome) || !finite(avgEquity) || avgEquity <= 0) return null;
  return netIncome / avgEquity + 0;
}

// ---------- Margin & Break-Even Math ----------

/** Gross Margin ratio `(rev - cogs) / rev`. Returns `null` when `rev <= 0`. */
export function grossMargin(rev: number, cogs: number): number | null {
  if (!finite(rev) || !finite(cogs) || rev <= 0) return null;
  return (rev - cogs) / rev + 0;
}

/** Contribution Margin ratio `(rev - variableCosts) / rev`. Returns `null` when `rev <= 0`. */
export function contributionMargin(rev: number, variableCosts: number): number | null {
  if (!finite(rev) || !finite(variableCosts) || rev <= 0) return null;
  return (rev - variableCosts) / rev + 0;
}

/** Operating Margin ratio `ebit / rev`. Returns `null` when `rev <= 0`. */
export function operatingMargin(ebit: number, rev: number): number | null {
  if (!finite(ebit) || !finite(rev) || rev <= 0) return null;
  return ebit / rev + 0;
}

/** Net Profit Margin ratio `netIncome / rev`. Returns `null` when `rev <= 0`. */
export function netMargin(netIncome: number, rev: number): number | null {
  if (!finite(netIncome) || !finite(rev) || rev <= 0) return null;
  return netIncome / rev + 0;
}

/**
 * Unit Break-Even Point: `fixedCosts / (pricePerUnit - variableCostPerUnit)`.
 * Returns `0` when `fixedCosts === 0` and unit contribution > 0; `null` when unit contribution <= 0 or `fixedCosts < 0`.
 */
export function breakEvenUnits(fixedCosts: number, pricePerUnit: number, variableCostPerUnit: number): number | null {
  if (!finite(fixedCosts) || !finite(pricePerUnit) || !finite(variableCostPerUnit) || fixedCosts < 0) return null;
  const unitContribution = pricePerUnit - variableCostPerUnit;
  if (unitContribution <= 0) return null;
  if (fixedCosts === 0) return 0;
  return fixedCosts / unitContribution + 0;
}

/**
 * Revenue Break-Even Point: `fixedCosts / contributionMarginPct`, where `contributionMarginPct` is a decimal ratio in `(0, 1]`
 * (e.g. `0.65` for 65% contribution margin). Returns `null` when `contributionMarginPct <= 0`, `> 1`, or `fixedCosts < 0`.
 */
export function breakEvenRevenue(fixedCosts: number, contributionMarginPct: number): number | null {
  if (!finite(fixedCosts) || !finite(contributionMarginPct) || fixedCosts < 0) return null;
  if (contributionMarginPct <= 0 || contributionMarginPct > 1) return null;
  if (fixedCosts === 0) return 0;
  return fixedCosts / contributionMarginPct + 0;
}

// ---------- Burn, Runway & Working Capital ----------

export interface BurnAndRunwayResult {
  cashBalance: number;
  taxReserveBalance: number;
  /** Spendable cash after subtracting ring-fenced tax/VAT/BTL reserves: `Math.max(0, cashBalance - Math.max(0, taxReserveBalance))`. */
  unencumberedCash: number;
  /** Monthly cash outflows (`Math.max(0, monthlyOutflows)`). */
  grossBurn: number;
  /** Monthly net cash burn (`monthlyOutflows - monthlyInflows`); positive when losing cash, <= 0 when self-sustaining. */
  netBurn: number;
  /** Signed monthly net cash flow (`monthlyInflows - monthlyOutflows`). */
  netCashFlow: number;
  isBurning: boolean;
  /** Total cash runway ignoring tax ring-fence (`Math.max(0, cashBalance) / netBurn`, or `Infinity` when `netBurn <= 0`). */
  rawRunwayMonths: number;
  /** True spendable runway excluding earmarked tax liabilities (`Math.max(0, cashBalance - taxReserveBalance) / netBurn`, or `Infinity` when `netBurn <= 0`). */
  unencumberedRunwayMonths: number;
}

/**
 * Computes Gross Burn, Net Burn, Raw Runway, and Unencumbered Runway (`Math.max(0, cashBalance - taxReserveBalance) / netBurn`)
 * so ring-fenced tax/VAT/Bituach Leumi obligations are never mistaken for spendable operating runway.
 */
export function burnAndRunway(cashBalance: number, taxReserveBalance: number, monthlyInflows: number, monthlyOutflows: number): BurnAndRunwayResult {
  const cash = finite(cashBalance) ? cashBalance : 0;
  const reserve = finite(taxReserveBalance) ? Math.max(0, taxReserveBalance) : 0;
  const inflows = finite(monthlyInflows) ? Math.max(0, monthlyInflows) : 0;
  const outflows = finite(monthlyOutflows) ? Math.max(0, monthlyOutflows) : 0;

  const grossBurn = r2(outflows);
  const netBurnRaw = outflows - inflows;
  const netBurn = r2(netBurnRaw);
  const unencumberedCash = r2(Math.max(0, cash - reserve));
  const isBurning = netBurnRaw > 0;

  const rawRunwayMonths = isBurning ? Math.max(0, cash) / netBurnRaw + 0 : Infinity;
  const unencumberedRunwayMonths = isBurning ? Math.max(0, cash - reserve) / netBurnRaw + 0 : Infinity;

  return {
    cashBalance: r2(cash),
    taxReserveBalance: r2(reserve),
    unencumberedCash,
    grossBurn,
    netBurn,
    netCashFlow: r2(inflows - outflows),
    isBurning,
    rawRunwayMonths,
    unencumberedRunwayMonths,
  };
}

export interface WorkingCapitalComponents {
  accountsReceivable?: number | undefined;
  inventory?: number | undefined;
  prepaids?: number | undefined;
  pendingProcessorBalances?: number | undefined;
  otherCurrentAssets?: number | undefined;
  accountsPayable?: number | undefined;
  creditCards?: number | undefined;
  deferredRevenue?: number | undefined;
  taxAndVatPayable?: number | undefined;
  accruedExpenses?: number | undefined;
}

/**
 * Operating Net Working Capital (excluding cash and financial debt):
 * Accepts either `(operatingCurrentAssets, operatingCurrentLiabilities)` or a detailed `WorkingCapitalComponents` breakdown.
 */
export function netWorkingCapital(operatingCurrentAssets: number, operatingCurrentLiabilities: number): number;
export function netWorkingCapital(components: WorkingCapitalComponents): number;
export function netWorkingCapital(aOrComp: number | WorkingCapitalComponents, b?: number): number {
  if (typeof aOrComp === "number") {
    const ca = finite(aOrComp) ? aOrComp : 0;
    const cl = finite(b ?? 0) ? (b ?? 0) : 0;
    return r2(ca - cl);
  }
  const ca =
    (aOrComp.accountsReceivable ?? 0) +
    (aOrComp.inventory ?? 0) +
    (aOrComp.prepaids ?? 0) +
    (aOrComp.pendingProcessorBalances ?? 0) +
    (aOrComp.otherCurrentAssets ?? 0);
  const cl =
    (aOrComp.accountsPayable ?? 0) +
    (aOrComp.creditCards ?? 0) +
    (aOrComp.deferredRevenue ?? 0) +
    (aOrComp.taxAndVatPayable ?? 0) +
    (aOrComp.accruedExpenses ?? 0);
  return r2(ca - cl);
}

/** Days Inventory Outstanding: `(avgInventory / cogs) * daysInPeriod`. Returns `null` when `cogs <= 0`. */
export function dio(avgInventory: number, cogs: number, daysInPeriod = 365): number | null {
  if (!finite(avgInventory) || !finite(cogs) || !finite(daysInPeriod) || avgInventory < 0 || cogs <= 0 || daysInPeriod <= 0) return null;
  return (avgInventory / cogs) * daysInPeriod + 0;
}

/** Days Sales Outstanding: `(avgAccountsReceivable / creditRevenue) * daysInPeriod`. Returns `null` when `creditRevenue <= 0`. */
export function dso(avgAccountsReceivable: number, creditRevenue: number, daysInPeriod = 365): number | null {
  if (!finite(avgAccountsReceivable) || !finite(creditRevenue) || !finite(daysInPeriod) || avgAccountsReceivable < 0 || creditRevenue <= 0 || daysInPeriod <= 0)
    return null;
  return (avgAccountsReceivable / creditRevenue) * daysInPeriod + 0;
}

/** Days Payable Outstanding: `(avgAccountsPayable / cogs) * daysInPeriod`. Returns `null` when `cogs <= 0`. */
export function dpo(avgAccountsPayable: number, cogs: number, daysInPeriod = 365): number | null {
  if (!finite(avgAccountsPayable) || !finite(cogs) || !finite(daysInPeriod) || avgAccountsPayable < 0 || cogs <= 0 || daysInPeriod <= 0) return null;
  return (avgAccountsPayable / cogs) * daysInPeriod + 0;
}

/** Cash Conversion Cycle in days: `CCC = DIO + DSO - DPO`. */
export function cashConversionCycle(dioDays: number, dsoDays: number, dpoDays: number): number | null {
  if (!finite(dioDays) || !finite(dsoDays) || !finite(dpoDays)) return null;
  return dioDays + dsoDays - dpoDays + 0;
}

// ---------- SaaS & Digital Product Unit Economics ----------

export interface MrrWaterfallResult {
  prevMrr: number;
  newMrr: number;
  expansionMrr: number;
  contractionMrr: number;
  churnedMrr: number;
  netNewMrr: number;
  endingMrr: number;
  endingArr: number;
  growthRate: number | null;
  /** SaaS Quick Ratio: `(newMrr + expansionMrr) / (contractionMrr + churnedMrr)`; `null` when gross churn is 0. */
  quickRatio: number | null;
}

/**
 * Monthly Recurring Revenue (MRR) Waterfall.
 * Treats `contractionMrr` and `churnedMrr` as magnitudes (`Math.abs`), so callers passing either `50` or `-50` get exact subtraction.
 */
export function mrrWaterfall(prevMrr: number, newMrr: number, expansionMrr: number, contractionMrr: number, churnedMrr: number): MrrWaterfallResult {
  const prev = Math.max(0, prevMrr);
  const added = Math.max(0, newMrr);
  const exp = Math.max(0, expansionMrr);
  const contr = Math.abs(contractionMrr);
  const churn = Math.abs(churnedMrr);

  const netNew = added + exp - contr - churn;
  const ending = Math.max(0, prev + netNew);
  const lost = contr + churn;

  return {
    prevMrr: r2(prev),
    newMrr: r2(added),
    expansionMrr: r2(exp),
    contractionMrr: r2(contr),
    churnedMrr: r2(churn),
    netNewMrr: r2(netNew),
    endingMrr: r2(ending),
    endingArr: r2(ending * 12),
    growthRate: prev > 0 ? netNew / prev + 0 : null,
    quickRatio: lost > 0 ? (added + exp) / lost + 0 : null,
  };
}

/** Annual Recurring Revenue: `ARR = MRR * 12`. */
export function arr(mrr: number): number | null {
  if (!finite(mrr) || mrr < 0) return null;
  return r2(mrr * 12);
}

/**
 * Net Dollar Retention (NDR / NRR) for an existing cohort:
 * `(startMrr + expansionMrr - |contractionMrr| - |churnedMrr|) / startMrr`.
 * Returns `null` when `startMrr <= 0`.
 */
export function cohortNdr(startMrr: number, expansionMrr: number, contractionMrr: number, churnedMrr: number): number | null {
  if (!finite(startMrr) || !finite(expansionMrr) || !finite(contractionMrr) || !finite(churnedMrr) || startMrr <= 0) return null;
  const retained = startMrr + Math.max(0, expansionMrr) - Math.abs(contractionMrr) - Math.abs(churnedMrr);
  return Math.max(0, retained) / startMrr + 0;
}

/** Customer Logo Churn Rate: `|churnedCustomers| / startCustomers`. Returns `null` when `startCustomers <= 0`. */
export function logoChurnRate(churnedCustomers: number, startCustomers: number): number | null {
  if (!finite(churnedCustomers) || !finite(startCustomers) || startCustomers <= 0) return null;
  return Math.min(1, Math.abs(churnedCustomers) / startCustomers) + 0;
}

/** Gross Revenue Churn Rate: `(|contractionMrr| + |churnedMrr|) / startMrr`. Returns `null` when `startMrr <= 0`. */
export function grossRevenueChurnRate(contractionMrr: number, churnedMrr: number, startMrr: number): number | null {
  if (!finite(contractionMrr) || !finite(churnedMrr) || !finite(startMrr) || startMrr <= 0) return null;
  return Math.min(1, (Math.abs(contractionMrr) + Math.abs(churnedMrr)) / startMrr) + 0;
}

/** Customer Acquisition Cost: `salesMarketingSpend / newCustomers`. Returns `null` when `newCustomers <= 0` or `spend < 0`. */
export function cac(salesMarketingSpend: number, newCustomers: number): number | null {
  if (!finite(salesMarketingSpend) || !finite(newCustomers) || salesMarketingSpend < 0 || newCustomers <= 0) return null;
  return salesMarketingSpend / newCustomers + 0;
}

/**
 * Customer Lifetime Value (gross-margin adjusted):
 * `LTV = (arpu * grossMarginPct) / monthlyChurnRate`, where `grossMarginPct` and `monthlyChurnRate` are decimals in `(0, 1]`.
 * Returns `null` when `monthlyChurnRate <= 0`, `> 1`, `grossMarginPct < 0`, `> 1`, or `arpu < 0`.
 */
export function ltv(arpu: number, grossMarginPct: number, monthlyChurnRate: number): number | null {
  if (!finite(arpu) || !finite(grossMarginPct) || !finite(monthlyChurnRate)) return null;
  if (arpu < 0 || grossMarginPct < 0 || grossMarginPct > 1 || monthlyChurnRate <= 0 || monthlyChurnRate > 1) return null;
  return (arpu * grossMarginPct) / monthlyChurnRate + 0;
}

/** LTV : CAC ratio (`ltvVal / cacVal`). Returns `null` when `cacVal <= 0` or either input is null/negative. */
export function ltvToCac(ltvVal: number | null, cacVal: number | null): number | null {
  if (ltvVal === null || cacVal === null || !finite(ltvVal) || !finite(cacVal) || ltvVal < 0 || cacVal <= 0) return null;
  return ltvVal / cacVal + 0;
}

/**
 * Gross-Margin-Adjusted CAC Payback Period in months:
 * `cacVal / (arpu * grossMarginPct)`. Returns `null` when monthly gross profit per customer <= 0 or `cacVal < 0`.
 */
export function cacPaybackMonths(cacVal: number, arpu: number, grossMarginPct: number): number | null {
  if (!finite(cacVal) || !finite(arpu) || !finite(grossMarginPct) || cacVal < 0 || arpu <= 0 || grossMarginPct <= 0 || grossMarginPct > 1) return null;
  if (cacVal === 0) return 0;
  return cacVal / (arpu * grossMarginPct) + 0;
}

// ---------- Capital Budgeting ----------

/**
 * Net Present Value: `NPV = sum_{t=0..T} cashFlows[t] / (1 + discountRate)^t`.
 * Returns `null` when `discountRate <= -1`, `cashFlows` is empty, or any input is non-finite.
 */
export function npv(discountRate: number, cashFlows: readonly number[]): number | null {
  if (!finite(discountRate) || discountRate <= -1 || cashFlows.length === 0) return null;
  const inv = 1 / (1 + discountRate);
  let factor = 1;
  let total = 0;
  for (let t = 0; t < cashFlows.length; t++) {
    const cf = cashFlows[t]!;
    if (!finite(cf)) return null;
    total += cf * factor;
    factor *= inv;
  }
  return finite(total) ? total + 0 : null;
}

/** Evaluate polynomial `P(u) = sum_{t=0..n-1} cf[t] * u^t` and its derivative `P'(u)` via Horner's rule where `u = 1 / (1 + r)`. */
function polyEval(cashFlows: readonly number[], u: number): { val: number; deriv: number } {
  let val = 0;
  let deriv = 0;
  for (let t = cashFlows.length - 1; t >= 0; t--) {
    deriv = deriv * u + val;
    val = val * u + cashFlows[t]!;
  }
  return { val, deriv };
}

/**
 * Internal Rate of Return (`r > -1` solving `NPV(r, cashFlows) = 0`).
 * Solved in discount-factor space `u = 1 / (1 + r) > 0` via damped Newton-Raphson with multi-bracket bisection fallback
 * so non-monotonic cash flows, delayed payoffs, negative returns (`-1 < r < 0`), and steep returns never blow up or NaN.
 * Returns `null` when cash flows have no sign change or no real economic root exists on `r > -1`.
 */
export function irr(cashFlows: readonly number[], guess = 0.1): number | null {
  if (cashFlows.length < 2) return null;
  let hasPos = false;
  let hasNeg = false;
  let scale = 0;
  for (const cf of cashFlows) {
    if (!finite(cf)) return null;
    if (cf > 0) hasPos = true;
    if (cf < 0) hasNeg = true;
    scale += Math.abs(cf);
  }
  if (!hasPos || !hasNeg || scale === 0) return null;

  const tol = 1e-11 * Math.max(1, scale);

  // Count Descartes sign changes to know if the polynomial root in u > 0 is guaranteed unique
  let signChanges = 0;
  let prevSign = 0;
  for (const cf of cashFlows) {
    const s = Math.sign(cf);
    if (s !== 0) {
      if (prevSign !== 0 && s !== prevSign) signChanges++;
      prevSign = s;
    }
  }

  // 1. Fast Newton-Raphson in u = 1 / (1 + r) when Cash Flows have a single sign change (unique positive root by Descartes' rule)
  if (signChanges === 1) {
    let u = finite(guess) && guess > -0.99 ? 1 / (1 + guess) : 1 / 1.1;
    for (let iter = 0; iter < 60; iter++) {
      const { val, deriv } = polyEval(cashFlows, u);
      if (Math.abs(val) <= tol && u > 1e-8) {
        return 1 / u - 1 + 0;
      }
      if (!finite(deriv) || Math.abs(deriv) < 1e-18) break;
      const nextU = u - val / deriv;
      if (!finite(nextU) || nextU <= 0) {
        u *= 0.5;
      } else {
        u = nextU;
      }
    }
  }

  // 2. Multi-bracket scan + Safeguarded Newton-Bisection over u in [1e-5, 1e4] (covers r in [-0.9999, 99999])
  // Picks the sign-change bracket closest to u = 1 (r = 0), which is the standard economic IRR convention for non-monotonic flows.
  const gridSteps = 500;
  const logMin = Math.log(1e-5);
  const logMax = Math.log(1e4);
  const brackets: [number, number][] = [];

  let prevU = Math.exp(logMin);
  let prevVal = polyEval(cashFlows, prevU).val;
  if (Math.abs(prevVal) <= tol) return 1 / prevU - 1 + 0;

  for (let i = 1; i <= gridSteps; i++) {
    const curU = i === gridSteps ? 1 : Math.exp(logMin + ((logMax - logMin) * i) / gridSteps);
    // Ensure u = 1.0 is sampled explicitly on the ordered grid
    const uSample = i === gridSteps ? Math.exp(logMax) : curU;
    const { val } = polyEval(cashFlows, uSample);
    if (Math.abs(val) <= tol) brackets.push([uSample, uSample]);
    else if ((prevVal < 0 && val > 0) || (prevVal > 0 && val < 0)) {
      brackets.push([prevU, uSample]);
    }
    prevU = uSample;
    prevVal = val;
  }

  if (brackets.length === 0) return null;

  // Sort candidate brackets by proximity of midpoint to u = 1 (r = 0)
  brackets.sort((a, b) => Math.abs(0.5 * (a[0] + a[1]) - 1) - Math.abs(0.5 * (b[0] + b[1]) - 1));
  let [lo, hi] = brackets[0]!;
  if (lo === hi) return 1 / lo - 1 + 0;

  let fLo = polyEval(cashFlows, lo).val;
  let u = 0.5 * (lo + hi);

  for (let iter = 0; iter < 100; iter++) {
    const { val, deriv } = polyEval(cashFlows, u);
    if (Math.abs(val) <= tol || Math.abs(hi - lo) <= 1e-14 * Math.max(1, u)) {
      return 1 / u - 1 + 0;
    }
    if ((fLo < 0 && val < 0) || (fLo > 0 && val > 0)) {
      lo = u;
      fLo = val;
    } else {
      hi = u;
    }
    // Try Newton step inside [lo, hi], else bisect
    const newton = Math.abs(deriv) > 1e-18 ? u - val / deriv : NaN;
    u = finite(newton) && newton > lo && newton < hi ? newton : 0.5 * (lo + hi);
  }

  return 1 / u - 1 + 0;
}

/**
 * Undiscounted Payback Period (in periods from `t = 0`, linearly interpolated within the recovery period).
 * Returns `0` if `cashFlows[0] >= 0`; `null` if cumulative cash flows never recover to `>= 0`.
 */
export function paybackPeriod(cashFlows: readonly number[]): number | null {
  if (cashFlows.length === 0) return null;
  for (const cf of cashFlows) if (!finite(cf)) return null;
  let cum = cashFlows[0]!;
  if (cum >= 0) return 0;
  for (let t = 1; t < cashFlows.length; t++) {
    const cf = cashFlows[t]!;
    const nextCum = cum + cf;
    if (nextCum >= 0 && cf > 0) {
      return t - 1 + -cum / cf + 0;
    }
    cum = nextCum;
  }
  return null;
}

/**
 * Discounted Payback Period (in periods from `t = 0`), discounting each `CF_t` by `(1 + discountRate)^t` before computing cumulative recovery.
 * Returns `null` when `discountRate <= -1` or discounted cumulative cash flows never reach `>= 0`.
 */
export function discountedPaybackPeriod(discountRate: number, cashFlows: readonly number[]): number | null {
  if (!finite(discountRate) || discountRate <= -1 || cashFlows.length === 0) return null;
  const inv = 1 / (1 + discountRate);
  let factor = 1;
  const discounted: number[] = [];
  for (let t = 0; t < cashFlows.length; t++) {
    const cf = cashFlows[t]!;
    if (!finite(cf)) return null;
    discounted.push(cf * factor);
    factor *= inv;
  }
  return paybackPeriod(discounted);
}
