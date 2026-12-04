import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { requireAdmin } from '../../shared/adminAuth.ts';

/**
 * Deletes a promo code. Promo codes are admin-only data, so this runs behind the
 * same verified-admin gate as createPromoCode rather than letting the browser
 * delete records directly.
 */
export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);

    const auth = await requireAdmin(base44);
    if (auth.error) {
      return Response.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json().catch(() => ({}));
    const id = body?.id;
    if (!id) {
      return Response.json({ error: 'Promo code id is required' }, { status: 400 });
    }

    console.log(`[AUDIT] deletePromoCode ${id} by user ${auth.user.id} (${auth.user.email || 'no email'})`);

    await base44.asServiceRole.entities.PromoCode.delete(id);

    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}