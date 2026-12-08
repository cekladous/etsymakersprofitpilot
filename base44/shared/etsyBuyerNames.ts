// Buyer names for orders that arrived without them.
//
// The Etsy Monthly Statement CSV carries no buyer information, but the Etsy API
// receipts do. Both key off the same number (the receipt id equals the order
// number), so an order imported from a statement can be named by reading the
// receipt for that order — no separate Sold Orders Report needed.

import { etsyJson } from "./etsyOauth.ts";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const hasName = (order) =>
  String(order?.buyer_full_name || "").trim() !== "" ||
  String(order?.buyer_username || "").trim() !== "";

/** Buyer name fields from one Etsy receipt. */
export function namesFromReceipt(receipt) {
  const full = String(receipt?.name || receipt?.ship_name || "").trim();
  const parts = full.split(/\s+/).filter(Boolean);
  const first = String(receipt?.first_name || "").trim() || parts[0] || "";
  const last = String(receipt?.last_name || "").trim() || parts.slice(1).join(" ");
  return {
    buyer_full_name: full,
    first_name: first,
    last_name: last,
    buyer_username: receipt?.buyer_user_id ? String(receipt.buyer_user_id) : "",
  };
}

/**
 * Name every order of this seller that has no buyer name yet, by reading the
 * Etsy receipts for the date span those orders cover.
 * Returns how many were named and how many still have no name in Etsy's data.
 */
export async function backfillBuyerNames(base44, conn, options = {}) {
  const userId = conn?.owner_user_id;
  const shopId = conn?.shop_id;
  if (!userId || !shopId) return { named: 0, still_missing: 0, receipts_scanned: 0, skipped: "no shop" };

  const orders = await base44.asServiceRole.entities.EtsyOrder.filter({ owner_user_id: userId });
  const unnamed = (orders || []).filter(
    (o) => !o.superseded && !hasName(o) && (o.receipt_id || o.order_id)
  );
  if (unnamed.length === 0) {
    return { named: 0, still_missing: 0, receipts_scanned: 0 };
  }

  const dates = unnamed.map((o) => o.sale_date).filter(Boolean).sort();
  if (dates.length === 0) {
    return { named: 0, still_missing: unnamed.length, receipts_scanned: 0 };
  }
  const oldest = dates[0];
  const newest = dates[dates.length - 1];
  // Pad by two days: Etsy's created timestamp and the order date can differ.
  const minCreated = Math.floor(new Date(`${oldest}T00:00:00Z`).getTime() / 1000) - 2 * 86400;
  const maxCreated = Math.floor(new Date(`${newest}T00:00:00Z`).getTime() / 1000) + 2 * 86400;

  const names = new Map();
  const limit = 100;
  const maxPages = options.maxPages ?? 20;
  let offset = 0;
  let scanned = 0;

  for (let page = 0; page < maxPages; page++) {
    const body = await etsyJson(
      conn.access_token,
      `/v3/application/shops/${shopId}/receipts?min_created=${minCreated}&max_created=${maxCreated}&limit=${limit}&offset=${offset}`
    );
    const receipts = body.results || [];
    for (const r of receipts) {
      const found = namesFromReceipt(r);
      if (!found.buyer_full_name && !found.buyer_username) continue;
      if (r.receipt_id) names.set(String(r.receipt_id), found);
      if (r.order_id) names.set(String(r.order_id), found);
    }
    scanned += receipts.length;
    const count = body.count || receipts.length;
    if (!(offset + limit < count && receipts.length === limit)) break;
    offset += limit;
    await sleep(250);
  }

  const updates = [];
  const stillMissing = [];
  for (const order of unnamed) {
    const key = String(order.receipt_id || order.order_id);
    const found = names.get(key) || names.get(String(order.order_id));
    if (!found || (!found.buyer_full_name && !found.buyer_username)) {
      stillMissing.push({ order_id: order.order_id, sale_date: order.sale_date });
      continue;
    }
    updates.push({ id: order.id, ...found });
  }

  let named = 0;
  for (let i = 0; i < updates.length; i += 200) {
    const chunk = updates.slice(i, i + 200);
    await base44.asServiceRole.entities.EtsyOrder.bulkUpdate(chunk);
    named += chunk.length;
  }

  return {
    named,
    still_missing: stillMissing.length,
    receipts_scanned: scanned,
    missing_sample: stillMissing.slice(0, 10),
  };
}