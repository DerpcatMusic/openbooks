import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { http, type Running, startTs, testBooks } from "./testing.ts";

type J = Record<string, any>;

const hasSqlite3 = (() => {
  try {
    execSync("sqlite3 -version", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

async function makeTestPdf(pages = 3): Promise<{ bytes: Uint8Array; b64: string; sha256: string }> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`Form 5472 + Pro Forma 1120 — Page ${i + 1} of ${pages}`, { x: 50, y: 720, size: 12 });
  }
  const bytes = await doc.save();
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { bytes, b64: Buffer.from(bytes).toString("base64"), sha256 };
}

describe("IRS Form 5472 / 7004 Fax Dispatch & Immutable Receipt Ledger", () => {
  let home: string, clean: () => void, srv: Running;
  let srfaxServer: Server, sinchServer: Server;
  const srfaxCalls: J[] = [];
  const sinchCalls: { method: string; url: string; auth: string; bodyLen: number }[] = [];
  let srfaxPollCount = 0;
  let duringPoll: (() => Promise<unknown>) | null = null;
  let sinchPollCount = 0;

  const SRFAX_PWD = "srfax-super-secret-pwd-999";
  const SINCH_SECRET = "sinch-ultra-secret-key-888";

  beforeAll(async () => {
    [home, clean] = testBooks();

    srfaxServer = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw || "{}") as J;
        srfaxCalls.push(body);
        if (body.access_pwd === "trigger-auth-error") {
          res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ Status: "Failed", Result: `Bad password ${body.access_pwd}` }));
          return;
        }
        if (body.action === "Queue_Fax") {
          res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ Status: "Success", Result: "987654321" }));
          return;
        }
        if (body.action === "Get_FaxStatus") {
          srfaxPollCount++;
          const reply = duringPoll;
          duringPoll = null;
          const sent = srfaxPollCount >= 2;
          void Promise.resolve(reply?.()).then(() =>
            res.writeHead(200, { "Content-Type": "application/json" }).end(
              JSON.stringify({
                Status: "Success",
                Result: {
                  FileName: "20260415|987654321",
                  SentStatus: sent ? "Sent" : "In Progress",
                  RemoteCSID: sent ? "IRS OGDEN 8558877737" : "",
                  Pages: "3",
                  EpochTime: 1776254400,
                },
              }),
            ),
          );
          return;
        }
        res.writeHead(400).end(JSON.stringify({ Status: "Failed", Result: "Unknown action" }));
      });
    });
    await new Promise<void>((ok) => srfaxServer.listen(0, "127.0.0.1", ok));

    sinchServer = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const buf = Buffer.concat(chunks);
        sinchCalls.push({
          method: req.method ?? "GET",
          url: req.url ?? "",
          auth: String(req.headers.authorization ?? ""),
          bodyLen: buf.length,
        });
        if (req.method === "POST" && req.url === "/v3/projects/proj-irs-1/faxes") {
          const bodyStr = buf.toString("latin1");
          if (!bodyStr.includes("%PDF-")) {
            res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ message: "Missing PDF" }));
            return;
          }
          res.writeHead(201, { "Content-Type": "application/json" }).end(
            JSON.stringify({
              id: "sinch_fax_01JXYZ",
              status: "QUEUED",
              to: "+18558877737",
              numberOfPages: 4,
            }),
          );
          return;
        }
        if (req.method === "GET" && req.url === "/v3/projects/proj-irs-1/faxes/sinch_fax_01JXYZ") {
          sinchPollCount++;
          res.writeHead(200, { "Content-Type": "application/json" }).end(
            JSON.stringify({
              id: "sinch_fax_01JXYZ",
              status: sinchPollCount >= 1 ? "COMPLETED" : "IN_PROGRESS",
              remoteCsid: "IRS-5472-UNIT",
              completedTime: "2026-04-10T16:20:00.000Z",
              numberOfPages: 4,
            }),
          );
          return;
        }
        res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ message: "Not found" }));
      });
    });
    await new Promise<void>((ok) => sinchServer.listen(0, "127.0.0.1", ok));

    srv = await startTs(home, {
      OPENBOOKS_SRFAX_API: `http://127.0.0.1:${(srfaxServer.address() as { port: number }).port}/SRF_SecWebSvc.php`,
      OPENBOOKS_SINCH_API: `http://127.0.0.1:${(sinchServer.address() as { port: number }).port}`,
    });
  }, 30_000);

  afterAll(() => {
    srv?.stop();
    srfaxServer?.close();
    sinchServer?.close();
    clean?.();
  });

  test("hard guardrails: rejects missing confirm, non-PDF bytes, empty bytes, and non-allowlisted fax numbers", async () => {
    const pdf = await makeTestPdf(2);

    // 1. Missing confirm: true
    const noConfirm = await http(srv.port, "POST", "/api/fax/send?e=acme", {
      year: 2025,
      form: "5472+1120",
      provider: "dry-run",
      pdfBase64: pdf.b64,
    });
    expect(noConfirm.status).toBe(400);
    expect((noConfirm.json() as J).error).toContain("confirm: true");

    // 2. Empty PDF
    const emptyPdf = await http(srv.port, "POST", "/api/fax/send?e=acme", {
      year: 2025,
      form: "5472+1120",
      provider: "dry-run",
      pdfBase64: "",
      confirm: true,
    });
    expect(emptyPdf.status).toBe(400);

    // 3. Non-%PDF- header
    const badPdf = await http(srv.port, "POST", "/api/fax/send?e=acme", {
      year: 2025,
      form: "5472+1120",
      provider: "dry-run",
      pdfBase64: Buffer.from("HELLO NOT A PDF").toString("base64"),
      confirm: true,
    });
    expect(badPdf.status).toBe(400);
    expect((badPdf.json() as J).error).toContain("%PDF-");

    // 4. Typo in IRS fax number (855-887-7738 instead of 855-887-7737)
    const badRecipient = await http(srv.port, "POST", "/api/fax/send?e=acme", {
      year: 2025,
      form: "5472+1120",
      provider: "dry-run",
      recipient: "855-887-7738",
      pdfBase64: pdf.b64,
      confirm: true,
    });
    expect(badRecipient.status).toBe(400);
    expect((badRecipient.json() as J).error).toContain("allowlist");

    // Verify zero receipts were stored after all rejected attempts
    const list0 = (await http(srv.port, "GET", "/api/fax/receipts?e=acme")).json() as J;
    expect(list0.receipts).toEqual([]);
  });

  test("dry-run mode + allowCustomRecipient in test mode computes exact SHA-256 and pageCount", async () => {
    const pdf = await makeTestPdf(2);
    const res = await http(srv.port, "POST", "/api/fax/send?e=acme", {
      year: 2025,
      form: "7004",
      provider: "dry-run",
      recipient: "+1-800-555-0199",
      allowCustomRecipient: true,
      pdfBase64: pdf.b64,
      confirm: true,
    });
    expect(res.status).toBe(200);
    const receipt = (res.json() as J).receipt;
    expect(receipt).toMatchObject({
      entity: "acme",
      year: 2025,
      form: "7004",
      provider: "dry-run",
      recipient: "+18005550199",
      pdfSha256: pdf.sha256,
      pageCount: 2,
      status: "completed",
      remoteCsid: "DRY-RUN-IRS-OGDEN",
    });
    expect(srfaxCalls).toHaveLength(0);
    expect(sinchCalls).toHaveLength(0);
  });

  test("SRFax Queue_Fax + Get_FaxStatus lifecycle, credential scrubbing, and terminal immutability", async () => {
    const pdf = await makeTestPdf(3);

    // Save SRFax credentials via /api/fax/config
    const cfg = await http(srv.port, "POST", "/api/fax/config?e=acme", {
      provider: "srfax",
      credentials: { accessId: "123456", accessPwd: SRFAX_PWD, callerId: "3075550100", senderEmail: "tax@acme.example" },
    });
    expect(cfg.status).toBe(200);
    expect(cfg.body.toString()).not.toContain(SRFAX_PWD);

    // Send Form 5472+1120 to formatted IRS number 855-887-7737
    const sendRes = await http(srv.port, "POST", "/api/fax/send?e=acme", {
      year: 2025,
      form: "5472+1120",
      provider: "srfax",
      recipient: "855-887-7737",
      pdfBase64: pdf.b64,
      confirm: true,
    });
    expect(sendRes.status).toBe(200);
    const queued = (sendRes.json() as J).receipt;
    expect(queued).toMatchObject({
      entity: "acme",
      year: 2025,
      form: "5472+1120",
      provider: "srfax",
      providerFaxId: "987654321",
      recipient: "8558877737",
      pdfSha256: pdf.sha256,
      pageCount: 3,
      status: "queued",
      completedAt: null,
    });
    expect(srfaxCalls[0]).toMatchObject({
      action: "Queue_Fax",
      access_id: "123456",
      sToFaxNumber: "18558877737",
      sResolution: "FINE",
    });

    // Poll 1: In Progress -> "sent"
    const poll1 = (await http(srv.port, "POST", "/api/fax/status?e=acme", { id: queued.id })).json() as J;
    expect(poll1.receipt.status).toBe("sent");
    expect(poll1.receipt.completedAt).toBeNull();

    // Poll 2: Sent -> "completed" with CSID
    const poll2 = (await http(srv.port, "GET", `/api/fax/status?e=acme&id=${queued.id}`)).json() as J;
    expect(poll2.receipt).toMatchObject({
      id: queued.id,
      pdfSha256: pdf.sha256,
      status: "completed",
      remoteCsid: "IRS OGDEN 8558877737",
    });
    expect(poll2.receipt.completedAt).toBeTruthy();

    // Poll 3: Terminal receipt is sealed — does NOT hit upstream again or mutate completedAt
    const callsBefore = srfaxCalls.length;
    const poll3 = (await http(srv.port, "POST", "/api/fax/status?e=acme", { id: queued.id })).json() as J;
    expect(srfaxCalls.length).toBe(callsBefore);
    expect(poll3.receipt).toEqual(poll2.receipt);

    // Generic /api/doc cannot overwrite or delete filing_receipts
    expect((await http(srv.port, "POST", "/api/doc?e=acme", { name: "filing_receipts", value: [] })).status).toBe(400);
    expect((await http(srv.port, "POST", "/api/doc?e=acme", { name: "filing-receipts", value: [] })).status).toBe(400);

    // Upstream auth error scrubs password
    const errSend = await http(srv.port, "POST", "/api/fax/send?e=acme", {
      year: 2025,
      form: "7004",
      provider: "srfax",
      recipient: "+18558877737",
      pdfBase64: pdf.b64,
      confirm: true,
      saveCredentials: false,
      credentials: { accessId: "123456", accessPwd: "trigger-auth-error" },
    });
    expect(errSend.status).toBe(502);
    expect(errSend.body.toString()).not.toContain("trigger-auth-error");
  });

  test("Sinch Fax API v3 send + status poll, AES-256-GCM ConnectionVault sealing, and close-pack inclusion", async () => {
    const pdf = await makeTestPdf(4);

    const sendRes = await http(srv.port, "POST", "/api/fax/send", {
      entity: "acme",
      year: 2025,
      form: "5472+1120",
      provider: "sinch",
      recipient: "+1 (855) 887-7737",
      pdfBase64: pdf.b64,
      confirm: true,
      credentials: {
        projectId: "proj-irs-1",
        keyId: "key-abc-123",
        keySecret: SINCH_SECRET,
      },
    });
    expect(sendRes.status).toBe(200);
    const queued = (sendRes.json() as J).receipt;
    expect(queued).toMatchObject({
      provider: "sinch",
      providerFaxId: "sinch_fax_01JXYZ",
      recipient: "+18558877737",
      pdfSha256: pdf.sha256,
      pageCount: 4,
      status: "queued",
    });
    expect(sinchCalls[0]!.auth).toBe(`Basic ${Buffer.from(`key-abc-123:${SINCH_SECRET}`).toString("base64")}`);

    const polled = (await http(srv.port, "POST", "/api/fax/status", { entity: "acme", id: queued.id })).json() as J;
    expect(polled.receipt).toMatchObject({
      status: "completed",
      remoteCsid: "IRS-5472-UNIT",
      completedAt: "2026-04-10T16:20:00.000Z",
    });

    // Vault setup seals _fax secrets in SQLite; locking returns 423; bank connections are unpolluted
    expect((await http(srv.port, "POST", "/api/vault/setup", { passphrase: "correct horse battery" })).status).toBe(200);
    if (hasSqlite3) {
      const rows = execSync(`sqlite3 "${join(home, "books.db")}" "select value from secret where entity = '_fax'"`).toString();
      expect(rows).toContain('"sealed"');
      expect(rows).not.toContain(SRFAX_PWD);
      expect(rows).not.toContain(SINCH_SECRET);
    }
    const stateRes = (await http(srv.port, "GET", "/api/state?e=acme")).json() as J;
    expect(stateRes.connections).toEqual([]); // _fax never leaks into bank connectors

    expect((await http(srv.port, "POST", "/api/vault/lock", {})).status).toBe(200);
    expect((await http(srv.port, "GET", "/api/fax/config?e=acme")).status).toBe(423);
    expect((await http(srv.port, "POST", "/api/vault/unlock", { passphrase: "correct horse battery" })).status).toBe(200);
    const pubCfg = (await http(srv.port, "GET", "/api/fax/config?e=acme")).json() as J;
    expect(pubCfg.providers.sinch).toMatchObject({ configured: true, projectId: "proj-irs-1" });
    expect(JSON.stringify(pubCfg)).not.toContain(SINCH_SECRET);

    // Receipts endpoint & Close Pack ZIP verification
    const receiptsRes = (await http(srv.port, "GET", "/api/fax/receipts?e=acme&year=2025")).json() as J;
    expect(receiptsRes.receipts).toHaveLength(3);

    const zipRes = await http(srv.port, "GET", "/api/close-pack?e=acme&year=2025");
    expect(zipRes.status).toBe(200);
    const zipText = zipRes.body.toString("latin1");
    expect(zipText).toContain("filing-receipts-2025.json");
    expect(zipText).toContain(pdf.sha256);
    expect(zipText).toContain("IRS-5472-UNIT");
  }, 30_000);

  test("a fax sent while another one's status is being checked keeps its receipt", async () => {
    const pdf = await makeTestPdf(1);
    const send = (form: string) =>
      http(srv.port, "POST", "/api/fax/send?e=acme", {
        year: 2025,
        form,
        provider: "srfax",
        pdfBase64: pdf.b64,
        confirm: true,
        credentials: { accessId: "123456", accessPwd: SRFAX_PWD, callerId: "3075550100", senderEmail: "tax@acme.example" },
      });
    const first = ((await send("7004")).json() as J).receipt;
    let second: J = {};
    duringPoll = async () => (second = ((await send("5472+1120")).json() as J).receipt);
    expect((await http(srv.port, "POST", "/api/fax/status?e=acme", { id: first.id })).status).toBe(200);
    expect((await http(srv.port, "POST", "/api/fax/status?e=acme", { id: second.id })).status).toBe(200);
  });
});
