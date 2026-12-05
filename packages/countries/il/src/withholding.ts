// Israeli Domestic Contractor Withholding Tax at Source (ניכוי מס במקור מתשלומים בעד שירותים או נכסים) & Form 856 compliance.
// Statutory basis:
//  - Income Tax Ordinance §§164, 166, 171, and §32A (expense disallowance when mandatory withholding is not deducted/remitted)
//  - Income Tax Regulations (Deduction from Payments for Services or Assets), 5737-1977:
//      * Reg. 1 definition of "תשלום" (payment): includes VAT ("לרבות סכום מס ערך מוסף") unless explicitly overridden
//      * Default withholding rate without a valid ITA withholding certificate (אישור ניכוי מס במקור):
//        - 20% if vendor holds a valid bookkeeping certificate (אישור ניהול ספרים)
//        - 30% if vendor lacks a valid bookkeeping certificate
//  - Annual Form 856 (דוח שנתי על ניכוי מס במקור מתשלומים שאינם משכורת) + monthly Form 102 remittance.
import { validVatId } from "./vat.ts";

export const FORM_856_URL = "https://www.gov.il/he/service/reporting-and-paying-deductions";
export const WITHHOLDING_STATUTE = "ITO §§164, 166, 32A; Income Tax Regs (Deduction from Payments for Services or Assets) 1977";

export interface VendorWithholdingCert {
  readonly vendorId: string;
  readonly vendorName?: string;
  /** 9-digit Israeli ID / Osek / Company number (ע.מ / ח.פ / ת.ז). */
  readonly vatId?: string;
  /** True when the vendor holds a 0% ITA withholding exemption certificate (אישור פטור מניכוי מס במקור). */
  readonly withholdingExempt?: boolean;
  /** Explicit withholding percentage on the ITA certificate (e.g. 0, 2, 5, 10). Ignored if withholdingExempt === true. */
  readonly withholdingRatePct?: number;
  /** Expiration date (YYYY-MM-DD, inclusive) of the ITA withholding certificate; null/undefined = no expiration recorded (valid if flag set, else missing). */
  readonly withholdingValidUntil?: string | null;
  /** True when vendor holds a valid bookkeeping certificate (אישור ניהול ספרים לפי חוק עסקאות גופים ציבוריים). */
  readonly bookkeepingValid?: boolean;
  /** Expiration date (YYYY-MM-DD, inclusive) of the bookkeeping certificate. */
  readonly bookkeepingValidUntil?: string | null;
}

export interface ContractorPayment {
  readonly id: string;
  readonly vendorId: string;
  readonly vendorName?: string;
  /** Payment date (YYYY-MM-DD) — withholding is triggered on cash payment / credit date. */
  readonly date: string;
  /** Total amount paid to the contractor (including Israeli VAT if applicable; per Reg. 1 "תשלום" includes VAT). */
  readonly grossAmount: number;
  /** VAT portion included in grossAmount (for informational breakdown or optional net-of-VAT override). */
  readonly vatAmount?: number;
  /** Tax actually withheld and remitted on Form 102 for this payment (₪). */
  readonly taxWithheld?: number;
  readonly description?: string;
}

export interface ContractorWithholdingOptions {
  /**
   * Whether the payer is legally required to deduct withholding tax at source under the Services/Assets Order
   * (e.g., double-entry filers, Ltd companies, high-turnover businesses, public bodies, or payers who voluntarily opened a deductions file).
   * Defaults to true so domestic contractor risks (expired certs, missing Form 856) are surfaced proactively.
   */
  readonly payerSubjectToWithholdingOrder?: boolean;
  /** Default statutory rate (%) when vendor has valid bookkeeping cert but no valid withholding cert (default 20%). */
  readonly rateWithBookkeepingPct?: number;
  /** Default statutory rate (%) when vendor lacks BOTH valid withholding cert and valid bookkeeping cert (default 30%). */
  readonly rateWithoutBookkeepingPct?: number;
  /** Override base to exclude VAT (default false: per Reg. 1, statutory withholding base includes VAT). */
  readonly excludeVatFromBase?: boolean;
}

export type WithholdingCertStatus = "valid_exempt" | "valid_reduced" | "expired_withholding_cert" | "missing_withholding_cert";
export type BookkeepingCertStatus = "valid" | "expired" | "missing";

export interface PaymentWithholdingCheck {
  readonly paymentId: string;
  readonly vendorId: string;
  readonly vendorName: string;
  readonly date: string;
  readonly grossAmount: number;
  readonly withholdingBase: number;
  readonly withholdingCertStatus: WithholdingCertStatus;
  readonly bookkeepingCertStatus: BookkeepingCertStatus;
  readonly vatIdValid: boolean | null;
  readonly applicableRatePct: number;
  readonly requiredWithholding: number;
  readonly actualWithheld: number;
  readonly shortfall: number;
  readonly overWithheld: number;
  readonly expenseDisallowanceRisk32A: boolean;
  readonly issues: readonly string[];
}

export interface ContractorWithholdingReport {
  readonly statute: string;
  readonly form856Url: string;
  readonly payerSubjectToWithholdingOrder: boolean;
  readonly payments: readonly PaymentWithholdingCheck[];
  readonly totalGrossPaid: number;
  readonly totalRequiredWithholding: number;
  readonly totalActualWithheld: number;
  readonly totalShortfall: number;
  /** Annual Form 856 (and monthly/bimonthly Form 102) must be filed when tax was withheld or required to be withheld under §164/§166. */
  readonly form856Required: boolean;
  /** True when any payment has an unremitted withholding shortfall exposing the expense to disallowance under ITO §32A. */
  readonly hasSection32ADisallowanceRisk: boolean;
  readonly vendorsMissingOrExpiredCerts: readonly string[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const digits = (s: string | undefined) => (s ?? "").replace(/\D/g, "");

function isCertActiveOn(flagPresent: boolean, validUntil: string | null | undefined, paymentDate: string): "valid" | "expired" | "missing" {
  if (validUntil) {
    return validUntil >= paymentDate ? "valid" : "expired";
  }
  return flagPresent ? "valid" : "missing";
}

/**
 * Audit Israeli domestic contractor payments (e.g. subcontractors, instructors, studio engineers) against vendor
 * withholding exemption certificates (`אישור פטור/ניכוי מס במקור`) and bookkeeping certificates (`אישור ניהול ספרים`),
 * computing statutory withholding obligations and Form 856 filing requirements.
 */
export function checkContractorWithholding(
  payments: readonly ContractorPayment[],
  vendorCerts: readonly VendorWithholdingCert[] | Readonly<Record<string, VendorWithholdingCert>>,
  opts: ContractorWithholdingOptions = {},
): ContractorWithholdingReport {
  const payerSubject = opts.payerSubjectToWithholdingOrder ?? true;
  const rateWithBk = opts.rateWithBookkeepingPct ?? 20;
  const rateWithoutBk = opts.rateWithoutBookkeepingPct ?? 30;

  const certList = Array.isArray(vendorCerts) ? vendorCerts : Object.values(vendorCerts);
  const byVendor = new Map<string, VendorWithholdingCert>();
  for (const c of certList) {
    byVendor.set(c.vendorId, c);
    const cleanVat = digits(c.vatId);
    if (cleanVat) byVendor.set(cleanVat, c);
  }
  if (!Array.isArray(vendorCerts)) {
    for (const [k, c] of Object.entries(vendorCerts)) byVendor.set(k, c);
  }

  const rows: PaymentWithholdingCheck[] = [];
  const badVendors = new Set<string>();

  for (const p of payments) {
    if (!(p.grossAmount > 0)) continue;
    const cert = byVendor.get(p.vendorId) ?? byVendor.get(digits(p.vendorId));
    const vendorName = p.vendorName ?? cert?.vendorName ?? p.vendorId;
    const vatDigits = digits(cert?.vatId);
    const vatIdValid = vatDigits ? validVatId(vatDigits) : null;

    const hasWhFlag = cert?.withholdingExempt === true || cert?.withholdingRatePct !== undefined;
    const whRawStatus = cert ? isCertActiveOn(hasWhFlag, cert.withholdingValidUntil, p.date) : "missing";
    const bkStatus: BookkeepingCertStatus = cert ? isCertActiveOn(Boolean(cert.bookkeepingValid), cert.bookkeepingValidUntil, p.date) : "missing";

    let withholdingCertStatus: WithholdingCertStatus;
    let applicableRatePct: number;

    if (whRawStatus === "valid") {
      if (cert!.withholdingExempt || cert!.withholdingRatePct === 0) {
        withholdingCertStatus = "valid_exempt";
        applicableRatePct = 0;
      } else {
        withholdingCertStatus = "valid_reduced";
        applicableRatePct = Math.max(0, cert!.withholdingRatePct ?? 0);
      }
    } else {
      withholdingCertStatus = whRawStatus === "expired" ? "expired_withholding_cert" : "missing_withholding_cert";
      applicableRatePct = payerSubject ? (bkStatus === "valid" ? rateWithBk : rateWithoutBk) : 0;
      badVendors.add(p.vendorId);
    }

    if (bkStatus !== "valid") badVendors.add(p.vendorId);

    const withholdingBase = r2(opts.excludeVatFromBase && p.vatAmount ? Math.max(0, p.grossAmount - p.vatAmount) : p.grossAmount);
    const requiredWithholding = payerSubject ? Math.round((withholdingBase * applicableRatePct) / 100) : 0;
    const actualWithheld = r2(Math.max(0, p.taxWithheld ?? 0));
    const shortfall = r2(Math.max(0, requiredWithholding - actualWithheld));
    const overWithheld = r2(Math.max(0, actualWithheld - requiredWithholding));
    const expenseDisallowanceRisk32A = shortfall > 0;

    const issues: string[] = [];
    if (vatIdValid === false) {
      issues.push(`Vendor ${vendorName} has an invalid 9-digit Israeli VAT/ID check digit (${cert?.vatId}).`);
    }
    if (withholdingCertStatus === "expired_withholding_cert") {
      issues.push(`Withholding certificate (אישור ניכוי מס במקור) for ${vendorName} expired on ${cert?.withholdingValidUntil} before payment on ${p.date}.`);
    } else if (withholdingCertStatus === "missing_withholding_cert") {
      issues.push(`Missing ITA withholding certificate (אישור פטור/ניכוי מס במקור) for ${vendorName} on ${p.date}.`);
    }
    if (bkStatus === "expired") {
      issues.push(`Bookkeeping certificate (אישור ניהול ספרים) for ${vendorName} expired on ${cert?.bookkeepingValidUntil} before payment on ${p.date}.`);
    } else if (bkStatus === "missing") {
      issues.push(`Missing bookkeeping certificate (אישור ניהול ספרים) for ${vendorName}.`);
    }
    if (shortfall > 0) {
      issues.push(
        `Withholding shortfall of ₪${shortfall} (${applicableRatePct}% required = ₪${requiredWithholding}, withheld = ₪${actualWithheld}); exposes payment to ITO §32A expense disallowance.`,
      );
    }

    rows.push({
      paymentId: p.id,
      vendorId: p.vendorId,
      vendorName,
      date: p.date,
      grossAmount: r2(p.grossAmount),
      withholdingBase,
      withholdingCertStatus,
      bookkeepingCertStatus: bkStatus,
      vatIdValid,
      applicableRatePct,
      requiredWithholding,
      actualWithheld,
      shortfall,
      overWithheld,
      expenseDisallowanceRisk32A,
      issues,
    });
  }

  const totalGrossPaid = r2(rows.reduce((s, r) => s + r.grossAmount, 0));
  const totalRequiredWithholding = r2(rows.reduce((s, r) => s + r.requiredWithholding, 0));
  const totalActualWithheld = r2(rows.reduce((s, r) => s + r.actualWithheld, 0));
  const totalShortfall = r2(rows.reduce((s, r) => s + r.shortfall, 0));
  const form856Required =
    totalActualWithheld > 0 || (payerSubject && (totalRequiredWithholding > 0 || (rows.length > 0 && opts.payerSubjectToWithholdingOrder === true)));

  return {
    statute: WITHHOLDING_STATUTE,
    form856Url: FORM_856_URL,
    payerSubjectToWithholdingOrder: payerSubject,
    payments: rows,
    totalGrossPaid,
    totalRequiredWithholding,
    totalActualWithheld,
    totalShortfall,
    form856Required: totalActualWithheld > 0 || totalRequiredWithholding > 0 || (opts.payerSubjectToWithholdingOrder === true && rows.length > 0),
    hasSection32ADisallowanceRisk: totalShortfall > 0,
    vendorsMissingOrExpiredCerts: [...badVendors],
  };
}
