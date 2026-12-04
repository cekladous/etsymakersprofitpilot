import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { nextInvoiceNumber as allocateInvoiceNumber } from "../../shared/invoiceNumbering.ts";

/**
 * Hands the signed-in seller the next free invoice number.
 * Used by the manual "Create Invoice" form so it draws from the same allocator
 * as the quote-to-invoice conversion instead of rolling its own random suffix.
 */
export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const invoiceNumber = await allocateInvoiceNumber(base44, user.id);
    return Response.json({ invoice_number: invoiceNumber });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}