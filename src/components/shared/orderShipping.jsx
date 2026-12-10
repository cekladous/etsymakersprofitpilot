// What an order is, and whether it still has to go out. Shared by the Home
// cards and the Orders list so both answer the same question the same way.

import { isCanceledOrder } from "@/components/shared/paymentStatus";

const trimTitle = (title, max = 42) => {
  const clean = String(title || "").trim();
  return clean.length > max ? `${clean.slice(0, max).trim()}…` : clean;
};

/**
 * Item titles are stored one per line, so a title that contains a semicolon stays
 * one title. Older imports joined them with "; ", which is still understood.
 */
export function splitTitles(value) {
  return String(value || "")
    .split(/\n|;\s/)
    .map((name) => name.trim())
    .filter(Boolean);
}

/** The first listing on the order, plus how many more listings it holds. */
export function itemLabel(order) {
  const listings = splitTitles(order?.product_name);
  if (!listings.length) return "";
  const first = trimTitle(listings[0]);
  if (listings.length > 1) return `${first} + ${listings.length - 1} more`;
  const units = Number(order?.number_of_items) || 0;
  return units > 1 ? `${first} ×${units}` : first;
}

/**
 * Work that still has to go out with a date behind it. Nothing has recorded a
 * shipment, and Etsy has actually dated the order for shipping. A canceled or
 * fully refunded order is never shippable.
 */
export function needsShipping(order) {
  if (!order || order.superseded) return false;
  if (isCanceledOrder(order)) return false;
  if (order.shipped_at || order.date_shipped) return false;
  return order.source === "etsy_api" || !!order.ship_by_date;
}

/**
 * A statement import carries no ship-by date and no shipment flag, so the app
 * cannot tell whether these went out. They are real work — the seller has to
 * confirm each one — but they are never work with a deadline: nothing here is
 * ever dated, because Etsy never dated it.
 */
export function unconfirmedShipment(order) {
  if (!order || order.superseded) return false;
  if (isCanceledOrder(order)) return false;
  if (order.shipped_at || order.date_shipped) return false;
  return order.source !== "etsy_api" && !order.ship_by_date;
}