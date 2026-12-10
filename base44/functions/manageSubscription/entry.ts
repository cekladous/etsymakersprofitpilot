import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { requireUser } from "../../shared/authGate.ts";
import { getEntitlements } from "../../shared/subscriptionGuard.ts";

/**
 * The seller's own subscription record, written from the verified session.
 *
 * The Subscription entity stays admin-only, so the browser cannot write it at
 * all. These two actions are the only paths a seller has:
 *
 *   { action: "change_plan", plan_id }  — move DOWN a tier (free / maker_plus /
 *                                         maker_pro). Upgrades are never granted
 *                                         here; they go through Checkout and the
 *                                         payment provider.
 *   { action: "record_import" }         — consume one monthly Etsy import, from
 *                                         a statement upload or an API sync.
 *
 * Nothing about the owner is read from the request body.
 */

const PLAN_RANK = { free: 0, maker_plus: 1, maker_pro: 2 };
const CHANGEABLE_PLANS = Object.keys(PLAN_RANK);

const todayISO = () => new Date().toISOString().slice(0, 10);

function oneYearFromNow() {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

async function loadOwnSubscription(base44, userId) {
  const rows = await base44.asServiceRole.entities.Subscription.filter({ owner_user_id: userId });
  return (rows && rows[0]) || null;
}

async function changePlan(base44, user, planId) {
  if (!CHANGEABLE_PLANS.includes(planId)) {
    return Response.json({ error: 'Unknown plan' }, { status: 400 });
  }

  const existing = await loadOwnSubscription(base44, user.id);
  const currentPlan = existing?.plan_id || 'free';

  // A downgrade only. Granting a paid tier is the payment provider's job, so a
  // hand-written call to this action can never hand out a paid plan.
  if (PLAN_RANK[planId] > PLAN_RANK[currentPlan]) {
    return Response.json(
      { error: 'Upgrades go through checkout, not here.' },
      { status: 403 }
    );
  }

  const today = todayISO();
  const payload = {
    plan_id: planId,
    status: 'active',
    current_period_start: today,
    current_period_end: oneYearFromNow(),
    billing_notes: `Changed from ${currentPlan} to ${planId} on ${today}`,
  };

  const subscription = existing
    ? await base44.asServiceRole.entities.Subscription.update(existing.id, payload)
    : await base44.asServiceRole.entities.Subscription.create({ owner_user_id: user.id, ...payload });

  return Response.json({
    success: true,
    plan_id: planId,
    previous_plan_id: currentPlan,
    subscription_id: subscription?.id || existing?.id || null,
  });
}

async function recordImport(base44, user) {
  // Admins bypass plan limits everywhere else, so their usage is not counted.
  if (user.role === 'admin') {
    return Response.json({ success: true, counted: false, used: 0, limit: -1, allowed: true });
  }

  const entitlements = await getEntitlements(base44, user);
  const existing = entitlements.subscription;

  if (existing?.id) {
    await base44.asServiceRole.entities.Subscription.updateMany(
      { id: existing.id },
      { $inc: { imports_used_this_month: 1 } }
    );
  } else {
    await base44.asServiceRole.entities.Subscription.create({
      owner_user_id: user.id,
      plan_id: 'free',
      status: 'active',
      imports_used_this_month: 1,
    });
  }

  const used = Number(existing?.imports_used_this_month || 0) + 1;
  const limit = entitlements.features.monthly_imports;

  return Response.json({
    success: true,
    counted: true,
    used,
    limit,
    allowed: limit === -1 || used < limit,
  });
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const { user, response } = await requireUser(base44);
    if (response) return response;

    const body = await req.json().catch(() => ({}));

    if (body.action === 'change_plan') {
      const planId = typeof body.plan_id === 'string' ? body.plan_id.trim() : '';
      if (!planId) return Response.json({ error: 'plan_id is required' }, { status: 400 });
      return await changePlan(base44, user, planId);
    }

    if (body.action === 'record_import') {
      return await recordImport(base44, user);
    }

    return Response.json({ error: 'Unknown action' }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}