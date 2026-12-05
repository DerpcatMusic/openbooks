// Interactive Brokers (IBKR) Flex Web Service v3 XML Reader & US-Situs Estate Tax Auditor.
// Official IBKR Flex v3 endpoints:
//   1. SendRequest:  https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/SendRequest?t=<token>&q=<queryId>&v=3
//   2. GetStatement: https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement?q=<referenceCode>&t=<token>&v=3
import type { StatementRow } from "@openbooks/schema";

export interface IbkrPosition {
  symbol: string;
  isin: string;
  currency: string;
  assetCategory: string;
  positionValueUsd: number;
  isUsSitusRisk: boolean;
}

export interface IbkrFlexResult {
  rows: StatementRow[];
  positions: IbkrPosition[];
  totalUsSitusUsd: number;
  estateTaxCliffAlert: boolean;
}

const attr = (tag: string, name: string): string => {
  const m = new RegExp(`\\b${name}="([^"]*)"`, "i").exec(tag);
  return m ? m[1]!.trim() : "";
};

const normFlexDate = (raw: string): string => {
  const s = raw.replace(/[^0-9]/g, "");
  if (s.length >= 8) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return "2026-01-01";
};

/** Parse IBKR Flex v3 XML (`FlexQueryResponse`) into OpenBooks `StatementRow`s + US-situs OpenPositions audit. */
export function parseIbkrFlexXml(xml: string, fileName = "ibkr-flex.xml"): IbkrFlexResult {
  const rows: StatementRow[] = [];
  const positions: IbkrPosition[] = [];

  const cashRe = /<CashTransaction\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = cashRe.exec(xml)) !== null) {
    const tag = m[0];
    const amt = Number(attr(tag, "amount"));
    if (!Number.isFinite(amt) || amt === 0) continue;
    idx++;
    const date = normFlexDate(attr(tag, "dateTime") || attr(tag, "reportDate") || attr(tag, "settleDate"));
    const cur = (attr(tag, "currency") || "USD").toUpperCase();
    const txType = attr(tag, "type") || "Cash";
    const desc = attr(tag, "description") || `IBKR ${txType}`;
    const symbol = attr(tag, "symbol");
    const txId = attr(tag, "transactionID") || `ibkr-cash-${idx}`;
    const isWht = /withholding/i.test(txType);
    const isDiv = /dividend/i.test(txType);
    const isInt = /interest/i.test(txType);
    rows.push({
      date,
      amount: Math.round(amt * 100) / 100,
      desc,
      memo: [symbol ? `symbol=${symbol}` : "", `ibkr_type=${txType}`, isWht ? "[1042-S_wht]" : ""].filter(Boolean).join(" "),
      mcat: isWht ? "Taxes" : isDiv ? "Dividends" : isInt ? "Interest" : "Transfer",
      kind: isWht ? "withholding_tax" : isDiv ? "dividend" : isInt ? "interest" : "transfer",
      currency: cur,
      source: "ibkr-flex",
      account: `IBKR ${cur}`,
      file: fileName,
      page: idx,
      key: txId,
    });
  }

  const posRe = /<OpenPosition\b[^>]*>/gi;
  let totalUsSitusUsd = 0;
  while ((m = posRe.exec(xml)) !== null) {
    const tag = m[0];
    const symbol = attr(tag, "symbol");
    const isin = attr(tag, "isin").toUpperCase();
    const cur = (attr(tag, "currency") || "USD").toUpperCase();
    const cat = (attr(tag, "assetCategory") || "STK").toUpperCase();
    const valUsd = Number(attr(tag, "positionValueInBase") || attr(tag, "positionValue") || 0);
    if (!symbol || !Number.isFinite(valUsd) || valUsd <= 0) continue;
    const isUsSitusRisk = isin.startsWith("US") && cat !== "BILL" && cat !== "BOND";
    if (isUsSitusRisk) totalUsSitusUsd += valUsd;
    positions.push({
      symbol,
      isin,
      currency: cur,
      assetCategory: cat,
      positionValueUsd: Math.round(valUsd * 100) / 100,
      isUsSitusRisk,
    });
  }

  return {
    rows,
    positions,
    totalUsSitusUsd: Math.round(totalUsSitusUsd * 100) / 100,
    estateTaxCliffAlert: totalUsSitusUsd > 60_000,
  };
}
