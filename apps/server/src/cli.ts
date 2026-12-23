// `openbooks <tool> [--name value …]`: every tool the AI has, from a terminal or a script. Same table as MCP, so a new tool is a new
// command. Prints JSON on stdout; a question that needs a yes goes to stderr with exit code 3 (answer it with --yes).
import { inputJsonSchema, NeedsConfirm, runTool, toolByName, tools, type Needs } from "@openbooks/tools";
import { Cause, Effect, Exit } from "effect";

type Prop = { type?: string | string[]; description?: string; enum?: unknown[]; anyOf?: Prop[]; allOf?: Prop[]; $ref?: string };
type Json = { properties?: Record<string, Prop>; required?: string[] };
const typeOf = (p: Prop | undefined): string =>
  !p ? "string" : typeof p.type === "string" ? p.type : ((p.anyOf ?? p.allOf ?? []).map(typeOf).find((t) => t !== "null") ?? "string");

export function help(name?: string): string {
  if (!name) {
    const width = Math.max(...tools.map((t) => t.name.length));
    const line = (t: (typeof tools)[number]) => `  ${t.name.padEnd(width)}  ${t.title.en}`;
    return [
      "openbooks                      start the app",
      "openbooks mcp                  serve these tools to an AI over MCP",
      "openbooks <tool> [--x value]   run one tool, print JSON (openbooks help <tool> for its options)",
      "",
      "Read:",
      ...tools.filter((t) => t.kind === "read").map(line),
      "",
      "Change the books (undo with undo_change):",
      ...tools.filter((t) => t.kind === "write").map(line),
    ].join("\n");
  }
  const t = toolByName(name);
  if (!t) return `No tool "${name}". See: openbooks help`;
  const s = inputJsonSchema(t) as Json;
  const opts = Object.entries(s.properties ?? {})
    .filter(([k]) => k !== "confirm")
    .map(([k, p]) =>
      `  --${k.replaceAll("_", "-")} <${p.enum ? p.enum.join("|") : typeOf(p)}>${s.required?.includes(k) ? " (required)" : ""}  ${p.description ?? ""}`.trimEnd(),
    );
  return [
    `openbooks ${t.name}: ${t.title.en}`,
    "",
    t.description,
    "",
    ...opts,
    "",
    "Lists and objects are JSON. --json '{…}' gives all options at once; --yes answers a confirmation.",
  ].join("\n");
}

/** Flags → tool arguments, typed by the tool's own schema. Throws a message on a flag it doesn't have. */
export function parseArgs(name: string, argv: readonly string[]): Record<string, unknown> {
  const t = toolByName(name);
  if (!t) throw new Error(`No tool "${name}". See: openbooks help`);
  const props = (inputJsonSchema(t) as Json).properties ?? {};
  let out: Record<string, unknown> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) throw new Error(`Expected an option like --from, got "${a}"`);
    const eq = a.indexOf("="),
      flag = a.slice(2, eq < 0 ? undefined : eq);
    if (flag === "yes") {
      if ("confirm" in props) out.confirm = true;
      continue;
    }
    const key = flag.replaceAll("-", "_"),
      type = typeOf(props[key]);
    if (flag !== "json" && !(key in props)) throw new Error(`${name} has no option --${flag}. See: openbooks help ${name}`);
    const next = argv[i + 1];
    if (type === "boolean" && eq < 0 && (next === undefined || next.startsWith("--"))) {
      out[key] = true;
      continue;
    }
    const raw = eq >= 0 ? a.slice(eq + 1) : argv[++i];
    if (raw === undefined) throw new Error(`--${flag} needs a value`);
    if (flag === "json") out = { ...out, ...(JSON.parse(raw) as Record<string, unknown>) };
    else if (type === "number" || type === "integer") out[key] = Number(raw);
    else if (type === "boolean") out[key] = raw === "true";
    else if (type === "array" || type === "object") out[key] = JSON.parse(raw);
    else out[key] = raw;
  }
  return out;
}

export async function runCli(
  argv: readonly string[],
  run: <A, E>(eff: Effect.Effect<A, E, Needs>) => Promise<Exit.Exit<A, E>>,
  print = console.log,
  warn = console.error,
): Promise<number> {
  const [name = "help", ...rest] = argv;
  if (name === "help" || name === "--help" || name === "-h" || rest.includes("--help")) {
    print(help(name.startsWith("-") || name === "help" ? rest[0] : name));
    return 0;
  }
  let args: Record<string, unknown>;
  try {
    args = parseArgs(name, rest);
  } catch (x) {
    warn((x as Error).message);
    return 2;
  }
  const exit = await run(runTool(name, args, { entity: undefined, lang: "en", via: "mcp" }));
  if (Exit.isSuccess(exit)) {
    print(JSON.stringify(exit.value, null, 2));
    return 0;
  }
  const e = Cause.squash(exit.cause);
  if (e instanceof NeedsConfirm) {
    warn(`${e.message} Run it again with --yes.`);
    return 3;
  }
  warn(e instanceof Error ? e.message || e.name : String(e));
  return 1;
}
