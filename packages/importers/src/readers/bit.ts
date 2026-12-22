// bit CSV export (= books.py bit): money received from other people.
import type { StatementRow } from "@openbooks/schema";
import { pyCsv as csvPyCsv } from "./csv.ts";
import { num, pyStrip, utf8, type ReaderFile, type ReaderOut } from "./onezero.ts";

/** Python csv.reader (excel dialect, strict=False) over text with universal newlines (`\r\n` and `\r` become `\n`). */
export const pyCsv = (text: string, delim = ","): string[][] => Array.from(csvPyCsv(text.replace(/\r\n?/g, "\n"), delim));

/** Money received from other people; transfers from yourself (named `bitName` in the profile) are skipped. */
export function bitCsv(file: ReaderFile, ctx: { profile: { bitName?: string } }): ReaderOut {
  const owner = ctx.profile.bitName ?? "",
    rows: StatementRow[] = [];
  pyCsv(utf8(file.bytes, true)).forEach((raw, i) => {
    const r = raw.map(pyStrip);
    if (r.length >= 8 && r[0] === "Done" && r[5] === "Credit" && r[3] && r[6] !== owner) {
      const p = r[7]!.split(".");
      if (p.length !== 3) throw new Error(`bad bit date ${r[7]}`);
      const [d, m, y] = p;
      rows.push({
        date: `20${y}-${m}-${d}`,
        amount: num(r[3]),
        desc: `bit: ${r[6]} ${r[1]}`,
        source: "bit",
        account: "bit",
        who: r[6]!,
        file: file.name,
        page: i + 1,
        key: r[1]!,
      });
    }
  });
  if (!rows.length) throw new Error("not a bit export");
  return { rows, checks: [] };
}
