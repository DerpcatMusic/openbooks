import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { fetchBoiRates } from "./boi.ts";

// The shape the live API answers (recorded 2026-11-18), one quoted COMMENTS cell added
const CSV = `SERIES_CODE,FREQ,BASE_CURRENCY,COUNTER_CURRENCY,UNIT_MEASURE,DATA_TYPE,DATA_SOURCE,TIME_COLLECT,CONF_STATUS,PUB_WEBSITE,UNIT_MULT,COMMENTS,TIME_PERIOD,OBS_VALUE,RELEASE_STATUS
RER_USD_ILS,D,USD,ILS,ILS,OF00,BOI_MRKT,V,F,Y,0,,2025-01-02,3.65,YP
RER_USD_ILS,D,USD,ILS,ILS,OF00,BOI_MRKT,V,F,Y,0,"a, b",2025-01-03,3.656,YP
`;
const GENERIC_XML = `<message:GenericData>
  <generic:Series>
    <generic:Attributes><generic:Value id="UNIT_MULT" value="2"/></generic:Attributes>
    <generic:Obs><generic:ObsDimension value="2025-02-10"/><generic:ObsValue value="2.4500"/></generic:Obs>
  </generic:Series>
</message:GenericData>`;
const EUR_EMPTY = "";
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
    else if (req.url!.includes("RER_EUR_ILS")) res.end(EUR_EMPTY);
    else if (req.url!.includes("RER_GBP_ILS")) {
      // Simulate SDMX server rejecting format=csv with 406 and serving XML on fallback
      if (req.url!.includes("format=csv")) res.writeHead(406).end("Not Acceptable");
      else res.setHeader("Content-Type", "application/xml").end(GBP_XML);
    } else if (req.url!.includes("RER_CHF_ILS")) {
      res.setHeader("Content-Type", "application/xml").end(GENERIC_XML);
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

test("fetches CSV rates with clean User-Agent, divides per-100 quotes, and handles empty/unknown/ILS", async () => {
  expect(await fetchBoiRates("USD", "2025-01-01", "2025-01-10")).toEqual({ "2025-01-02": 3.65, "2025-01-03": 3.656 });
  expect(asked.at(-1)).toBe("/EXR/RER_USD_ILS?startperiod=2025-01-01&endperiod=2025-01-10&format=csv");
  expect(userAgents.at(-1)).toBe("OpenBooks/1.0 (+https://openbooks.dev; Bank-of-Israel-SDMX-Client)");
  expect(await fetchBoiRates("JPY", "2025-01-01", "2025-01-10")).toEqual({ "2025-01-02": 0.023232 });
  expect(await fetchBoiRates("EUR", "2025-01-01", "2025-01-10")).toEqual({});
  expect(await fetchBoiRates("XYZ", "2025-01-01", "2025-01-10")).toEqual({});
  const n = asked.length;
  expect(await fetchBoiRates("ILS", "2025-01-01", "2025-01-10")).toEqual({});
  expect(asked.length).toBe(n);
});

test("falls back to SDMX-ML XML (StructureSpecific & GenericData)", async () => {
  expect(await fetchBoiRates("GBP", "2025-01-01", "2025-01-06")).toEqual({ "2025-01-02": 4.562, "2025-01-03": 4.571 });
  expect(await fetchBoiRates("CHF", "2025-02-01", "2025-02-20")).toEqual({ "2025-02-10": 0.0245 });
});

test("offline throws (the caller falls back to its cache)", async () => {
  process.env.OPENBOOKS_BOI_API = "http://127.0.0.1:9/EXR";
  await expect(fetchBoiRates("USD", "2025-01-01", "2025-01-02", 2000)).rejects.toThrow();
  process.env.OPENBOOKS_BOI_API = `http://127.0.0.1:${(srv.address() as { port: number }).port}/EXR`;
});
