<div align="center">
  <img src="apps/web/static/icon.svg" alt="OpenBooks" width="76" height="76">
  <h1>OpenBooks</h1>
  <p><strong>Local-first bookkeeping, invoices, and tax forms that stay on your computer.</strong><br>
  For freelancers, Israeli Osek, and US LLCs — 1 encrypted SQLite file, 28 MCP tools, zero cloud, zero subscription.</p>

  <p>
    <a href="https://derpcatmusic.github.io/openbooks/"><img src="https://img.shields.io/badge/Live_Demo-Try_in_Browser-5681ff?style=flat-square&colorA=1b1b1b" alt="Live Demo"></a>
    <a href="https://github.com/DerpcatMusic/openbooks/stargazers"><img src="https://img.shields.io/github/stars/DerpcatMusic/openbooks?style=flat-square&colorA=1b1b1b&colorB=5681ff" alt="GitHub stars"></a>
    <a href="https://github.com/DerpcatMusic/openbooks/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/DerpcatMusic/openbooks/ci.yml?branch=main&style=flat-square&colorA=1b1b1b&label=CI" alt="CI"></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/DerpcatMusic/openbooks?style=flat-square&colorA=1b1b1b&colorB=5681ff" alt="AGPL-3.0 license"></a>
    <a href="https://discord.gg/7hpCbGasQa"><img src="https://img.shields.io/badge/Discord-Matari_Audio-5681ff?style=flat-square&colorA=1b1b1b&logo=discord&logoColor=white" alt="Discord"></a>
  </p>

  <p>
    <a href="https://derpcatmusic.github.io/openbooks/"><img src="assets/btn-demo-flat.svg" alt="Try Live Demo" height="42"></a>&nbsp;
    <a href="https://www.patreon.com/derpcatmusic"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/btn-patreon-dark.svg"><img src="assets/btn-patreon-light.svg" alt="Patreon" height="42"></picture></a>
  </p>

  <p><strong>28 MCP tools</strong> · <strong>US LLC &amp; Israeli Osek</strong> · <strong>1 SQLite file</strong> · <strong>AES-256-GCM</strong> · <strong>0 cloud</strong></p>

  <a href="https://derpcatmusic.github.io/openbooks/"><img src="assets/demo.webp" alt="OpenBooks live walkthrough: Home, Transactions, Invoices, Reports, and Taxes" width="100%"></a>
</div>

### Inside OpenBooks

<table>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="site/img/home-dark.webp"><img src="site/img/home-light.webp" alt="Home overview" width="100%"></picture><br>
<strong>Overview</strong> — Cash, revenue, expenses, and live account breakdowns.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="site/img/transactions-dark.webp"><img src="site/img/transactions-light.webp" alt="Transactions ledger" width="100%"></picture><br>
<strong>Transactions</strong> — Double-entry ledger, bank imports, and auto-classification rules.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="site/img/invoices-dark.webp"><img src="site/img/invoices-light.webp" alt="Invoices" width="100%"></picture><br>
<strong>Invoices</strong> — Multi-currency PDF invoices, bills, and aging tracking.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="site/img/taxximizer-dark.webp"><img src="site/img/taxximizer-light.webp" alt="Taxximizer and tax planner" width="100%"></picture><br>
<strong>Taxximizer &amp; Filings</strong> — US Schedule C / 1040-ES / 5472 and Israeli Form 1301 in Hebrew.
</td>
</tr>
</table>

<details>
<summary><strong>More screens — Reports &amp; Israeli Form 1301</strong></summary>
<table>
<tr>
<td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="site/img/reports-dark.webp"><img src="site/img/reports-light.webp" alt="Financial reports" width="100%"></picture></td>
<td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="site/img/tax-il-dark.webp"><img src="site/img/tax-il-light.webp" alt="Form 1301 in Hebrew" width="100%"></picture></td>
</tr>
</table>
</details>

## Quick start

```bash
./openbooks              # download from Releases → http://127.0.0.1:8765
```

From source, with [Bun](https://bun.sh):

```bash
bun install && (cd apps/web && bunx vp build)
bun apps/server/src/main.ts
OPENBOOKS_HOME=examples/showcase bun apps/server/src/main.ts   # with the demo's sample books
```

As an app with its own window and icon, always on the latest `main`:

```bash
scripts/app.sh             # update, rebuild if needed, (re)start the server, open an app window
scripts/app.sh --install   # Linux: add OpenBooks to your app menu / dock (it runs the line above)
scripts/app.sh --stop      # stop the server
```

<details>
<summary><strong>Why OpenBooks — bank sync, rules, invoices, reports, US &amp; Israel tax, Taxximizer</strong></summary>

|  |  |
|---|---|
| **Bank sync** | Mercury API, Plaid with your own keys (US, Canada, UK, EU), Israeli banks and cards (Hapoalim, Leumi, Discount, Max, Cal, One Zero…), bit, any bank's CSV |
| **Transactions** | Filter by account, tag, method, review state or text. Bulk edit, split one payment across several ledger accounts, mark reviewed |
| **Rules & review** | "If / then" rules classify once and stick, and can add tags. A keyboard-first queue clears the rest |
| **Tags & smart tax tags** | Tag groups (one tag per group), colours, and tags that carry a tax meaning: 50% meals, a trip with a companion, a business-use share |
| **Invoices, bills, vendors** | US invoices, Israeli חשבון עסקה / קבלה / חשבונית מס, customers and vendors. Payments match in full or in part, including the bills you owe |
| **Reports** | P&L, balance sheet (US books), cash flow and cash flow analysis, general ledger, AR and AP aging. Cash basis; monthly, quarterly or total, vs last year, CSV |
| **Books** | Editable chart of accounts, journal entries (paste from a spreadsheet), monthly reconciliation against the statement, a close date that locks finished periods |
| **Tax** | 🇮🇱 Form 1301 over the official form, proof pack, osek zair planner · 🇺🇸 Form 5472 + pro forma 1120 |
| **Taxximizer** | Compare business structures, then see what your receipts are worth: sourced Israeli and US deduction rules per expense, caps, missing receipts, and "tag these" suggestions you apply in one click |
| **⌘K + AI** | Jump anywhere, run actions, ask your books with your own key or a local model |
| **MCP** | Claude and other MCP clients read your books and propose changes you approve |
| **Private** | One SQLite file. Secrets sealed with AES-256-GCM. Listens on 127.0.0.1 only |

English and Hebrew (RTL), light and dark, and a privacy mode that scrambles every number for screen-shares. Israeli bank sync needs Chrome or Chromium installed.

The deduction rules are researched and cite their sources, and each says how firm it is (statute, regulation, practice). They are a guide for your bookkeeping, not a tax position: the US side covers per-expense rules, not self-employment tax, QBI or state tax.

</details>

<details>
<summary><strong>Screens — Reports, Invoices, Taxximizer, Form 1301</strong></summary>

<table>
<tr>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="site/img/reports-dark.webp"><img alt="Reports" src="site/img/reports-light.webp"></picture></td>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="site/img/invoices-dark.webp"><img alt="Invoices" src="site/img/invoices-light.webp"></picture></td>
</tr>
<tr>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="site/img/taxximizer-dark.webp"><img alt="Taxximizer" src="site/img/taxximizer-light.webp"></picture></td>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="site/img/tax-il-dark.webp"><img alt="Form 1301 in Hebrew" src="site/img/tax-il-light.webp"></picture></td>
</tr>
</table>

</details>

<details>
<summary><strong>Use it from Claude — 28 MCP tools</strong></summary>

```bash
claude mcp add openbooks -- /path/to/openbooks mcp
```

Reads run on their own; anything that changes the books waits for your approval. 28 tools, among them:

- **Read:** `list_transactions`, `profit_and_loss`, `balances`, `list_invoices`, `list_bills`, `aging_report` (AR or AP by due date), `deduction_summary` (what the rules let you deduct, receipts missing, money left on the table), `suggest_tax_tags`, `tax_summary`, `us_tax_estimate` (Schedule C, SE, QBI, 1040-ES, corporate and K-1 figures), `prepare_1099s` (who needs a 1099-NEC)
- **Propose (approved by you):** `classify`, `set_rules`, `split_transaction`, `apply_tax_tag`, `add_journal_entry`, `create_invoice`, `draft_bill`

Details in [docs/mcp.md](docs/mcp.md).

</details>

<details>
<summary><strong>Environment variables &amp; Develop</strong></summary>

Each launch fast-forwards the checkout to `origin/main` (skipped if you have local edits or your own commits), rebuilds when the commit changed, and restarts the server on the new build. Books go to `~/openbooks` unless `OPENBOOKS_HOME` says otherwise. Any Chromium browser (Chrome, Edge, Brave, Helium) can also install the open page with "Install app". There is no service worker, so the window always shows the build the server has now.

| Env | Default | |
|---|---|---|
| `OPENBOOKS_HOME` | `./entities` | `books.db` plus each business's statements and documents |
| `OPENBOOKS_PORT` | `8765` | Local port (127.0.0.1 only) |

```bash
bun install
bun run test && bun run check && bun run typecheck
bun apps/server/build.ts          # single binary → dist/
bun scripts/demo/build.ts         # website + demo + browser-only app → _site/
```

Bun · SvelteKit · Tailwind 4 · Effect · SQLite. Architecture: [docs/architecture.md](docs/architecture.md).
Country packs live in `packages/countries/*`. Other countries' tax tables, bank formats and translations are welcome.

</details>

---

<sub>OpenBooks is a tool, not tax advice. Have a professional review anything you file. [AGPL-3.0](LICENSE).</sub>
