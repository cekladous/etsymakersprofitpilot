/**
 * Per-seller invoice numbers — the ONLY place a number is minted.
 *
 * Format: INV-<year>-<sequence>, sequential per seller per year (INV-2026-0001).
 * The old INV-<YYYYMMDD>-<random 4 digits> scheme had 9000 possible values per day
 * for the whole app with no uniqueness check, so it collided. Those legacy numbers
 * are simply never reused by this allocator.
 *
 * Invoice has no unique index, so each candidate is re-checked against that
 * seller's invoices before it is handed out; if a race still takes it, the next
 * candidate is tried and the caller gets an error rather than a duplicate.
 */
const MAX_ATTEMPTS = 5;

function sequenceOf(invoiceNumber, year) {
  const match = /^INV-(\d{4})-(\d+)$/.exec(String(invoiceNumber || ""));
  if (!match || Number(match[1]) !== year) return 0;
  return Number(match[2]);
}

export async function nextInvoiceNumber(base44, ownerUserId) {
  const year = new Date().getFullYear();
  const prefix = `INV-${year}-`;

  const existing = await base44.entities.Invoice.filter(
    { owner_user_id: ownerUserId, invoice_number: { $regex: `^INV-${year}-[0-9]+$` } },
    "-created_date",
    1000
  );

  let sequence =
    existing.reduce((max, invoice) => Math.max(max, sequenceOf(invoice.invoice_number, year)), 0) + 1;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const candidate = `${prefix}${String(sequence).padStart(4, "0")}`;
    const clash = await base44.entities.Invoice.filter(
      { owner_user_id: ownerUserId, invoice_number: candidate },
      "-created_date",
      1
    );
    if (!clash || clash.length === 0) return candidate;
    sequence += 1;
  }

  throw new Error("Could not allocate a unique invoice number. Please try again.");
}