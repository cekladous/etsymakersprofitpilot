import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

const SYSTEM_FIELDS = ['id', 'created_date', 'updated_date', 'created_by_id'];
const CHUNK_SIZE = 100;
const PAGE_LIMIT = 500;
const MAX_RECORDS = 5000;

function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// Carry every stored field over to the replacement record. Only platform-managed
// system fields are dropped; anything else the record holds is preserved.
function toPayload(record, ownerUserId) {
  const payload = {};
  // Some legacy records kept their values under a nested `data` object.
  if (record.data && typeof record.data === 'object' && !Array.isArray(record.data)) {
    for (const [key, value] of Object.entries(record.data)) {
      if (!SYSTEM_FIELDS.includes(key) && key !== 'data') payload[key] = value;
    }
  }
  for (const [key, value] of Object.entries(record)) {
    if (!SYSTEM_FIELDS.includes(key) && key !== 'data') payload[key] = value;
  }
  payload.owner_user_id = ownerUserId;
  return payload;
}

async function discard(base44, ids) {
  if (!ids.length) return;
  await Promise.allSettled(
    chunk(ids, CHUNK_SIZE).map((batch) => base44.asServiceRole.entities.CustomSale.deleteMany({ id: { $in: batch } }))
  );
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Re-verify admin role from the database — don't trust the role
    // from the auth token, which could be stale or tampered with.
    const userRecords = await base44.asServiceRole.entities.User.filter({ id: user.id });
    if (!userRecords[0] || userRecords[0].role !== 'admin') {
      return Response.json({ error: 'Forbidden: Admin access required' }, { status: 403 });
    }

    console.log(`[AUDIT] fixCustomSaleOwnership invoked by user ${user.id} (${user.email || 'no email'})`);

    // Owner-scoped, paginated read: never scan other sellers' records, and never
    // stop at the first page and silently miss this seller's older sales.
    const sales = [];
    let cursor = null;
    let truncated = false;
    do {
      const page = await base44.asServiceRole.entities.CustomSale.filter(
        { owner_user_id: user.id },
        cursor
          ? { sort: '-created_date', limit: PAGE_LIMIT, cursor }
          : { sort: '-created_date', limit: PAGE_LIMIT }
      );
      const items = Array.isArray(page) ? page : page.items || [];
      for (const item of items) {
        if (sales.length >= MAX_RECORDS) {
          truncated = true;
          break;
        }
        sales.push(item);
      }
      cursor = !Array.isArray(page) && page.has_more && !truncated ? page.next_cursor : null;
    } while (cursor);

    if (sales.length === 0) {
      return Response.json({
        message: 'No CustomSale records found for your account. If you expect sales here, they may need to be re-created from the original source (e.g., re-sync from Square or re-mark invoices as Paid).',
        found: 0,
        recreated: 0,
      });
    }

    const oldIds = sales.map((s) => s.id);
    const replacementByOldId = new Map();
    const createdIds = [];

    // Phase 1 — create the replacements. Nothing is deleted until every single
    // replacement exists, so a failure here leaves the originals untouched.
    try {
      for (const batch of chunk(sales, CHUNK_SIZE)) {
        const created = await base44.entities.CustomSale.bulkCreate(batch.map((s) => toPayload(s, user.id)));
        if (!Array.isArray(created) || created.length !== batch.length) {
          throw new Error('Not every replacement record could be created');
        }
        batch.forEach((original, index) => {
          const replacement = created[index];
          if (!replacement || !replacement.id) throw new Error('A replacement record came back without an id');
          replacementByOldId.set(original.id, replacement.id);
          createdIds.push(replacement.id);
        });
      }
    } catch (error) {
      await discard(base44, createdIds);
      return Response.json(
        { error: `Nothing was changed: ${error.message}`, found: sales.length, recreated: 0 },
        { status: 500 }
      );
    }

    // Phase 2 — re-point invoices that referenced the old ids, so the paid-invoice
    // guard in onInvoicePaid keeps recognising them and never double-books a sale.
    let relinked = 0;
    try {
      for (const batch of chunk(oldIds, CHUNK_SIZE)) {
        const page = await base44.asServiceRole.entities.Invoice.filter(
          { owner_user_id: user.id, custom_sale_id: { $in: batch } },
          { limit: PAGE_LIMIT }
        );
        const invoices = Array.isArray(page) ? page : page.items || [];
        const updates = invoices
          .map((invoice) => ({ id: invoice.id, custom_sale_id: replacementByOldId.get(invoice.custom_sale_id) }))
          .filter((update) => update.custom_sale_id);
        if (updates.length > 0) {
          await base44.asServiceRole.entities.Invoice.bulkUpdate(updates);
          relinked += updates.length;
        }
      }
    } catch (error) {
      await discard(base44, createdIds);
      return Response.json(
        { error: `Nothing was changed: ${error.message}`, found: sales.length, recreated: 0 },
        { status: 500 }
      );
    }

    // Phase 3 — only now remove the originals, addressed by their exact old ids so
    // the replacements (which share the same owner) are never touched.
    try {
      for (const batch of chunk(oldIds, CHUNK_SIZE)) {
        await base44.asServiceRole.entities.CustomSale.deleteMany({ id: { $in: batch } });
      }
    } catch (error) {
      return Response.json(
        {
          error: `Replacement records were created and invoices re-linked, but the original records could not be removed: ${error.message}`,
          found: sales.length,
          recreated: createdIds.length,
          deleted: 0,
          invoices_relinked: relinked,
        },
        { status: 500 }
      );
    }

    return Response.json({
      success: true,
      message: `Fixed ${createdIds.length} CustomSale record(s) under your account${relinked ? `, re-linked ${relinked} invoice(s)` : ''}.${truncated ? ` Only the most recent ${MAX_RECORDS} records were processed.` : ''}`,
      found: sales.length,
      recreated: createdIds.length,
      deleted: oldIds.length,
      invoices_relinked: relinked,
      truncated,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}