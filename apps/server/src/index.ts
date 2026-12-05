// The local server (Bun.serve on 127.0.0.1): /api/*, /api/events (SSE), /files, the built web app; /mcp in phase 4.
export { embeddedStatic, startServer, type ServerOptions } from "./server.ts";
export { foreign, guardRequest, SECURITY_HEADERS, withSecurityHeaders, type GuardOptions, type GuardVerdict } from "./guard.ts";
export * from "./fax.ts";
export { buildClosePackage, buildPack, merge } from "./pack.ts";
export * from "./bundle.ts";
export * from "./services.ts";
