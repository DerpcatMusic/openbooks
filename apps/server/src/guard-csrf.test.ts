import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { foreign, guardRequest } from "./guard.ts";
import { http, type Running, startTs, testBooks } from "./testing.ts";

describe("guardRequest() & foreign() unit hardening", () => {
  test("rejects Sec-Fetch-Site: cross-site even when Origin is local, null, or omitted", () => {
    expect(
      foreign(
        new Headers({
          host: "127.0.0.1:8765",
          "sec-fetch-site": "cross-site",
        }),
      ),
    ).toBe(true);
    expect(
      foreign(
        new Headers({
          host: "127.0.0.1:8765",
          origin: "null",
          "sec-fetch-site": "cross-site",
        }),
        { method: "POST" },
      ),
    ).toBe(true);
    expect(
      foreign(
        new Headers({
          host: "localhost:8765",
          origin: "http://localhost:8765",
          "sec-fetch-site": "CROSS-SITE",
        }),
        { method: "POST" },
      ),
    ).toBe(true);
  });

  test("allows Sec-Fetch-Site: same-origin, same-site, and none with local Host/Origin", () => {
    for (const site of ["same-origin", "same-site", "none"]) {
      expect(
        foreign(
          new Headers({
            host: "127.0.0.1:8765",
            origin: "http://127.0.0.1:8765",
            "sec-fetch-site": site,
          }),
          { method: "POST" },
        ),
      ).toBe(false);
    }
    // Unknown / malformed Sec-Fetch-Site is rejected
    expect(
      foreign(
        new Headers({
          host: "127.0.0.1:8765",
          "sec-fetch-site": "invalid-site",
        }),
      ),
    ).toBe(true);
  });

  test("rejects Origin: null on mutating POST, PUT, DELETE requests and non-HTTP origins", () => {
    for (const method of ["POST", "PUT", "DELETE", "GET"]) {
      expect(guardRequest(new Headers({ host: "127.0.0.1:8765", origin: "null" }), { method })).toEqual({ ok: false, status: 403, reason: "csrf" });
    }
    expect(foreign(new Headers({ host: "127.0.0.1:8765", origin: "file://localhost" }), { method: "POST" })).toBe(true);
    expect(foreign(new Headers({ host: "127.0.0.1:8765", origin: "data:text/html,<h1>csrf</h1>" }), { method: "POST" })).toBe(true);
    expect(foreign(new Headers({ host: "127.0.0.1:8765", referer: "https://attacker.example/form.html" }), { method: "POST" })).toBe(true);
  });

  test("allows CLI / test fetch() omitting Origin and Sec-Fetch-Site unless OPENBOOKS_API_TOKEN is set", () => {
    expect(foreign(new Headers({ host: "127.0.0.1:8765" }), { method: "POST", apiToken: "" })).toBe(false);

    expect(guardRequest(new Headers({ host: "127.0.0.1:8765" }), { method: "POST", apiToken: "sec-token-123" })).toEqual({
      ok: false,
      status: 401,
      reason: "token",
    });
    expect(
      guardRequest(new Headers({ host: "127.0.0.1:8765", authorization: "Bearer wrong-token" }), {
        method: "POST",
        apiToken: "sec-token-123",
      }),
    ).toEqual({
      ok: false,
      status: 401,
      reason: "token",
    });
    expect(
      guardRequest(new Headers({ host: "127.0.0.1:8765", authorization: "Bearer sec-token-123" }), {
        method: "POST",
        apiToken: "sec-token-123",
      }),
    ).toEqual({ ok: true });
  });
});

describe("HTTP server CSRF, DNS-rebinding, response headers & OPENBOOKS_API_TOKEN integration", () => {
  let home: string, clean: () => void, srv: Running, tokenSrv: Running;
  const API_TOKEN = "ob-live-token-9f8e7d6c5b4a";

  beforeAll(async () => {
    [home, clean] = testBooks();
    srv = await startTs(home);
    tokenSrv = await startTs(home, { OPENBOOKS_API_TOKEN: API_TOKEN });
  }, 30_000);

  afterAll(() => {
    srv?.stop();
    tokenSrv?.stop();
    clean?.();
  });

  test("sets X-Content-Type-Options, X-Frame-Options, and Referrer-Policy on all responses", async () => {
    const okRes = await http(srv.port, "GET", "/api/state?e=acme");
    expect(okRes.status).toBe(200);
    expect(okRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(okRes.headers["x-frame-options"]).toBe("DENY");
    expect(okRes.headers["referrer-policy"]).toBe("no-referrer");

    const htmlRes = await http(srv.port, "GET", "/");
    expect(htmlRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(htmlRes.headers["x-frame-options"]).toBe("DENY");
    expect(htmlRes.headers["referrer-policy"]).toBe("no-referrer");

    const blockedRes = await http(srv.port, "POST", "/api/doc?e=acme", { name: "notes", value: "x" }, { "Sec-Fetch-Site": "cross-site" });
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(blockedRes.headers["x-frame-options"]).toBe("DENY");
    expect(blockedRes.headers["referrer-policy"]).toBe("no-referrer");
  });

  test("blocks cross-site form POSTs (text/plain, Sec-Fetch-Site: cross-site) and sandboxed iframe Origin: null mutations", async () => {
    const formPost = await http(srv.port, "POST", "/api/doc?e=acme", Buffer.from('{"name":"csrf","value":true}'), {
      "Content-Type": "text/plain",
      "Sec-Fetch-Site": "cross-site",
    });
    expect(formPost.status).toBe(403);

    for (const method of ["POST", "PUT", "DELETE"]) {
      const nullOrigin = await http(srv.port, method, "/api/doc?e=acme", { name: "csrf", value: 1 }, { Origin: "null" });
      expect(nullOrigin.status).toBe(403);
    }

    const mcpCrossSite = await http(
      srv.port,
      "POST",
      "/mcp",
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { "Content-Type": "application/json", "Sec-Fetch-Site": "cross-site" },
    );
    expect(mcpCrossSite.status).toBe(403);

    const dnsRebind = await http(srv.port, "GET", "/api/state?e=acme", undefined, { Host: "attacker-rebind.example:80" });
    expect(dnsRebind.status).toBe(403);
  });

  test("enforces Authorization: Bearer <OPENBOOKS_API_TOKEN> when OPENBOOKS_API_TOKEN is configured", async () => {
    const noAuth = await http(tokenSrv.port, "GET", "/api/state?e=acme");
    expect(noAuth.status).toBe(401);
    expect(noAuth.headers["www-authenticate"]).toBe("Bearer");

    const badAuth = await http(tokenSrv.port, "POST", "/api/doc?e=acme", { name: "x", value: 1 }, { Authorization: "Bearer wrong" });
    expect(badAuth.status).toBe(401);

    const mcpNoAuth = await http(tokenSrv.port, "POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { "Content-Type": "application/json" });
    expect(mcpNoAuth.status).toBe(401);

    const validAuth = await http(tokenSrv.port, "GET", "/api/state?e=acme", undefined, { Authorization: `Bearer ${API_TOKEN}` });
    expect(validAuth.status).toBe(200);
    expect((validAuth.json() as { entity: { id: string } }).entity.id).toBe("acme");
  });
});
