import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

const PLAN_IDS = ['maker_plus', 'maker_pro'];

function isExpired(expiresAt) {
  if (!expiresAt) return false;
  const expiry = new Date(String(expiresAt).slice(0, 10) + 'T23:59:59');
  return expiry < new Date();
}

function oneYearFromNow() {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    const planId = typeof body.planId === 'string' ? body.planId.trim() : '';

    if (!code || !planId) {
      return Response.json({ error: 'code and planId are required' }, { status: 400 });
    }
    if (!PLAN_IDS.includes(planId)) {
      return Response.json({ error: 'Unknown plan' }, { status: 400 });
    }

    // Re-read the code from the database. Nothing the browser sent is trusted,
    // including the plan, the usage counter and the code's active state.
    const promos = await base44.asServiceRole.entities.PromoCode.filter({ code });
    const promo = promos[0];

    if (!promo) {
      return Response.json({ error: 'Promo code not found' }, { status: 404 });
    }
    if (promo.is_active === false) {
      return Response.json({ error: 'This promo code is no longer active' }, { status: 410 });
    }
    if (isExpired(promo.expires_at)) {
      return Response.json({ error: 'This promo code has expired' }, { status: 410 });
    }
    const isLimited = promo.max_uses != null && promo.max_uses !== -1;
    if (isLimited && (promo.current_uses || 0) >= promo.max_uses) {
      return Response.json({ error: 'This promo code has reached its usage limit' }, { status: 409 });
    }
    if (promo.plan_id !== planId) {
      return Response.json({ error: 'This promo code is for a different plan' }, { status: 400 });
    }
    if (promo.discount_type !== 'free') {
      return Response.json({ error: 'This promo code cannot be redeemed for free activation' }, { status: 400 });
    }

    const today = new Date().toISOString().slice(0, 10);
    const grant = {
      plan_id: promo.plan_id,
      status: 'active',
      founders_pricing: true,
      current_period_start: today,
      current_period_end: oneYearFromNow(),
      billing_notes: 'Promo code ' + promo.code + ' redeemed ' + today,
    };

    // owner_user_id comes from the verified session, never from the request body.
    const existing = await base44.asServiceRole.entities.Subscription.filter({ owner_user_id: user.id });
    let subscription;
    if (existing[0]) {
      subscription = await base44.asServiceRole.entities.Subscription.update(existing[0].id, grant);
    } else {
      subscription = await base44.asServiceRole.entities.Subscription.create({
        owner_user_id: user.id,
        ...grant,
      });
    }

    // The use is consumed only after the plan was actually granted.
    await base44.asServiceRole.entities.PromoCode.update(promo.id, {
      current_uses: (promo.current_uses || 0) + 1,
    });

    return Response.json({
      success: true,
      plan_id: promo.plan_id,
      subscription_id: subscription?.id || existing[0]?.id || null,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}