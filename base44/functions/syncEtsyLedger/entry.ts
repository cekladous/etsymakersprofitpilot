import { createClientFromRequest } from "npm:@base44/sdk@0.8.44";
import { isVerifiedAdmin } from "../../shared/adminAuth.ts";
import { getKeystring, getSharedSecret, getUserEtsyConnection } from "../../shared/etsyOauth.ts";
import { syncLedgerForConnection } from "../../shared/etsyLedgerSync.ts";

/**
 * Pull Etsy's payment-account ledger (Etsy Ads, Etsy Plus, listing and renewal fees,
 * fee credits) into EtsyStatementLine. Runs on the hourly order sync as well; this
 * endpoint is for the "sync now" button and for backfilling a date range.
 */
export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);

    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

    if (!getKeystring() || !getSharedSecret()) {
      return Response.json({ error: "Etsy API credentials not configured" }, { status: 500 });
    }

    const payload = await req.json().catch(() => ({}));
    const from = payload.from || null;
    const to = payload.to || null;

    // The caller's own connection by default; an admin may backfill any seller.
    const isAdmin = await isVerifiedAdmin(base44, user);
    const targetUserId = payload.owner_user_id || user.id;
    if (targetUserId !== user.id && !isAdmin) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }

    const conn = await getUserEtsyConnection(base44, targetUserId);
    if (!conn) {
      return Response.json({ error: "Etsy connection not active for this seller" }, { status: 400 });
    }
    if (!conn.shop_id) {
      return Response.json({ error: "Etsy shop_id not resolved yet" }, { status: 400 });
    }

    const result = await syncLedgerForConnection(base44, conn, { from, to });
    return Response.json({ success: true, ...result });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}