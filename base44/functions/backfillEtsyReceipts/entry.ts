import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { isVerifiedAdmin } from '../../shared/adminAuth.ts';
import { getUserEtsyConnection, etsyRequest } from '../../shared/etsyOauth.ts';
import {
  buildOrder,
  buildFees,
  netForOrder,
  actualProcessingFees,
  isSquarePosReceipt,
} from '../../shared/etsyReceiptSync.ts';

/**
 * Historical Etsy receipts, January 2022 to December 2025, one page per call.
 *
 * 2026 sits deliberately outside the window: that year is already imported and
 * reconciled, and re-importing it would supersede records the seller has verified.
 * Inside the window nothing is rewritten either — a receipt whose id is already
 * stored is skipped untouched — so re-running any batch is always safe, and a run
 * that dies half way resumes from its own offset instead of starting over.
 *
 * The mapping is the app's existing one (etsyReceiptSync), so every rule that has
 * been fixed applies at import time rather than being repaired afterwards:
 *   - Square POS detected from payment_method "other", booked at the flat $0.20 fee
 *   - the discount applied once, through the receipt's own grand total
 *   - buyer name and line-item titles read from the receipt
 *   - Etsy's ship-by and shipped dates from the transactions
 *   - order_net computed, so cash-basis recognition has a net to recognise
 */

const WINDOW_FROM = '2022-01-01';
const WINDOW_TO = '2025-12-31';
const PAGE = 100;
const CONCURRENCY = 4;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function epoch(dateStr) {
  return Math.floor(new Date(`${dateStr}T00:00:00Z`).getTime() / 1000);
}

/**
 * The receipt list carries line items and refunds inline but not the payment
 * record, and the payment record is the only source of Etsy's real processing fee.
 * If it cannot be read the receipt is left for the next pass rather than written
 * with an estimated fee, so a rate limit can never quietly degrade the books.
 */
async function fetchPayments(token, shopId, receiptId) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { res, body } = await etsyRequest(
      token,
      `/v3/application/shops/${shopId}/receipts/${receiptId}/payments`
    );
    if (res.ok) return { ok: true, payments: body?.results || [] };
    if (res.status === 429) {
      const hint = /Retry after (\d+)/.exec(body?.error_description || '');
      await sleep(hint ? (Number(hint[1]) + 1) * 1000 : 1000 * (attempt + 1));
      continue;
    }
    // No payment record at all: an in-person Square sale, or one settled outside
    // Etsy Payments. That is a fact about the order rather than a failed read, and
    // buildFees books the Square POS flat fee from the receipt itself.
    if (res.status === 404) return { ok: true, payments: [], noPayment: true };
    return { ok: false, payments: [], status: res.status };
  }
  return { ok: false, payments: [], status: 429 };
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const payload = await req.json().catch(() => ({}));
    const targetUserId = payload.owner_user_id || user.id;
    if (targetUserId !== user.id && !(await isVerifiedAdmin(base44, user))) {
      return Response.json({ error: 'Forbidden' }, { status: 403 });
    }
    const offset = Math.max(0, Number(payload.offset) || 0);

    const conn = await getUserEtsyConnection(base44, targetUserId);
    if (!conn || !conn.shop_id) {
      return Response.json({ error: 'Etsy connection not active for this seller' }, { status: 400 });
    }
    const shopId = conn.shop_id;

    const settingsRows = await base44.asServiceRole.entities.Settings.filter({
      owner_user_id: targetUserId,
    });
    const settings = (settingsRows && settingsRows[0]) || {};

    const list = await etsyRequest(
      conn.access_token,
      `/v3/application/shops/${shopId}/receipts?min_created=${epoch(WINDOW_FROM)}&max_created=${
        epoch(WINDOW_TO) + 86399
      }&limit=${PAGE}&offset=${offset}&sort_on=created&sort_order=asc`
    );
    if (!list.res.ok) {
      return Response.json(
        {
          error: `Etsy receipts: HTTP ${list.res.status}`,
          detail: list.body?.error_description || list.body?.error || null,
        },
        { status: 502 }
      );
    }

    const receipts = list.body?.results || [];
    const total = Number(list.body?.count || 0);
    if (!receipts.length) {
      return Response.json({ done: true, offset, total, processed: 0, created: 0, skipped: 0, failed: 0 });
    }

    const ids = receipts.map((r) => String(r.receipt_id || r.order_id || '')).filter(Boolean);
    const existing = await base44.asServiceRole.entities.EtsyOrder.filter({
      owner_user_id: targetUserId,
      receipt_id: { $in: ids },
    });
    const present = new Set((existing || []).map((o) => String(o.receipt_id)));

    const prepared = [];
    const failed = [];
    let skipped = 0;
    let squarePos = 0;
    let estimated = 0;

    for (let i = 0; i < receipts.length; i += CONCURRENCY) {
      const chunk = receipts.slice(i, i + CONCURRENCY);
      const results = await Promise.all(
        chunk.map(async (receipt) => {
          const receiptId = String(receipt.receipt_id || receipt.order_id || '');
          if (!receiptId || present.has(receiptId)) return { skip: true };
          const pay = await fetchPayments(conn.access_token, shopId, receiptId);
          if (!pay.ok) return { failed: receiptId, status: pay.status };
          return { receipt, payments: pay.payments };
        })
      );

      for (const r of results) {
        if (r.skip) {
          skipped += 1;
          continue;
        }
        if (r.failed) {
          failed.push({ receipt_id: r.failed, status: r.status });
          continue;
        }
        const order = buildOrder(r.receipt, r.receipt.transactions || [], r.payments, targetUserId);
        const fees = buildFees(order, settings, actualProcessingFees(r.payments));
        order.order_net = netForOrder(order, fees);
        if (isSquarePosReceipt(r.receipt)) squarePos += 1;
        else if (fees.fee_source === 'estimated') estimated += 1;
        prepared.push({ order, fees });
      }
      await sleep(600);
    }

    let created = 0;
    if (prepared.length) {
      const orders = prepared.map((p) => p.order);
      const fees = prepared.map((p) => ({
        owner_user_id: targetUserId,
        order_id: p.order.order_id,
        ...p.fees,
      }));
      for (let i = 0; i < orders.length; i += 100) {
        await base44.asServiceRole.entities.EtsyOrder.bulkCreate(orders.slice(i, i + 100));
      }
      for (let i = 0; i < fees.length; i += 100) {
        await base44.asServiceRole.entities.OrderFee.bulkCreate(fees.slice(i, i + 100));
      }
      created = orders.length;
    }

    const nextOffset = offset + receipts.length;
    return Response.json({
      done: nextOffset >= total || receipts.length < PAGE,
      offset,
      next_offset: nextOffset,
      total,
      processed: receipts.length,
      created,
      skipped,
      failed: failed.length,
      failed_receipts: failed.slice(0, 20),
      square_pos: squarePos,
      estimated_fees: estimated,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}