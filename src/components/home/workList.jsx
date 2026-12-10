// The Home work list: one prioritised queue built from the source records.
// Nothing here is stored — every row, count and total is recomputed on load, so
// marking something shipped or linking a payment corrects the page immediately.
//
// The underlying questions (what still has to ship, what money is really owed,
// which quotes are unanswered, which shortage blocks accepted work) are answered
// by homeSignals so the Home page and the rest of the app can never disagree.

import { isCanceledOrder, orderPayment } from "@/components/shared/paymentStatus";
import { itemLabel } from "@/components/shared/orderShipping";
import {
  dayDiff,
  invoiceBalance,
  materialBlocks,
  moneyOwed,
  quotesWaiting,
  shippingWork,
  todayISO,
} from "@/components/home/homeSignals";

export const STATE_ORDER = ["overdue", "today", "week", "in_progress", "completed"];

export const STATE_LABEL = {
  overdue: "Overdue",
  today: "Due today",
  week: "This week",
  in_progress: "In progress",
  completed: "Completed",
};

// A draft invoice is a prepared document, never a receivable — same rule as moneyOwed.
const ISSUED_INVOICE_STATUSES = ["Sent", "Partial", "Overdue"];

const dayWord = (n) => `${n} day${n === 1 ? "" : "s"}`;

/** Days until a date (negative = already past) mapped onto the list's states. */
function stateForGap(gap) {
  if (gap === null) return "in_progress";
  if (gap < 0) return "overdue";
  if (gap === 0) return "today";
  if (gap <= 7) return "week";
  return "in_progress";
}

function shipDateText(gap) {
  if (gap === null) return "No ship-by date from Etsy";
  if (gap < 0) return `${dayWord(-gap)} overdue`;
  if (gap === 0) return "Ships today";
  if (gap === 1) return "Ships tomorrow";
  return `Ships in ${dayWord(gap)}`;
}

function dueDateText(gap) {
  if (gap === null) return "No due date";
  if (gap < 0) return `${dayWord(-gap)} overdue`;
  if (gap === 0) return "Due today";
  if (gap === 1) return "Due tomorrow";
  return `Due in ${dayWord(gap)}`;
}

/** Most urgent first: dated rows by their date, then the longest wait, then value. */
export function sortItems(list) {
  return [...list].sort((a, b) => {
    const aDated = !!a.sortDate;
    const bDated = !!b.sortDate;
    if (aDated !== bDated) return aDated ? -1 : 1;
    if (aDated && a.sortDate !== b.sortDate) return a.sortDate < b.sortDate ? -1 : 1;
    if (!aDated && (b.waitDays || 0) !== (a.waitDays || 0)) return (b.waitDays || 0) - (a.waitDays || 0);
    return (b.value || 0) - (a.value || 0);
  });
}

/** The default view: everything open, grouped by state, empty groups left out. */
export function groupOpen(open) {
  return ["overdue", "today", "week", "in_progress"]
    .map((state) => ({ state, items: sortItems(open.filter((item) => item.state === state)) }))
    .filter((group) => group.items.length > 0);
}

export function buildWorkList({
  orders = [],
  invoices = [],
  quotes = [],
  jobs = [],
  products = [],
  materialTypes = [],
  inventoryItems = [],
  today = todayISO(),
} = {}) {
  const ship = shippingWork(orders);
  const owed = moneyOwed(orders, invoices);
  const waiting = quotesWaiting(quotes);
  const materials = materialBlocks({ materialTypes, inventoryItems, jobs, products, quotes });

  const items = [];

  // Orders that still have to go out.
  for (const order of ship.items) {
    const gap = order.shipBy ? dayDiff(today, order.shipBy) : null;
    const state = stateForGap(gap);
    items.push({
      key: `order-${order.id}`,
      kind: "order",
      recordId: order.id,
      title: order.item || "Item name not recorded",
      who: order.buyer_full_name || order.buyer_username || "Buyer name pending",
      dateText: shipDateText(gap),
      state,
      value: Number(order.order_total) || null,
      badgeLabel: state === "overdue" ? "Overdue" : state === "today" ? "Due today" : state === "week" ? "This week" : "To ship",
      badgeTone: state === "overdue" ? "rose" : state === "today" ? "amber" : "stone",
      action: "ship",
      sortDate: order.shipBy || "",
      waitDays: 0,
    });
  }

  // Invoices that have been issued and are not settled.
  for (const invoice of invoices) {
    if (!ISSUED_INVOICE_STATUSES.includes(invoice.status)) continue;
    const balance = invoiceBalance(invoice);
    if (balance <= 0.01) continue;
    const gap = invoice.due_date ? dayDiff(today, invoice.due_date) : null;
    const state = stateForGap(gap);
    items.push({
      key: `invoice-${invoice.id}`,
      kind: "invoice",
      recordId: invoice.id,
      title: invoice.project_name || invoice.invoice_number || "Invoice",
      who: invoice.customer_name || "No customer recorded",
      dateText: dueDateText(gap),
      state,
      value: balance,
      badgeLabel: state === "overdue" ? "Overdue" : Number(invoice.amount_paid) > 0.01 ? "Part paid" : "Unpaid",
      badgeTone: state === "overdue" ? "rose" : "amber",
      action: null,
      sortDate: invoice.due_date || "",
      waitDays: 0,
    });
  }

  // Quotes a customer has not answered, with how long they have been waiting.
  for (const quote of waiting.items) {
    items.push({
      key: `quote-${quote.id}`,
      kind: "quote",
      recordId: quote.id,
      title: quote.project_name || quote.quote_number || "Quote",
      who: quote.customer_name || "No customer recorded",
      dateText: quote.age > 0 ? `Waiting ${dayWord(quote.age)}` : "Sent today",
      state: "in_progress",
      value: Number(quote.total) || null,
      badgeLabel: "Waiting",
      badgeTone: "stone",
      action: null,
      sortDate: "",
      waitDays: quote.age || 0,
    });
  }

  // Shortages that block work she has already accepted.
  for (const material of materials.blocking) {
    items.push({
      key: `material-${material.id}`,
      kind: "material",
      recordId: material.id,
      title: material.name,
      who: "Needed for work already accepted",
      dateText: "Below its reorder point",
      state: "in_progress",
      value: null,
      badgeLabel: "Blocking",
      badgeTone: "rose",
      action: null,
      sortDate: "",
      waitDays: 0,
    });
  }

  // What went out recently — the Completed tab, so the page also shows progress.
  for (const order of orders) {
    if (order.superseded || isCanceledOrder(order)) continue;
    const shipped = order.shipped_at || order.date_shipped;
    if (!shipped) continue;
    const ago = dayDiff(shipped, today);
    if (ago === null || ago < 0 || ago > 7) continue;
    items.push({
      key: `shipped-${order.id}`,
      kind: "shipped",
      recordId: order.id,
      title: itemLabel(order) || "Order item not recorded",
      who: order.buyer_full_name || order.buyer_username || "Buyer name pending",
      dateText: ago === 0 ? "Shipped today" : `Shipped ${dayWord(ago)} ago`,
      state: "completed",
      value: Number(order.order_total) || null,
      badgeLabel: "Shipped",
      badgeTone: "emerald",
      action: null,
      sortDate: shipped,
      waitDays: 0,
    });
  }

  // Money outstanding, using the same rows the rest of the app counts.
  const orderById = new Map(orders.map((order) => [order.id, order]));
  const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const owedItems = owed.rows.map((row) => {
    if (row.kind === "order") {
      const order = orderById.get(row.id) || {};
      return {
        key: `owed-order-${row.id}`,
        kind: "order",
        recordId: row.id,
        title: itemLabel(order) || `Order #${row.label}`,
        who: row.name || "Buyer name pending",
        dateText: `Order #${row.label}`,
        state: "in_progress",
        value: row.amount,
        badgeLabel: orderPayment(order).paid > 0.01 ? "Part paid" : "Unpaid",
        badgeTone: "amber",
        action: null,
        sortDate: "",
        waitDays: 0,
      };
    }
    const invoice = invoiceById.get(row.id) || {};
    const gap = row.dueDate ? dayDiff(today, row.dueDate) : null;
    return {
      key: `owed-invoice-${row.id}`,
      kind: "invoice",
      recordId: row.id,
      title: invoice.project_name || row.label,
      who: row.name || "No customer recorded",
      dateText: dueDateText(gap),
      state: gap !== null && gap < 0 ? "overdue" : "in_progress",
      value: row.amount,
      badgeLabel: gap !== null && gap < 0 ? "Overdue" : Number(invoice.amount_paid) > 0.01 ? "Part paid" : "Unpaid",
      badgeTone: gap !== null && gap < 0 ? "rose" : "amber",
      action: null,
      sortDate: "",
      waitDays: 0,
    };
  });

  const open = items.filter((item) => item.state !== "completed");
  const countState = (state) => open.filter((item) => item.state === state).length;
  const counts = {
    todo: open.length,
    overdue: countState("overdue"),
    today: countState("today"),
    week: countState("week"),
    in_progress: countState("in_progress"),
    owed: owedItems.length,
    completed: items.length - open.length,
  };

  return {
    items,
    open,
    owedItems,
    counts,
    // Orders that must physically go out today.
    shipToday: open.filter((item) => item.kind === "order" && item.state === "today").length,
    owedTotal: owed.total,
    materials,
  };
}

/** One plain sentence for under the greeting. */
export function summaryFor(counts) {
  if (counts.overdue > 0) {
    return `${counts.overdue} ${counts.overdue === 1 ? "thing is" : "things are"} overdue${counts.today ? ` · ${counts.today} due today` : ""}`;
  }
  if (counts.today > 0) {
    return `${counts.today} due today${counts.week ? ` · ${counts.week} more this week` : ""}`;
  }
  if (counts.week > 0) {
    return `${counts.week} to ship this week · nothing overdue`;
  }
  if (counts.todo > 0) {
    return `${counts.todo} ${counts.todo === 1 ? "item" : "items"} in progress · nothing overdue`;
  }
  return "Nothing is waiting on you right now.";
}