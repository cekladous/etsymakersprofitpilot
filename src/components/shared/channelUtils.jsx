/**
 * Channel detection utilities for Etsy orders.
 *
 * Orders can come from different sources/channels:
 * - Online Etsy checkout (order_type: "online", payment_type: "online_cc")
 * - In-person Square sale (order_type: "inperson_square_card", payment_type: "square_card")
 *
 * The order_type and payment_type fields are populated by:
 * - Sold Orders Report import (more specific, e.g. "inperson_square_card")
 * - Payment Account CSV import (generic, e.g. "online")
 */

// Square in-person (card present) processing fee — 2026 US defaults.
// The seller's Settings override these; only used when Settings is unavailable.
// Note: Settings.square_fee_percent/fixed is the ONLINE/invoice rate and is a
// different rate, so in-person sales must not use it.
export const DEFAULT_SQUARE_INPERSON_FEE_PERCENT = 2.6;
export const DEFAULT_SQUARE_INPERSON_FEE_FIXED = 0.15;

/**
 * The seller's configured Square in-person fee, as a decimal rate + fixed amount.
 * Falls back to the 2026 US defaults when Settings is missing or has no value.
 */
export function getSquareInPersonFee(settings) {
  const percent = Number(settings?.square_inperson_fee_percent);
  const fixed = Number(settings?.square_inperson_fee_fixed);
  return {
    rate: (Number.isFinite(percent) ? percent : DEFAULT_SQUARE_INPERSON_FEE_PERCENT) / 100,
    fixed: Number.isFinite(fixed) ? fixed : DEFAULT_SQUARE_INPERSON_FEE_FIXED,
  };
}

/** The seller's configured Etsy transaction fee rate, as a decimal. */
export function getEtsyTransactionRate(settings) {
  const percent = Number(settings?.etsy_transaction_fee_percent);
  return (Number.isFinite(percent) ? percent : 6.5) / 100;
}

/**
 * Detect whether an order was processed as an in-person Square sale.
 * Checks both order_type and payment_type for Square/inperson indicators.
 */
export function isSquareInPersonOrder(order) {
  if (!order) return false;
  const orderType = String(order.order_type || '').toLowerCase();
  const paymentType = String(order.payment_type || '').toLowerCase();
  return orderType.includes('inperson') ||
         orderType.includes('square') ||
         paymentType.includes('square') ||
         paymentType.includes('inperson');
}

/**
 * Get a human-readable channel label for display.
 * Returns null for standard online orders (no badge needed).
 */
export function getChannelLabel(order) {
  if (!order) return null;

  if (isSquareInPersonOrder(order)) {
    return { label: 'In-Person (Square)', variant: 'square' };
  }

  // Online orders don't get a badge — they're the default
  return null;
}