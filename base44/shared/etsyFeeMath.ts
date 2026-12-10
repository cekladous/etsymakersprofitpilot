// One place for the Etsy fee arithmetic, shared by the API sync (etsyReceiptSync)
// and the estimate path (etsyFees) so the two can never drift apart again.
//
// The rules encoded here are Etsy's own:
//  - Transaction fee and the percentage part of processing are charged on what the
//    buyer actually paid for items + shipping, after discounts and after refunds.
//  - Refunds are credited back: only the fixed processing fee and the listing fee
//    stay charged.
//  - The listing fee is charged per listing renewal, not per unit sold.
//  - Offsite Ads commission is capped at $100 per order.

export const OFFSITE_ADS_CAP_USD = 100;

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Etsy caps the Offsite Ads commission at $100 per order, whatever the order total. */
export function capOffsiteAds(amount) {
  return Math.min(Math.max(0, num(amount)), OFFSITE_ADS_CAP_USD);
}

/**
 * The amount Etsy charges its percentage fees on: what the buyer actually paid for
 * items + shipping, after discounts and after refunds.
 *
 * order_value is NOT the same figure across import paths:
 *  - Etsy API receipts store receipt.subtotal, which is already net of discounts
 *    (verified against live data: order_value + shipping + tax = order_total).
 *  - The CSV imports store the "Order Value" column, which is pre-discount, with the
 *    discount kept separately in discount_amount (verified: subtracting it matches
 *    order_total).
 * So the discount is subtracted only for the CSV-sourced records, never twice.
 */
export function feeBase(order) {
  const items = num(order?.order_value);
  const shipping = num(order?.shipping_charged);
  const discount = order?.source === "etsy_api" ? 0 : num(order?.discount_amount);
  const refund = num(order?.refund_amount);
  return Math.max(0, items + shipping - discount - refund);
}

/**
 * Etsy charges the listing fee per listing renewal ($0.20), not per unit: three units
 * of the same listing in one order is one renewal. The imports store the distinct SKUs
 * joined with "; " and the distinct product titles one per line, so a title that
 * contains a semicolon stays a single title.
 */
export function listingRenewalCount(order) {
  for (const field of ["sku", "product_name"]) {
    const raw = order?.[field];
    if (typeof raw !== "string") continue;
    const distinct = new Set(raw.split(/\n|;\s/).map((v) => v.trim()).filter(Boolean));
    if (distinct.size > 0) return distinct.size;
  }
  return 1;
}

/** Every fee component for one order, from the seller's configured rates. */
export function computeEtsyFeeParts(order, settings) {
  const s = settings || {};
  const listingFee = num(s.etsy_listing_fee ?? 0.2);
  const txnPct = num(s.etsy_transaction_fee_percent ?? 6.5);
  const procPct = num(s.payment_processing_fee_percent ?? 3.0);
  const procFixed = num(s.payment_processing_fee_fixed ?? 0.25);
  const shareSavePct = num(s.share_save_rate_pct ?? 0);
  const offsiteRate = num(s.offsite_ads_rate ?? 15);
  const etsyAdsRate = num(s.etsy_ads_rate ?? 0);
  const adType = s.advertising_type || "none";

  const base = feeBase(order);
  const tax = num(order?.sales_tax);

  const listing = listingFee * listingRenewalCount(order);
  const transaction = (base * txnPct) / 100;
  const processingEstimate = (Math.max(0, base + tax) * procPct) / 100 + procFixed;

  // Share & Save credit (only when the seller has a configured rate)
  const shareSaveCredit = shareSavePct > 0 ? (base * shareSavePct) / 100 : 0;

  let etsyAds = 0;
  let offsiteAds = 0;
  if (adType === "etsy_ads") {
    etsyAds = etsyAdsRate > 0 ? (base * etsyAdsRate) / 100 : 0;
  } else if (adType === "offsite_ads") {
    offsiteAds = capOffsiteAds((base * offsiteRate) / 100);
  }

  return { base, tax, listing, transaction, processingEstimate, shareSaveCredit, etsyAds, offsiteAds };
}