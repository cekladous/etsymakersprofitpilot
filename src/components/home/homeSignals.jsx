// Everything the Home page counts, derived from records. No stored totals:
// every figure here is recomputed from the source records on each load, so a
// balance corrects itself the moment a payment is linked.

import { isCanceledOrder } from "@/components/shared/paymentStatus";
import { itemLabel, needsShipping, unconfirmedShipment } from "@/components/shared/orderShipping";

const pad = (n) => String(n).padStart(2, "0");

export function todayISO(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Whole days from one date to another (positive = to is later). */
export function dayDiff(fromISO, toISO) {
  if (!fromISO || !toISO) return null;
  const a = new Date(`${String(fromISO).slice(0, 10)}T00:00:00`);
  const b = new Date(`${String(toISO).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  return Math.round((b - a) / 86400000);
}

const money = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** Total due on an Etsy order minus the Square payments actually linked to it. */
export function orderBalance(order) {
  if (!order?.square_payment_id) return 0;
  const paid = money(order.square_payment_amount) + money(order.square_adjustment_amount);
  return money(money(order.order_total) - paid);
}

/** Total billed on an invoice minus the amount recorded as paid. */
export function invoiceBalance(invoice) {
  return money(money(invoice?.total) - money(invoice?.amount_paid));
}

/**
 * Orders still to go out: no shipment recorded, Etsy has dated them for
 * shipping, and they were not canceled or refunded. The soonest ship-by first.
 */
export function shippingWork(orders = []) {
  const today = todayISO();
  const open = orders
    .filter(needsShipping)
    .map((o) => ({ ...o, shipBy: o.ship_by_date || "", item: itemLabel(o) }))
    .sort((a, b) => {
      if (a.shipBy && b.shipBy) return a.shipBy < b.shipBy ? -1 : 1;
      if (a.shipBy) return -1;
      if (b.shipBy) return 1;
      return (a.sale_date || "") < (b.sale_date || "") ? 1 : -1;
    });

  const overdue = open.filter((o) => o.shipBy && dayDiff(o.shipBy, today) > 0);
  const dueSoon = open.filter((o) => {
    const gap = o.shipBy ? dayDiff(o.shipBy, today) : null;
    return gap !== null && gap >= 0 && gap <= 2;
  });
  const dated = open.filter((o) => o.shipBy).sort((a, b) => (a.shipBy < b.shipBy ? -1 : 1));

  // Statement imports: no ship-by date and no shipment recorded, so the app
  // cannot say whether they went out. Newest first — these are confirmations,
  // never deadlines.
  const unconfirmed = orders
    .filter(unconfirmedShipment)
    .map((o) => ({ ...o, item: itemLabel(o) }))
    .sort((a, b) => ((a.sale_date || "") < (b.sale_date || "") ? 1 : -1));

  return {
    count: open.length,
    unconfirmed,
    overdue: overdue.length,
    dueSoon: dueSoon.length,
    undated: open.length - dated.length,
    oldest: dated[0] || null,
    items: open,
  };
}

// Only an issued invoice is a receivable. A draft is a prepared document the
// customer has not been sent, so it can never be owed money.
const ISSUED_INVOICE_STATUSES = ["Sent", "Partial", "Overdue"];

/**
 * Money owed = money the customer has actually committed to: a real order or an
 * issued invoice, minus payments received. Estimates, quotes and draft invoices
 * are never receivables, and a date on an estimate is never a due date.
 */
export function moneyOwed(orders = [], invoices = []) {
  const today = todayISO();

  const orderRows = orders
    .filter((o) => o && !o.superseded && !isCanceledOrder(o))
    .map((o) => ({
      kind: "order",
      id: o.id,
      label: o.order_id,
      name: o.buyer_full_name || "",
      date: o.sale_date,
      amount: orderBalance(o),
    }))
    .filter((r) => r.amount > 0.01);

  const invoiceRows = invoices
    .filter((i) => i && ISSUED_INVOICE_STATUSES.includes(i.status))
    .map((i) => ({
      kind: "invoice",
      id: i.id,
      label: i.invoice_number,
      name: i.customer_name || "",
      date: i.invoice_date,
      dueDate: i.due_date || "",
      amount: invoiceBalance(i),
    }))
    .filter((r) => r.amount > 0.01);

  const pastDue = invoiceRows
    .filter((r) => r.dueDate && dayDiff(r.dueDate, today) > 0)
    .reduce((sum, r) => sum + r.amount, 0);

  const rows = [...orderRows, ...invoiceRows].sort((a, b) => b.amount - a.amount);

  return {
    total: money(rows.reduce((sum, r) => sum + r.amount, 0)),
    count: rows.length,
    orders: orderRows,
    invoices: invoiceRows,
    pastDue: money(pastDue),
    rows,
  };
}

/**
 * Quotes a customer has not answered. Only status Sent counts: once a quote is
 * Accepted, Invoiced or Paid (or has been converted), it is no longer waiting.
 */
export function quotesWaiting(quotes = []) {
  const rows = quotes
    .filter((q) => q && q.status === "Sent" && !q.converted_to_order_id)
    .map((q) => ({ ...q, age: dayDiff((q.created_date || "").slice(0, 10), todayISO()) || 0 }))
    .sort((a, b) => b.age - a.age);

  return { count: rows.length, oldest: rows[0] || null, items: rows };
}

/**
 * Materials that are below their reorder point AND needed by work already on
 * the bench: an open job's product material, or an accepted quote's materials.
 */
export function materialBlocks({ materialTypes = [], inventoryItems = [], jobs = [], products = [], quotes = [] } = {}) {
  const qtyOnHand = (name) => {
    const item = inventoryItems.find((i) => i.material_name === name);
    return Number(item?.quantity_on_hand) || 0;
  };
  const isLow = (type) => qtyOnHand(type.name) <= (type.low_stock_threshold ?? 5);

  const openJobs = jobs.filter((j) => j && j.status !== "completed");
  const acceptedQuotes = quotes.filter((q) => q && q.status === "Accepted" && !q.converted_to_order_id);

  const needed = new Set();
  for (const job of openJobs) {
    const product = products.find((p) => p.id === job.product_id);
    if (product?.default_material_id) needed.add(product.default_material_id);
  }
  for (const quote of acceptedQuotes) {
    for (const material of quote.materials || []) {
      const type = materialTypes.find((t) => t.name === material.name);
      if (type) needed.add(type.id);
    }
  }

  const blocking = materialTypes.filter((t) => needed.has(t.id) && isLow(t));

  return {
    blocking,
    lowCount: materialTypes.filter(isLow).length,
    openJobs: openJobs.length,
    acceptedQuotes: acceptedQuotes.length,
  };
}