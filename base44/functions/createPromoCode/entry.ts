import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { requireAdmin } from '../../shared/adminAuth.ts';

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const auth = await requireAdmin(base44);
    if (auth.error) {
      return Response.json({ error: auth.error }, { status: auth.status });
    }
    const user = auth.user;

    console.log(`[AUDIT] createPromoCode invoked by user ${user.id} (${user.email || 'no email'})`);

    const body = await req.json();

    // SECURITY: Whitelist only allowed fields — never pass the raw body to create()
    const allowedFields = ['code', 'plan_id', 'discount_type', 'discount_value', 'duration_months', 'max_uses', 'expires_at', 'is_active', 'description'];
    const sanitized = {};
    for (const key of allowedFields) {
      if (body[key] !== undefined) sanitized[key] = body[key];
    }

    // Store codes normalised so a lookup never depends on how they were typed.
    if (typeof sanitized.code === 'string') sanitized.code = sanitized.code.toUpperCase().trim();

    // Validate required fields
    if (!sanitized.code || !sanitized.plan_id) {
      return Response.json({ error: 'code and plan_id are required' }, { status: 400 });
    }

    // Always start with 0 uses — never trust client-provided current_uses
    sanitized.current_uses = 0;

    const promo = await base44.entities.PromoCode.create(sanitized);
    
    return Response.json({ success: true, data: promo });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
});