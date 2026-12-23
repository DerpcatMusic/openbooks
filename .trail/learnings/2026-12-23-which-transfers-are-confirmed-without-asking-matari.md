---
title: "Which transfers are confirmed without asking, and why Wise's code is missing at the Israeli bank"
author: Matari
date: 2026-12-23
branch: t3/openbooks-matching-tax-overhaul
cost: { minutes: 23, tokens: 643705 }
id: l-d8dcd73c
scope: repo
status: active
src: agent
touches:
  - apps/server/src/bundle.ts
  - apps/server/src/pack.ts
  - apps/server/src/readiness-tools.test.ts
  - apps/server/src/server.ts
  - apps/server/src/testing.ts
  - apps/web/src/lib/filings/zero-cpa.ts
  - apps/web/src/lib/locales/en.ts
  - apps/web/src/lib/locales/he.ts
  - apps/web/src/lib/stores/books.svelte.ts
  - apps/web/src/lib/txns/SplitEditor.svelte
---

## Decided

- A detected pair counts as settled only when both sides are already filed as own money moving, the amounts agree to the cent (Wise's stated target amount, or the same currency) and neither side has another equally exact partner. Everything else stays a question.
- Amounts alone never pair a row filed as income or spending; a manual search still shows it.
- A ledger row's amount is always in the books' currency and the bank's figure sits in `native`, so no report can add dollars to shekels.
- Wise's own fee rows ignore rules that file money as moving between accounts: the memo names the recipient, so name rules caught them.

## Tried and ruled out

- Reading Wise's transfer number from the One Zero PDF: it isn't printed there. The long number in instant transfers is Wise's clearing account; it also appears on payouts from other companies that pay through Wise, so it proves "came through Wise", not who sent it.

## Watch out

- Changing a One Zero description changes the row's id and loses its manual category and confirmed pairs. Add cleaned-up data next to it instead.
- Raise the reader version when a reader learns something new, or files already imported are never read again.
  In the code: packages/core/src/transfers.ts (`settles`, `transferJourneys`), packages/core/src/ledger.ts (`isTransferFee`), packages/storage/src/ingest.ts (`READERS`).
