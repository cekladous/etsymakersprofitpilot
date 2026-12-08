// Payment status is derived from money received against money due, never read
// from a stored word. Fulfilment (shipped or not) is a separate question and is
// answered by isFulfilled below.

const round = (value) => Math.round((Number(value) || 0) * 100) / 100;

export const PAYMENT_BADGE = {
  Paid: "bg-emerald-100 text-emerald-700",
  "Partially Paid": "bg-amber-100 text-amber-700",
  Unpaid: "bg-rose-100 text-rose-700",
};

export function paymentStatusOf(due, paid) {
  const owed = round(Math.max(0, round(due) - round(paid)));
  if (round(due) <= 0.01) return "Paid";
  if (owed <= 0.01) return "Paid";
  return round(paid) > 0.01 ? "Partially Paid" : "Unpaid";
}

// An Etsy order is collected in full at Etsy checkout unless it was settled
// through a linked Square payment, in which case only what Square took counts.
export function orderPayment(order) {
  const due = round(order?.order_total);
  const paid = order?.square_payment_id
    ? round((order.square_payment_amount || 0) + (order.square_adjustment_amount || 0))
    : due;
  const outstanding = round(Math.max(0, due - paid));
  return { due, paid, outstanding, status: paymentStatusOf(due, paid) };
}

export function invoicePayment(invoice) {
  const due = round(invoice?.total);
  const paid = round(invoice?.amount_paid);
  const outstanding = round(Math.max(0, due - paid));
  return { due, paid, outstanding, status: paymentStatusOf(due, paid) };
}

export function isFulfilled(order) {
  return !!(order?.shipped_at || order?.date_shipped);
}

// A fully refunded order is canceled as a sale, which is separate from both
// payment status and fulfilment.
export function isCanceledOrder(order) {
  if (String(order?.status || "").trim().toLowerCase() === "canceled") return true;
  const refund = Number(order?.refund_amount) || 0;
  const preTaxTotal = (Number(order?.order_total) || 0) - (Number(order?.sales_tax) || 0);
  return refund > 0 && refund >= preTaxTotal - 0.01;
}