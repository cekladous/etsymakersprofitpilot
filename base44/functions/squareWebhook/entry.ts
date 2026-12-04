import { createClientFromRequest } from "npm:@base44/sdk@0.8.40";
import { squareFetch, getConnectionByMerchant } from "../../shared/squareOauth.ts";
import {
  syncSquarePayments,
  squareInvoiceTotalCents,
  syncLinkedJobPrice,
} from "../../shared/squareSync.ts";
import { SQUARE_WEBHOOK_URL, SQUARE_SIGNATURE_HEADER } from "../../shared/squareWebhookConfig.ts";

function decodeBase64(value) {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

// Compares every byte of both inputs regardless of where they differ (and of
// their lengths), so response timing reveals nothing about the expected HMAC.
function timingSafeEqual(a, b) {
  if (!a || !b) return false;
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < length; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export default async function (req) {
  try {
    if (req.method !== "POST") {
      return Response.json({ error: "Method not allowed" }, { status: 405 });
    }

    const body = await req.text();
    // Square's actual header name is `x-square-hmacsha256-signature` (no hyphen
    // between hmac and sha256). The legacy `x-square-signature` header uses a
    // separate SHA-1 scheme and is deliberately NOT accepted here.
    const signature = req.headers.get(SQUARE_SIGNATURE_HEADER);
    const webhookSecret = Deno.env.get("SQUARE_WEBHOOK_SECRET");

    if (!webhookSecret) {
      console.error("SQUARE_WEBHOOK_SECRET not configured");
      return Response.json({ error: "Webhook not configured" }, { status: 500 });
    }

    // Verify webhook signature using HMAC-SHA256
    const encoder = new TextEncoder();
    const keyData = encoder.encode(webhookSecret);
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      keyData,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    // SECURITY / CORRECTNESS: Square signs `notificationUrl + rawBody`, in that
    // order — not the body alone — then base64 encodes the HMAC. The URL comes
    // from the same shared constant that registers the subscription.
    const signedPayload = encoder.encode(SQUARE_WEBHOOK_URL + body);
    const signatureBuffer = await crypto.subtle.sign("HMAC", cryptoKey, signedPayload);
    // SECURITY: compare the HMACs in constant time — plain string equality
    // short-circuits on the first differing character, which leaks how many
    // leading characters of a forged signature are correct.
    const providedSignature = signature ? decodeBase64(signature.trim()) : null;
    if (!timingSafeEqual(new Uint8Array(signatureBuffer), providedSignature)) {
      // Distinguish the two failure modes so the logs point at the real cause:
      // a missing header vs. a signature computed with the wrong key/URL.
      console.warn(
        signature
          ? "Invalid webhook signature: HMAC mismatch — check that SQUARE_WEBHOOK_SECRET is the subscription's signature key and that the registered URL matches exactly"
          : `Invalid webhook signature: missing ${SQUARE_SIGNATURE_HEADER} header`
      );
      return Response.json({ error: "Invalid signature" }, { status: 401 });
    }

    const payload = JSON.parse(body);
    const eventType = payload.type || "";
    const merchantId = payload.merchant_id || "";

    // Positive signal in the logs that a real, correctly signed event got through
    // (the absence of this line is what a silently rejected webhook looks like).
    console.log(`Square webhook accepted: ${eventType || "unknown type"} (merchant ${merchantId || "unknown"})`);

    const base44 = createClientFromRequest(req);

    // ---- Payment / refund / invoice events → sync that seller's Square payments ----
    // Each event runs an incremental sync so the payment, its Square fee and any
    // refund land in the books within seconds. Upserts on the Square payment id,
    // so replays and overlapping events can never duplicate a sale.
    if (
      eventType.startsWith("payment.") ||
      eventType.startsWith("refund.") ||
      eventType.startsWith("invoice.")
    ) {
      try {
        const conn = await getConnectionByMerchant(base44, merchantId);
        if (conn) {
          const endDate = new Date().toISOString().slice(0, 10);
          const beginDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
          const stats = await syncSquarePayments(base44, {
            ownerUserId: conn.owner_user_id,
            conn,
            beginDate,
            endDate,
          });
          await base44.asServiceRole.entities.SquareConnection.update(conn.id, {
            last_sync_at: new Date().toISOString(),
            last_imported_count: stats.linked_to_etsy + stats.new_custom_sales + stats.adjustments_created,
            last_error: stats.errors.length ? stats.errors.slice(0, 3).join(" | ") : "",
          });
        }
      } catch (error) {
        // Never fail the webhook ack over a sync problem — the hourly job retries.
        console.error("Square payment sync from webhook failed:", error.message);
      }
    }

    // ---- Invoice payment sync (routed per-merchant to the seller who owns it) ----
    // When Square marks an invoice PAID, reflect it in the app: mark the linked
    // invoice Paid and (if no sale is linked yet) create a Custom Sale so the
    // revenue shows up. Idempotent — a replay or already-paid invoice is skipped.
    // Only the seller who owns this Square merchant is affected; the builder's
    // account and other sellers never see each other's data.
    if (eventType.startsWith("invoice.")) {
      const sqInv = payload.data?.object?.invoice || payload.data?.object;
      const squareInvoiceId = sqInv?.id;
      if (!squareInvoiceId) return Response.json({ success: true });

      const conn = await getConnectionByMerchant(base44, merchantId);
      if (!conn) return Response.json({ success: true });

      const fresh = await squareFetch(conn.access_token, `/v2/invoices/${squareInvoiceId}`);
      const inv = fresh && fresh.invoice;
      if (!inv) return Response.json({ success: true });

      const matches = await base44.asServiceRole.entities.Invoice.filter({
        square_invoice_id: squareInvoiceId,
      });
      if (!matches || matches.length === 0) return Response.json({ success: true });
      const appInv = matches[0];

      // An amount edited in Square (or repriced by Square) is written back so
      // both sides show the same total.
      const squareCents = await squareInvoiceTotalCents(conn.access_token, inv);
      const squareTotal = typeof squareCents === "number" ? Math.round(squareCents) / 100 : null;
      const totalChanged =
        squareTotal !== null && Math.abs(squareTotal - Number(appInv.total || 0)) > 0.005;
      const totalUpdate = totalChanged
        ? {
            total: squareTotal,
            balance_due: Math.max(
              0,
              Math.round((squareTotal - Number(appInv.amount_paid || 0)) * 100) / 100
            ),
          }
        : {};

      // Not paid yet — this event is just an amount edit made in Square.
      if (inv.status !== "PAID") {
        if (totalChanged) {
          await base44.asServiceRole.entities.Invoice.update(appInv.id, totalUpdate);
          await syncLinkedJobPrice(base44, appInv.owner_user_id, { ...appInv, total: squareTotal });
          console.log(
            `Invoice ${appInv.id} total synced from Square: ${appInv.total} -> ${squareTotal}`
          );
        }
        return Response.json({ success: true });
      }

      if (appInv.status === "Paid") return Response.json({ success: true });

      const update = {
        ...totalUpdate,
        status: "Paid",
        amount_paid: squareTotal ?? Number(appInv.total || 0),
        balance_due: 0,
      };

      if (!appInv.custom_sale_id) {
        const saleDate = appInv.invoice_date || new Date().toISOString().split("T")[0];
        const customSale = await base44.asServiceRole.entities.CustomSale.create({
          owner_user_id: appInv.owner_user_id,
          date: saleDate,
          vendor: appInv.customer_name || "",
          description: `${appInv.project_name || "Invoice"} — ${appInv.invoice_number || ""}`,
          payment_source: appInv.payment_method || "Square",
          pre_tax_amount: Number(appInv.subtotal || 0),
          sales_tax_collected: Number(appInv.tax_amount || 0),
          gross_sale: squareTotal ?? Number(appInv.total || 0),
          shipping_or_postage_cost: Number(appInv.shipping_cost || 0),
          notes: `Auto-created from Square-paid invoice ${appInv.invoice_number || ""}`,
        });
        update.custom_sale_id = customSale.id;
      }

      await base44.asServiceRole.entities.Invoice.update(appInv.id, update);
      console.log(`Invoice ${appInv.id} marked Paid from Square webhook (merchant ${merchantId})`);
      return Response.json({ success: true });
    }

    // ---- Subscription sync (builder SaaS billing) ----
    const squareSubscriptionId = payload.data?.object?.subscription?.id;
    if (!squareSubscriptionId) {
      return Response.json({ success: true }, { status: 200 });
    }

    const subscriptions = await base44.asServiceRole.entities.Subscription.filter({
      square_subscription_id: squareSubscriptionId,
    });

    if (subscriptions.length === 0) {
      console.warn(`No subscription found for Square ID: ${squareSubscriptionId}`);
      return Response.json({ success: true }, { status: 200 });
    }

    const subscription = subscriptions[0];
    const squareData = payload.data?.object?.subscription;

    let updateData = {};
    if (eventType === "subscription.created") {
      updateData = {
        status: "active",
        square_subscription_id: squareSubscriptionId,
        current_period_start: squareData.start_date,
        current_period_end: squareData.billing_anchor_date,
      };
    } else if (eventType === "subscription.updated") {
      const squareStatus = squareData.state;
      if (squareStatus === "ACTIVE") {
        updateData = {
          status: "active",
          current_period_start: squareData.start_date,
          current_period_end: squareData.billing_anchor_date,
          grace_period_end: null,
        };
      } else if (squareStatus === "CANCELED") {
        updateData = { status: "canceled", canceled_at: new Date().toISOString() };
      }
      if (squareData.payment_method?.card?.card_status === "FAILED") {
        updateData = {
          status: "payment_failed",
          grace_period_end: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
        };
      }
    } else if (eventType === "subscription.deleted") {
      updateData = { status: "canceled", canceled_at: new Date().toISOString() };
    }

    if (Object.keys(updateData).length > 0) {
      if (updateData.status && subscription.status === updateData.status) {
        console.log(`Subscription ${subscription.id} already ${updateData.status}, skipping duplicate webhook`);
        return Response.json({ success: true }, { status: 200 });
      }
      await base44.asServiceRole.entities.Subscription.update(subscription.id, updateData);
      console.log(`Updated subscription ${subscription.id}:`, updateData);
    }

    return Response.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error("Webhook error:", error.message);
    return Response.json({ error: error.message }, { status: 500 });
  }
}