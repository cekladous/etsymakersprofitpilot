/**
 * Revenue arithmetic for one Etsy order, in one place.
 *
 * order_value is NOT the same figure across import paths — the same rule the fee
 * math documents in base44/shared/etsyFeeMath.ts:
 *  - Etsy API receipts store receipt.subtotal, which is already net of discounts
 *    (verified against live data: order_value + shipping + tax = order_total).
 *  - The CSV imports store the pre-discount "Order Value" column, with the discount
 *    kept separately in discount_amount (verified: subtracting it matches order_total).
 * So a shop discount is applied exactly once: only for the CSV-sourced records.
 */

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** True when the record came from the Etsy API sync, whose order_value is post-discount. */
export function discountAlreadyNetted(order) {
  return order?.source === "etsy_api";
}

/** The shop discount still to be applied to order_value (0 when already netted). */
export function orderDiscountToApply(order) {
  return discountAlreadyNetted(order) ? 0 : num(order?.discount_amount);
}

/** Item price before the shop discount, for display. */
export function orderItemsGross(order) {
  return num(order?.order_value) + orderDiscountToApply(order);
}

/** Items + shipping after the discount, before tax — what the buyer paid for goods. */
export function orderSubtotal(order) {
  return orderItemsGross(order) + num(order?.shipping_charged) - num(order?.discount_amount);
}

/** Items + shipping + tax, with the shop discount applied exactly once. */
export function expectedOrderGross(order) {
  return num(order?.order_value) + num(order?.shipping_charged) + num(order?.sales_tax) - orderDiscountToApply(order);
}

/**
 * The part of order_total that is neither items, shipping, tax, handling nor
 * discount — a buyer-paid fee such as Colorado's retail delivery fee, or gift wrap.
 * Zero unless the order genuinely carries one.
 */
export function orderBuyerFee(order) {
  return Math.max(0, num(order?.order_total) - expectedOrderGross(order) - num(order?.handling_fee));
}

/** Seller revenue for one order: what the buyer paid, minus sales tax and any buyer-paid fee. */
export function orderNetSales(order) {
  return num(order?.order_total) - num(order?.sales_tax) - orderBuyerFee(order);
}

/** Revenue excluding tax and buyer fees, for per-order profit: items + shipping + handling. */
export function orderRevenueExclTax(order) {
  return num(order?.order_value) + num(order?.shipping_charged) + num(order?.handling_fee) - orderDiscountToApply(order);
}