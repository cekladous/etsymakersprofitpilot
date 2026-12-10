import { createClientFromRequest } from "npm:@base44/sdk@0.8.40";
import { secrets } from "base44:runtime";
import { squareRedirectUri } from "../../shared/squareOauth.ts";
import { requireUser } from "../../shared/authGate.ts";

const SQUARE_API = "https://connect.squareup.com";

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    // A lapsed session is a 401 with a plain message, never a 500.
    const { user, response } = await requireUser(base44);
    if (response) return response;

    const clientId = secrets.get("SQUARE_OAUTH_CLIENT_ID");
    const clientSecret = secrets.get("SQUARE_OAUTH_CLIENT_SECRET");
    if (!clientId || !clientSecret) {
      return Response.json(
        { error: "Square OAuth is not configured for this app yet." },
        { status: 500 }
      );
    }

    // A "Reconnect Square" request re-runs consent even when a connection exists
    // (needed when the stored grant is missing payment/webhook scopes).
    const body = await req.json().catch(() => ({}));
    const force = body.force === true;

    // If the user already has an active connection, no need to start again.
    const existing = await base44.asServiceRole.entities.SquareConnection.filter({
      owner_user_id: user.id,
      status: "active",
    });
    if (existing && existing.length > 0 && !force) {
      return Response.json({
        already_connected: true,
        merchant_id: existing[0].merchant_id,
        scopes: existing[0].scopes || "",
      });
    }

    // Create a pending connection with a random state nonce so the callback
    // can verify the redirect belongs to this user.
    const state = crypto.randomUUID();
    // Resolved from this request, not hardcoded: Square rejects a redirect_uri that
    // is not registered on the Square application exactly. The same string is saved
    // on the pending row and repeated at token exchange.
    const redirectUri = squareRedirectUri(req);
    const pending = await base44.asServiceRole.entities.SquareConnection.filter({
      owner_user_id: user.id,
      status: "pending",
    });
    for (const c of pending || []) {
      await base44.asServiceRole.entities.SquareConnection.delete(c.id);
    }
    await base44.asServiceRole.entities.SquareConnection.create({
      owner_user_id: user.id,
      status: "pending",
      oauth_state: state,
      oauth_redirect_uri: redirectUri,
    });

    // Payment sync needs the read scopes for payments/orders/invoices/customers;
    // the webhook subscription scopes let the app register and verify its webhook.
    const scope = [
      "PAYMENTS_READ",
      "PAYMENTS_WRITE",
      "ORDERS_READ",
      "ORDERS_WRITE",
      "INVOICES_READ",
      "INVOICES_WRITE",
      "CUSTOMERS_READ",
      "CUSTOMERS_WRITE",
      "MERCHANT_PROFILE_READ",
      "ITEMS_READ",
      "INVENTORY_READ",
      "DEVELOPER_APPLICATION_WEBHOOKS_READ",
      "DEVELOPER_APPLICATION_WEBHOOKS_WRITE",
    ].join("+");
    // OAuth redirects back to a frontend page (not the function endpoint
    // directly), because Base44 function URLs reject unauthenticated browser
    // GET redirects. The page invokes squareOAuthCallback via the SDK.
    const url =
      `${SQUARE_API}/oauth2/authorize?client_id=${clientId}` +
      `&scope=${scope}&session=false&state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`;

    return Response.json({ url, redirect_uri: redirectUri });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}