// What an order is, and whether it still has to go out. Shared by the Home
// cards and the Orders list so both answer the same question the same way.

import { isCanceledOrder } from "@/components/shared/paymentStatus";

const trimTitle = (title, max = 42) => {
  const clean = String(title || "").trim();
  return clean.length > max ? `${clean.slice(0, max).trim()}…` : clean;
};

/** The first item on the order, plus a count when there is more than one. */
export function itemLabel(order) {
  const names = String(order?.product_name || "")
    .split(";")
    .map((name) => name.trim())
    .filter(Boolean);
  if (!names.length) return "";
  const units = Math.max(names.length, Number(order?.number_of_items) || 0);
  const first = trimTitle(names[0]);
  return units > 1 ? `${first} + ${units - 1} more` : first;
}

/**
 * Work that still has to go out. Nothing has recorded a shipment, and Etsy has
 * actually dated the order for shipping, so statement-imported orders count as
 * soon as the sync brings Etsy's ship-by date across. A canceled or fully
 * refunded order is never shippable.
 */
export function needsShipping(order) {
  if (!order || order.superseded) return false;
  if (isCanceledOrder(order)) return false;
  if (order.shipped_at || order.date_shipped) return false;
  return order.source === "etsy_api" || !!order.ship_by_date;
}