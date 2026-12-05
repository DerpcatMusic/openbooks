import { describe, expect, it } from "vite-plus/test";
import { parseIbkrFlexXml } from "./ibkr-flex.ts";

describe("IBKR Flex Web Service v3 XML Reader", () => {
  it("parses dividends, 1042-S withholding, and flags >$60k US-situs equities while exempting IE UCITS & US T-Bills", () => {
    const xml = `<FlexQueryResponse>
      <FlexStatements><FlexStatement>
        <CashTransactions>
          <CashTransaction transactionID="9001" dateTime="20261115" currency="USD" amount="142.50" type="Dividends" symbol="VOO" description="VOO(US9229083632) Cash Dividend" />
          <CashTransaction transactionID="9002" dateTime="20261115" currency="USD" amount="-35.63" type="Withholding Tax" symbol="VOO" description="VOO US Tax 25%" />
          <CashTransaction transactionID="9003" dateTime="20261120" currency="USD" amount="64.10" type="Broker Interest Received" description="US T-Bill Discount Interest" />
        </CashTransactions>
        <OpenPositions>
          <OpenPosition symbol="SPXS" isin="IE00B3YCGJ38" currency="USD" assetCategory="STK" positionValue="120000" />
          <OpenPosition symbol="US-T 2027" isin="US912797AA11" currency="USD" assetCategory="BILL" positionValue="50000" />
          <OpenPosition symbol="VOO" isin="US9229083632" currency="USD" assetCategory="STK" positionValue="65000" />
        </OpenPositions>
      </FlexStatement></FlexStatements>
    </FlexQueryResponse>`;

    const res = parseIbkrFlexXml(xml);
    expect(res.rows).toHaveLength(3);
    expect(res.rows[1]).toMatchObject({ amount: -35.63, kind: "withholding_tax", mcat: "Taxes" });
    expect(res.positions).toHaveLength(3);
    expect(res.totalUsSitusUsd).toBe(65_000);
    expect(res.estateTaxCliffAlert).toBe(true);
  });
});
