// Tamper-evident books: cancelling issued documents, original vs copy prints, the History (audit) view and the close date's notices.
export default {
  "invoices.kind.credit": "Cancellation · מסמך ביטול",
  "invoices.doc.credit": "Cancellation",
  "invoices.short.credit": "ביטול",
  "invoices.status.cancelled": "Cancelled",
  "invoices.status.credit": "Cancellation",
  "integrity.lockedHint": "Issued documents can't be changed or deleted. To undo one, issue a cancellation.",
  "integrity.cancel": "Cancel document",
  "integrity.cancelAsk":
    "Issue a cancellation for {doc} {number}? It gets its own number, the original stays in the books marked cancelled, and this can't be undone.",
  "integrity.cancelIssue": "Issue cancellation",
  "integrity.cancelDone": "{doc} {number} cancelled by cancellation {credit}",
  "integrity.cancelledBy": "Cancelled by cancellation {number}",
  "integrity.cancels": "Cancels {doc} {ref}",
  "integrity.printOriginal": "Print original",
  "integrity.printCopy": "Print copy",
  "integrity.printHint": "The first print is the original (מקור); every print after it is marked as a true copy.",
  "integrity.printedN": { one: "Printed once", other: "Printed {n} times" },
  "integrity.closedImport":
    "The last bank import tried to change the closed period (through {date}): {added} new, {removed} removed and {changed} changed rows were kept out. The closed books stay as they were.",
  "integrity.brokenSplits": {
    one: "{n} split transaction no longer adds up to its amount (a re-import changed it), so it shows unsplit. Open it to fix the split.",
    other: "{n} split transactions no longer add up to their amounts (a re-import changed them), so they show unsplit. Open them to fix the splits.",
  },
};
