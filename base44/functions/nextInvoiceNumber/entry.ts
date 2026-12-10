import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { requireUser } from "../../shared/authGate.ts";
import { nextInvoiceNumber as allocateInvoiceNumber } from "../../shared/invoiceNumbering.ts";

/**
 * Hands the signed-in seller the next free invoice number.
 * Used by the manual "Create Invoice" form so it draws from the same allocator
 * as the quote-to-invoice conversion instead of rolling its own random suffix.
 */
export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const { user, response } = await requireUser(base44);
    if (response) return response;

    const invoiceNumber = await allocateInvoiceNumber(base44, user.id);
    return Response.json({ invoice_number: invoiceNumber });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}