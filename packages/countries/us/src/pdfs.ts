// The official blank IRS PDFs the web app fills (apps/web/src/routes/tax/us/*.pdf), with where each came from. Every file was downloaded
// from irs.gov on 2026-10-29; `sha256` pins the bytes so a replaced blank (new revision, shifted fields) fails the golden tests in
// forms.test.ts instead of silently landing numbers on the wrong lines. Field maps for each form: irs-forms.ts.
export interface IrsPdf {
  /** Form id used by the field maps and the web writer. */
  id: "5472" | "7004" | "1120" | "schedule-c" | "schedule-se" | "8995" | "1040-es" | "1099-nec-2025" | "1099-nec-2026";
  file: string;
  /** The tax year the blank is for (the year of the numbers it carries). */
  taxYear: number;
  /** Revision as the IRS prints it. */
  revision: string;
  url: string;
  sha256: string;
}
const pub = "https://www.irs.gov/pub/irs-pdf/";
export const IRS_PDFS: readonly IrsPdf[] = [
  {
    id: "5472",
    file: "f5472.pdf",
    taxYear: 0,
    revision: "Rev. December 2023",
    url: `${pub}f5472.pdf`,
    sha256: "7ac5b2c3ea1c1184cde04f52b6f2faa88d30124d8617beda350da1be5e0c2c1d",
  },
  {
    id: "7004",
    file: "f7004.pdf",
    taxYear: 0,
    revision: "Rev. December 2025",
    url: `${pub}f7004.pdf`,
    sha256: "9fc3dbf661741266974b29444c5649993d0105531b56fe34b5dc14c37a89f932",
  },
  {
    id: "1120",
    file: "f1120.pdf",
    taxYear: 2025,
    revision: "2025",
    url: `${pub}f1120.pdf`,
    sha256: "016c7fb4042a565c23a98014b17019af7ddc89e3260dd3f926b84d6688b7be6e",
  },
  {
    id: "schedule-c",
    file: "f1040sc.pdf",
    taxYear: 2025,
    revision: "2025",
    url: `${pub}f1040sc.pdf`,
    sha256: "ddf401dbe060467d39f90ad2abf645df1de31512821a150dc68a3882bbf19716",
  },
  {
    id: "schedule-se",
    file: "f1040sse.pdf",
    taxYear: 2025,
    revision: "2025",
    url: `${pub}f1040sse.pdf`,
    sha256: "05bc2b3e1dfca65d8c6fc6d652af4fa3736e953c6575d6e9f82590484677d347",
  },
  {
    id: "8995",
    file: "f8995.pdf",
    taxYear: 2025,
    revision: "2025",
    url: `${pub}f8995.pdf`,
    sha256: "55380ad230303e1586ce97f0f224265b8337ad18c9204f0fb7325e95a76b5cde",
  },
  {
    id: "1040-es",
    file: "f1040es.pdf",
    taxYear: 2026,
    revision: "2026",
    url: `${pub}f1040es.pdf`,
    sha256: "396ffad25baa737b33a67d27624f7444be3ac4e7245d287aebe5f89864f90b54",
  },
  {
    id: "1099-nec-2025",
    file: "f1099nec-2025.pdf",
    taxYear: 2025,
    revision: "Rev. April 2025",
    url: "https://www.irs.gov/pub/irs-prior/f1099nec--2025.pdf",
    sha256: "7cf3272e27de046a92346375601f3211b711a9c800f9185034dd70badcab0abe",
  },
  {
    id: "1099-nec-2026",
    file: "f1099nec-2026.pdf",
    taxYear: 2026,
    revision: "Rev. December 2026",
    url: `${pub}f1099nec.pdf`,
    sha256: "68a8f00078be6dd6a4912cc4209df317b31840d5fe19560222d39df9f2f7ff49",
  },
];

export type YearScopedIrsForm = "schedule-c" | "schedule-se" | "8995" | "1040-es" | "1099-nec" | "1120";

/**
 * The exact-year blank for a form and tax year, or undefined while the IRS has not published that year's form (Schedule C 2026 comes out around December).
 * The 1120 (pro forma or real) is per tax year; the 5472 blank is revision-dated (Rev. December 2023) and serves every year.
 */
export const pdfFor = (form: YearScopedIrsForm, year: number): IrsPdf | undefined =>
  IRS_PDFS.find((p) => (form === "1099-nec" ? p.id === `1099-nec-${year}` : p.id === form && p.taxYear === year));

export interface BlankResolution {
  pdf: IrsPdf;
  /** True when using the most recent prior-year Form 1120 blank as a pro-forma cover page for a foreign-owned U.S. DE. */
  proFormaPriorYear: boolean;
  /** Clear banner note stamped/displayed when IRS has not yet published `year`'s Form 1120 blank. */
  revisionBanner?: string;
}

/**
 * Resolve the IRS PDF blank for `form` and `year`.
 * For a foreign-owned U.S. DE filing a pro-forma Form 1120 (`allowPriorProForma: true`), only Name, Address, EIN (Item B),
 * and Item E are completed with `"Foreign-owned U.S. DE"` stamped across the top (Treas. Reg. §1.6038A-2(d)); when the IRS
 * has not yet published `year`'s Form 1120 blank (e.g., TY 2026), falls back cleanly to the latest prior Form 1120 blank
 * with an explicit tax-year banner note. Never falls back for a C-corporation or for years older than the earliest bundled blank.
 */
export function blankFor(form: YearScopedIrsForm, year: number, opts?: { allowPriorProForma?: boolean }): BlankResolution | undefined {
  const exact = pdfFor(form, year);
  if (exact) return { pdf: exact, proFormaPriorYear: false };
  if (form === "1120" && opts?.allowPriorProForma) {
    const prior = [...IRS_PDFS].filter((p) => p.id === "1120" && p.taxYear > 0 && p.taxYear < year).sort((a, b) => b.taxYear - a.taxYear)[0];
    if (prior) {
      return {
        pdf: prior,
        proFormaPriorYear: true,
        revisionBanner: `Tax Year ${year} Pro Forma (rendered on ${prior.revision} IRS Form 1120 blank pending ${year} IRS release; tax period explicitly stated)`,
      };
    }
  }
  return undefined;
}
