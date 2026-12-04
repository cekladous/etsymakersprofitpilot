/**
 * Admin verification for backend functions.
 *
 * The role on an auth token is a snapshot from sign-in time: it can be stale (a
 * demoted admin keeps the old claim until the token refreshes) and it is not a
 * value this server should take on trust. A privilege gate therefore confirms
 * the role against the database.
 *
 * Every function that gates on "is this caller an admin" uses this module, so
 * there is one implementation to review instead of one per function.
 */

async function currentUser(base44) {
  try {
    return await base44.auth.me();
  } catch (error) {
    if (error?.status === 401) return null;
    throw error;
  }
}

/** True only when the user's stored role is admin. */
export async function isVerifiedAdmin(base44, user) {
  if (!user?.id) return false;
  const records = await base44.asServiceRole.entities.User.filter({ id: user.id });
  return records[0]?.role === 'admin';
}

/**
 * Gate for admin-only functions. Returns { user } when the caller is a verified
 * admin, otherwise { error, status } to be returned straight to the caller.
 */
export async function requireAdmin(base44) {
  const user = await currentUser(base44);
  if (!user) return { error: 'Unauthorized', status: 401 };

  if (!(await isVerifiedAdmin(base44, user))) {
    return { error: 'Forbidden: Admin access required', status: 403 };
  }

  return { user };
}