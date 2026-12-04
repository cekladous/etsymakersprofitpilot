import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { checkPromoCode } from "../../shared/promoValidation.ts";

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();

    if (!user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { code } = await req.json();

    if (!code) {
      return Response.json({ error: 'Code required' }, { status: 400 });
    }

    // SECURITY: This endpoint is validation-only — it does NOT increment
    // current_uses. A use is consumed only once a payment for the code is
    // confirmed, never when a checkout link is merely created, so an
    // authenticated user cannot exhaust a limited code without paying.
    const promoCodes = await base44.asServiceRole.entities.PromoCode.filter({
      code: code.toUpperCase()
    });

    if (promoCodes.length === 0) {
      return Response.json({ error: 'Promo code not found' }, { status: 404 });
    }

    const promo = promoCodes[0];

    // Active / expiry (end of day) / usage / plan — one shared ruleset.
    const check = checkPromoCode(promo);
    if (!check.valid) {
      const messages = {
        not_found: 'Promo code not found',
        inactive: 'Promo code is no longer active',
        expired: 'Promo code has expired',
        usage_limit: 'Promo code usage limit reached',
        plan_mismatch: 'Promo code is for a different plan',
      };
      return Response.json({ error: messages[check.reason] }, { status: 410 });
    }

    return Response.json({
      success: true,
      discount_type: promo.discount_type,
      discount_value: promo.discount_value,
      duration_months: promo.duration_months,
      plan_id: promo.plan_id
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
});