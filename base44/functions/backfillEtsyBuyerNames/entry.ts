import { createClientFromRequest } from "npm:@base44/sdk@0.8.54";
import { getUserEtsyConnection } from "../../shared/etsyOauth.ts";
import { backfillBuyerNames } from "../../shared/etsyBuyerNames.ts";

// Fill in buyer names for orders that came from a statement CSV, by reading the
// seller's Etsy API receipts (the monthly statement carries no buyer data).
export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const conn = await getUserEtsyConnection(base44, user.id);
    if (!conn || !conn.shop_id) {
      return Response.json({ error: "Connect your Etsy shop first" }, { status: 400 });
    }

    const result = await backfillBuyerNames(base44, conn);
    return Response.json({ success: true, shop_id: conn.shop_id, ...result });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}