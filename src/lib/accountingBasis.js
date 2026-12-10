/**
 * The app's accounting basis, defined once.
 *
 * Cash is the canonical basis and the default. It is the one the app declares on
 * screen and in the export, because it is what most small sellers file on and it
 * reconciles to a 1099-K, which is payment based.
 *
 *   Cash     revenue when the buyer's payment posts to the payment account
 *            fees when they are charged
 *            refunds when they post
 *            expenses when they are paid
 *
 *   Accrual  revenue on the date of sale, with its fees and refunds matched to it,
 *            expenses on their recorded date
 *
 * Every period figure in the app resolves a record to a period through the helpers
 * here, so the dashboard, the reports, the per-order profit and the export cannot
 * disagree about which month a record belongs to.
 */

export const BASIS_CASH = "cash";
export const BASIS_ACCRUAL = "accrual";

export const BASIS_OPTIONS = [
  {
    value: BASIS_CASH,
    label: "Cash basis",
    summary: "Recognise money when it moves.",
    detail:
      "Revenue when the buyer's payment posts to your payment account, fees when they are charged, refunds when they post, and expenses when they are paid.",
  },
  {
    value: BASIS_ACCRUAL,
    label: "Accrual basis",
    summary: "Recognise money when the sale happens.",
    detail:
      "Revenue on the date of sale, with that sale's fees and refunds matched to it, and expenses on the date recorded. The app has no bills, receivables or payables, so accrual here is limited to that.",
  },
];

export const BASIS_LABEL = {
  [BASIS_CASH]: "Cash basis",
  [BASIS_ACCRUAL]: "Accrual basis",
};

export const BASIS_RULE = {
  [BASIS_CASH]:
    "Revenue is recognised when the buyer's payment posts to your payment account, fees when they are charged, refunds when they post, and expenses when they are paid.",
  [BASIS_ACCRUAL]:
    "Revenue is recognised on the date of sale, with that sale's fees and refunds matched to it, and expenses on the date recorded.",
};

export const OPERATIONAL_VIEW_NOTE =
  "The Orders list is an operational view by sale date. It answers what you sold, not when your books recognise it. Sales and tax figures elsewhere in the app use the accounting basis above.";

export const PREPARER_NOTE =
  "Confirm your accounting basis with your own tax preparer before filing. This app records what you enter and applies the basis you choose; it does not give tax advice.";

/** The seller's chosen basis, defaulting to cash. Accepts a record or a one-record array. */
export function resolveBasis(settings) {
  const record = Array.isArray(settings) ? settings[0] : settings;
  return record?.accounting_basis === BASIS_ACCRUAL ? BASIS_ACCRUAL : BASIS_CASH;
}

/**
 * The date each Etsy order's payment posted, taken from the statement or ledger sale
 * row for that order. Built from every statement line, not just the period's, so an
 * order sold on the last day of a month and posted on the first of the next is
 * recognised in the month it actually posted.
 */
export function buildPostingDates(statementLines) {
  const map = new Map();
  if (!Array.isArray(statementLines)) return map;
  for (const line of statementLines) {
    if (!line?.order_id) continue;
    const isSale = line.category === "sale";
    const isDeposit = line.section === "deposits" || line.category === "deposit";
    if (!isSale && !isDeposit) continue;
    const key = String(line.order_id);
    if (map.has(key)) continue;
    if (line.transaction_date) map.set(key, line.transaction_date);
  }
  return map;
}

/** Which period an order belongs to, given the basis. */
export function orderRecognitionDate(order, basis, postingDates) {
  if (!order) return null;
  if (basis === BASIS_ACCRUAL) return order.sale_date || null;
  return postingDates?.get(String(order.order_id)) || order.sale_date || null;
}

/** A tax jurisdiction recorded on a statement line, or null when the file does not say. */
export function jurisdictionFromStatementLine(line) {
  const raw = line?.raw_json;
  if (raw) {
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      const detail = parsed?.["Tax Details"] || parsed?.tax_details || "";
      const match = String(detail).match(/\b([A-Z]{2})\b/);
      if (match) return match[1];
    } catch {
      // A raw row we cannot read is not a jurisdiction we may invent.
    }
  }
  return null;
}

/** YYYY-MM for a date value, or null. */
export function monthKey(value) {
  if (!value) return null;
  const str = String(value);
  return /^\d{4}-\d{2}/.test(str) ? str.slice(0, 7) : null;
}