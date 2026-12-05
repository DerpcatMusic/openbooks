import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import {
  BOI_USER_AGENT,
  createBoiRateCache,
  fetchBoiMultiRates,
  fetchBoiRates,
  parseBoiCsv,
  parseBoiXml,
  rateDetailOnOrBefore,
  rateOnOrBefore,
} from "./boi.ts";

// The shape the live API answers (recorded 2026-11-18), one quoted COMMENTS cell added
const CSV = `SERIES_CODE,FREQ,BASE_CURRENCY,COUNTER_CURRENCY,UNIT_MEASURE,DATA_TYPE,DATA_SOURCE,TIME_COLLECT,CONF_STATUS,PUB_WEBSITE,UNIT_MULT,COMMENTS,TIME_PERIOD,OBS_VALUE,RELEASE_STATUS
RER_USD_ILS,D,USD,ILS,ILS,OF00,BOI_MRKT,V,F,Y,0,,2025-01-02,3.65,YP
RER_USD_ILS,D,USD,ILS,ILS,OF00,BOI_MRKT,V,F,Y,0,"a, b",2025-01-03,3.656,YP
`;
const EUR_CSV = `SERIES_CODE,FREQ,BASE_CURRENCY,COUNTER_CURRENCY,UNIT_MEASURE,DATA_TYPE,DATA_SOURCE,TIME_COLLECT,CONF_STATUS,PUB_WEBSITE,UNIT_MULT,COMMENTS,TIME_PERIOD,OBS_VALUE,RELEASE_STATUS
RER_EUR_ILS,D,EUR,ILS,ILS,OF00,BOI_MRKT,V,F,Y,0,,2025-01-02,3.78,YP
`;
const GBP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<message:StructureSpecificData xmlns:message="http://www.sdmx.org/resources/sdmxml/schemas/v2_1/message">
  <message:DataSet>
    <Series SERIES_CODE="RER_GBP_ILS" BASE_CURRENCY="GBP" COUNTER_CURRENCY="ILS" UNIT_MULT="0">
      <Obs TIME_PERIOD="2025-01-02" OBS_VALUE="4.562" />
      <Obs TIME_PERIOD="2025-01-03" OBS_VALUE="4.571" />
    </Series>
  </message:DataSet>
</message:StructureSpecificData>`;
const JPY = `SERIES_CODE,FREQ,BASE_CURRENCY,COUNTER_CURRENCY,UNIT_MEASURE,DATA_TYPE,DATA_SOURCE,TIME_COLLECT,CONF_STATUS,PUB_WEBSITE,UNIT_MULT,COMMENTS,TIME_PERIOD,OBS_VALUE,RELEASE_STATUS
RER_JPY_ILS,D,JPY,ILS,ILS,OF00,BOI_MRKT,V,F,Y,2,,2025-01-02,2.3232,YP
`;

let srv: Server;
const asked: string[] = [];
const userAgents: string[] = [];
beforeAll(async () => {
  srv = createServer((req, res) => {
    asked.push(req.url!);
    userAgents.push(String(req.headers["user-agent"] ?? ""));
    if (req.url!.includes("RER_USD_ILS")) res.end(CSV);
    else if (req.url!.includes("RER_EUR_ILS")) res.end(EUR_CSV);
    else if (req.url!.includes("RER_GBP_ILS")) {
      // Simulate SDMX server rejecting format=csv with 406 and serving XML on fallback
      if (req.url!.includes("format=csv")) res.writeHead(406).end("Not Acceptable");
      else res.setHeader("Content-Type", "application/xml").end(GBP_XML);
    } else if (req.url!.includes("RER_JPY_ILS")) res.end(JPY);
    else res.writeHead(404).end("NoResultsFound");
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  process.env.OPENBOOKS_BOI_API = `http://127.0.0.1:${(srv.address() as { port: number }).port}/EXR`;
});
afterAll(() => {
  delete process.env.OPENBOOKS_BOI_API;
  srv?.close();
});

test("parses the CSV: date → ILS per unit, per-100 quotes divided", () => {
  expect(parseBoiCsv(CSV)).toEqual({ "2025-01-02": 3.65, "2025-01-03": 3.656 });
  expect(parseBoiCsv(JPY)).toEqual({ "2025-01-02": 0.023232 });
  expect(parseBoiCsv("")).toEqual({});
});

test("fetches one series for the range with clean User-Agent; an unknown currency is empty, ILS needs no request", async () => {
  expect(await fetchBoiRates("USD", "2025-01-01", "2025-01-10")).toEqual({ "2025-01-02": 3.65, "2025-01-03": 3.656 });
  expect(asked.at(-1)).toBe("/EXR/RER_USD_ILS?startperiod=2025-01-01&endperiod=2025-01-10&format=csv");
  expect(userAgents.at(-1)).toBe(BOI_USER_AGENT);
  expect(await fetchBoiRates("XYZ", "2025-01-01", "2025-01-10")).toEqual({});
  const n = asked.length;
  expect(await fetchBoiRates("ILS", "2025-01-01", "2025-01-10")).toEqual({});
  expect(asked.length).toBe(n);
});

test("falls back to SDMX-ML XML (StructureSpecific & GenericData) and supports multi-currency USD/EUR/GBP caching", async () => {
  const genericXml = `<message:GenericData>
    <generic:Series>
      <generic:Attributes><generic:Value id="UNIT_MULT" value="2"/></generic:Attributes>
      <generic:Obs><generic:ObsDimension value="2025-02-10"/><generic:ObsValue value="2.4500"/></generic:Obs>
    </generic:Series>
  </message:GenericData>`;
  expect(parseBoiXml(genericXml)).toEqual({ "2025-02-10": 0.0245 });

  const multi = await fetchBoiMultiRates(["USD", "EUR", "GBP", "ILS"], "2025-01-01", "2025-01-06");
  expect(multi).toEqual({
    USD: { "2025-01-02": 3.65, "2025-01-03": 3.656 },
    EUR: { "2025-01-02": 3.78 },
    GBP: { "2025-01-02": 4.562, "2025-01-03": 4.571 },
  });

  const cache = createBoiRateCache();
  const callsBefore = asked.length;
  await cache.warm(["USD", "EUR"], "2025-01-02", "2025-01-06");
  const callsAfterWarm = asked.length;
  expect(callsAfterWarm).toBeGreaterThan(callsBefore);
  // Second warm for a sub-range hits memory cache without extra HTTP requests
  await cache.warm(["USD", "EUR"], "2025-01-03", "2025-01-05");
  expect(asked.length).toBe(callsAfterWarm);
  expect(cache.rateOnOrBefore("USD", "2025-01-04")).toBe(3.656); // Saturday -> Friday rate
  expect(Math.round((cache.convert(100, "EUR", "ILS", "2025-01-04") ?? 0) * 100) / 100).toBe(378);
});

test("rateOnOrBefore carries forward across Fri/Sat weekends and multi-day Israeli holidays up to 10 days", () => {
  const table = {
    USD: {
      // Published Thursday before an extended Rosh Hashanah / Sukkot + Shabbat holiday stretch
      "2026-09-10": 3.612,
      "2026-09-22": 3.645,
    },
    EUR: {
      "2026-09-10": 3.981,
    },
  };

  // Exact publication date
  expect(rateDetailOnOrBefore(table, "USD", "2026-09-10")).toEqual({
    rate: 3.612,
    effectiveDate: "2026-09-10",
    carriedDays: 0,
  });
  // Friday (1 day carry) and Saturday (2 days carry)
  expect(rateOnOrBefore(table, "USD", "2026-09-11")).toBe(3.612);
  expect(rateOnOrBefore(table, "USD", "2026-09-12")).toBe(3.612);
  // 9-day & 10-day multi-holiday gap still resolves cleanly (exceeds 7-day naive window, within 10-day statutory lookback!)
  expect(rateDetailOnOrBefore(table, "USD", "2026-09-20")).toEqual({
    rate: 3.612,
    effectiveDate: "2026-09-10",
    carriedDays: 10,
  });
  // 11 days without a published rate returns null rather than stale data
  expect(rateOnOrBefore(table, "USD", "2026-09-21")).toBeNull();
  // Next published business day picks up the new rate
  expect(rateOnOrBefore(table, "USD", "2026-09-22")).toBe(3.645);
  // ILS is always 1
  expect(rateOnOrBefore(table, "ILS", "2026-09-15")).toBe(1);
  // Single-currency map overload also works directly
  expect(rateOnOrBefore(table.EUR, "EUR", "2026-09-14")).toBe(3.981);
});

test("offline throws (the caller falls back to its cache)", async () => {
  process.env.OPENBOOKS_BOI_API = "http://127.0.0.1:9/EXR";
  await expect(fetchBoiRates("USD", "2025-01-01", "2025-01-02", 2000)).rejects.toThrow();
  process.env.OPENBOOKS_BOI_API = `http://127.0.0.1:${(srv.address() as { port: number }).port}/EXR`;
});
