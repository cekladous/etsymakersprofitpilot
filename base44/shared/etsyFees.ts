// Estimate per-order Etsy fees from a seller's configured Settings rates.
// Mirrors the client-side profitCalculator (etsy payment method) so API-imported
// orders get the same OrderFee shape as manually imported ones.
// The arithmetic itself lives in etsyFeeMath.ts, shared with etsyReceiptSync.
import { computeEtsyFeeParts } from "./etsyFeeMath.ts";

function round(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function estimateOrderFees(order, s) {
  const parts = computeEtsyFeeParts(order, s);

  const totalFees = Math.max(
    0,
    parts.listing + parts.transaction + parts.processingEstimate + parts.etsyAds + parts.offsiteAds - parts.shareSaveCredit
  );

  return {
    listing_fees: round(parts.listing),
    transaction_fees: round(parts.transaction),
    processing_fees: round(parts.processingEstimate),
    share_save_credit: -round(parts.shareSaveCredit),
    etsy_ads: round(parts.etsyAds),
    offsite_ads_fees: round(parts.offsiteAds),
    other_fees: 0,
    etsy_shipping: 0,
    other_postage_costs: 0,
    total_fees: round(totalFees),
  };
}