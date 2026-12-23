---
title: "The US form is read one way everywhere, and its ticks are drawn as shapes"
author: Matari
date: 2026-12-23
branch: t3/openbooks-picture
cost: { minutes: 1, tokens: 4872 }
id: l-86096354
scope: repo
status: active
src: agent
touches:
  - packages/countries/us/src/irs.ts
---

## Decided

The app, the AI tool and the readiness audit read the US form's answers and transactions through one shared function, because the audit once looked at a field nobody wrote and ignored off-bank events.
Undo works from the audit trail, and refuses when the same row changed again since.
Design values are generated from Adobe Spectrum 2, as few as possible: the user asked for far less text and far fewer tokens.

## Tried and ruled out

Letting the PDF library's normal check marks stand: they need a font some viewers lack, so every box printed empty.

## Watch out

Defaults in the audit bundle once held a real company's name. Leave unknown facts blank.
In the code: transactions5472 and events5472 in packages/countries/us/src/irs.ts; updateAppearances in tax/us/pdf.ts; apps/web/scripts/spectrum.ts.
