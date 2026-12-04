/**
 * One promo-code ruleset, shared by every caller.
 *
 * Encodes the four rules that used to be copy-pasted with different answers:
 *  - active: an explicitly inactive code is rejected
 *  - expiry: a code is valid through the END of its expires_at day (bare
 *    `new Date("YYYY-MM-DD")` is midnight UTC, which rejected a code hours
 *    before its last valid day was over)
 *  - usage: max_uses === -1 (or unset) means unlimited
 *  - plan: checked only when the caller asks for a specific plan
 *
 * Returns a reason code rather than a message, so each caller keeps its own
 * wording and HTTP status while agreeing on the verdict.
 */
export function promoExpiryMoment(expiresAt) {
  if (!expiresAt) return null;
  const day = String(expiresAt).slice(0, 10);
  const expiry = new Date(`${day}T23:59:59`);
  return Number.isNaN(expiry.getTime()) ? null : expiry;
}

export function isPromoExpired(expiresAt, now = new Date()) {
  const expiry = promoExpiryMoment(expiresAt);
  return expiry ? expiry < now : false;
}

export function isPromoUsageExhausted(promo) {
  const max = promo?.max_uses;
  if (max === null || max === undefined || max === -1) return false;
  return (promo.current_uses || 0) >= max;
}

export function checkPromoCode(promo, { planId } = {}) {
  if (!promo) return { valid: false, reason: "not_found" };
  if (promo.is_active === false) return { valid: false, reason: "inactive" };
  if (isPromoExpired(promo.expires_at)) return { valid: false, reason: "expired" };
  if (isPromoUsageExhausted(promo)) return { valid: false, reason: "usage_limit" };
  if (planId && promo.plan_id !== planId) return { valid: false, reason: "plan_mismatch" };
  return { valid: true };
}