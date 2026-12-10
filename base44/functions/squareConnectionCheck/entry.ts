import { createClientFromRequest } from "npm:@base44/sdk@0.8.54";
import { requireUser } from "../../shared/authGate.ts";
import { ensureFreshToken, squareFetch } from "../../shared/squareOauth.ts";

/**
 * What this seller's Square token can actually do.
 *
 * Square does not return the granted scopes on the token exchange, so the
 * `scopes` field on a connection is empty for every seller — warning from that
 * field told people with a perfectly working connection that it was broken.
 * This asks Square directly with the seller's own token instead.
 *
 * Only a 401/403 (or an explicit permission error code) counts as missing
 * access. Any other hiccup leaves the answer neutral, because saying nothing is
 * better than telling a seller their working connection is broken.
 */
export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const { user, response } = await requireUser(base44);
    if (response) return response;

    const connections = await base44.asServiceRole.entities.SquareConnection.filter({
      owner_user_id: user.id,
      status: "active",
    });
    const stored = (connections || [])[0];
    if (!stored) {
      return Response.json({ connected: false, ok: true, checks: [], missing: [] });
    }

    const conn = await ensureFreshToken(base44, stored);
    const token = conn.access_token;

    const result: { connected: boolean; ok: boolean; checks: any[]; missing: string[] } = {
      connected: true,
      ok: true,
      checks: [],
      missing: [],
    };

    const isPermissionError = (error) =>
      error?.status === 401 ||
      error?.status === 403 ||
      ["FORBIDDEN", "UNAUTHORIZED", "INSUFFICIENT_SCOPES", "ACCESS_TOKEN_EXPIRED", "ACCESS_TOKEN_REVOKED"].includes(
        String(error?.code || "")
      );

    const probe = async (key: string, path: string) => {
      try {
        const body = await squareFetch(token, path);
        result.checks.push({ key, ok: true });
        return body;
      } catch (error) {
        const missing = isPermissionError(error);
        result.checks.push({ key, ok: !missing, status: error?.status || null, error: error?.message || "" });
        if (missing) {
          result.ok = false;
          result.missing.push(key);
        }
        return null;
      }
    };

    const locations = await probe("merchant", "/v2/locations");
    const payments = await probe("payments", "/v2/payments?limit=1");
    await probe("customers", "/v2/customers?limit=1");

    const locationId = (locations?.locations || [])[0]?.id || "";
    if (locationId) {
      await probe("invoices", `/v2/invoices?location_id=${locationId}&limit=1`);
    }

    // Orders cannot be listed without an id, so borrow one from a real payment.
    const sampleOrderId = (payments?.payments || [])[0]?.order_id || "";
    if (sampleOrderId) {
      await probe("orders", `/v2/orders/${sampleOrderId}`);
    }

    return Response.json(result);
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}