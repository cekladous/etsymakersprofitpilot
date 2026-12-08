/**
 * SINGLE SOURCE OF TRUTH for per-order net earnings calculation.
 *
 * Matches Etsy's own per-order "You earned" breakdown exactly:
 *   Net Earnings = revenueExclTax - transaction_fees - processing_fees + share_save_credit
 *
 * Shop-level costs (Listing fees, Etsy Ads, Offsite Ads, shipping labels, etc.)
 * are NOT attributed to individual orders — they appear only in the shop-wide
 * statement totals via aggregateFinancials.
 *
 * When no statement has been imported yet we estimate using the seller's configured
 * Settings rates (the same ones profitCalculator uses), so the two never disagree:
 *   - the configured Etsy transaction fee on the pre-tax revenue (online orders)
 *   - the configured Square in-person fee (in-person Square orders)
 *   - order.card_processing_fees stored from the sold-orders CSV (for online orders)
 * The 2026 US defaults are used only when Settings is unavailable.
 * Sales tax is NEVER part of net earnings.
 */

import { isSquareInPersonOrder, getSquareInPersonFee, getEtsyTransactionRate } from "@/components/shared/channelUtils";
import { orderRevenueExclTax } from "@/components/shared/orderRevenue";

/**
 * Find the best OrderFee record for an order.
 * If multiple records exist, prefer the one with Share & Save credit populated.
 */
export function findOrderFee(orderFees, orderId) {
  if (!orderFees || !orderId) return null;
  const matches = orderFees.filter(f => f.order_id === orderId);
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];
  // Prefer the record that has a Share & Save credit populated
  const withShareSave = matches.find(f => (f.share_save_credit || 0) > 0);
  return withShareSave || matches[0];
}

/**
 * Per-order fees as shown in Etsy's "You earned" breakdown.
 * Only includes order-specific fees: transaction + processing - share_save_credit.
 * Shop-level costs (listing, ads, shipping labels) are excluded — they appear
 * only in the shop-wide statement totals.
 */
export function perOrderFees(orderFees) {
  if (!orderFees) return 0;
  return (orderFees.transaction_fees || 0) +
    (orderFees.processing_fees || 0) -
    (orderFees.share_save_credit || 0);
}

export function calculateNetEarnings(order, orderFees, settings) {
  if (!order) return 0;

  // Discount applied exactly once, source-aware (see orderRevenue).
  const revenueExclTax = orderRevenueExclTax(order);

  // Subtract refund amount (if any). When an order is fully refunded/canceled,
  // revenue becomes 0 and only non-refundable fees remain as a loss.
  const refundAmount = order.refund_amount || 0;
  const netRevenue = Math.max(0, revenueExclTax - refundAmount);

  if (orderFees) {
    const fees = perOrderFees(orderFees);
    // For refunded orders, fee credits (negative perOrderFees) only reverse
    // original charges and should never create positive profit. Cap at 0.
    const isRefunded = refundAmount > 0;
    const effectiveFees = isRefunded ? Math.max(0, fees) : fees;
    return netRevenue - effectiveFees;
  }

  // Fallback: use the configured Square in-person fee for in-person Square orders,
  // the configured Etsy transaction rate for everything else
  if (isSquareInPersonOrder(order)) {
    const squareFee = getSquareInPersonFee(settings);
    const estimatedSquareFee = Math.round((netRevenue * squareFee.rate + squareFee.fixed) * 100) / 100;
    return netRevenue - estimatedSquareFee;
  }

  const estimatedTransactionFee = Math.round(netRevenue * getEtsyTransactionRate(settings) * 100) / 100;
  const processingFee = order.card_processing_fees || 0;
  return netRevenue - estimatedTransactionFee - processingFee;
}

export function calculateTotalNetEarnings(orders, orderFees, settings) {
  if (!Array.isArray(orders)) return 0;
  return orders.reduce((sum, o) => sum + calculateNetEarnings(o, findOrderFee(orderFees, o.order_id), settings), 0);
}