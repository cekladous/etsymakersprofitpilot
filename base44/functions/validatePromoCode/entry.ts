import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { checkPromoCode } from "../../shared/promoValidation.ts";

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();

    if (!user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { code, planId } = await req.json().catch(() => ({}));

    if (!code) {
      return Response.json({ error: 'Code required' }, { status: 400 });
    }

    // Find the promo code
    const promoCodes = await base44.asServiceRole.entities.PromoCode.filter({
      code: code.toUpperCase(),
      is_active: true
    });

    if (promoCodes.length === 0) {
      return Response.json({ valid: false, error: 'Invalid promo code' }, { status: 200 });
    }

    const promo = promoCodes[0];

    // Active / expiry (end of day) / usage / plan — one shared ruleset.
    const check = checkPromoCode(promo, { planId });
    if (!check.valid) {
      const messages = {
        not_found: 'Invalid promo code',
        inactive: 'Invalid promo code',
        expired: 'Promo code has expired',
        usage_limit: 'Promo code usage limit reached',
        plan_mismatch: `Promo code is for ${promo.plan_id}, not ${planId}`,
      };
      return Response.json({ valid: false, error: messages[check.reason] }, { status: 200 });
    }

    return Response.json({
      valid: true,
      id: promo.id,
      code: promo.code,
      description: promo.description,
      discount_type: promo.discount_type,
      discount_value: promo.discount_value,
      duration_months: promo.duration_months,
      plan_id: promo.plan_id
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
});