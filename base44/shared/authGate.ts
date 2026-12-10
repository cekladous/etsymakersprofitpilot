/**
 * One place where a seller-triggered function decides whether the caller is
 * signed in.
 *
 * A lapsed session is a 401 carrying a plain message, never a 500. Without this
 * the SDK's auth rejection falls into the function's catch block, which answers
 * 500 with the raw SDK text, and every surface shows the browser's generic
 * "Request failed with status code 500" instead of telling the seller to sign in
 * again.
 */

export const SESSION_EXPIRED_MESSAGE = "Your session expired. Please sign in again.";

/**
 * Resolves the caller, turning only a 401 into null. A 429 or an outage still
 * rejects, so a real failure is never mistaken for a signed-out seller.
 */
export async function currentUser(base44) {
  return await base44.auth
    .me()
    .catch((e) => (e.status === 401 ? null : Promise.reject(e)));
}

/** The single 401 body every seller-triggered function returns. */
export function sessionExpiredResponse() {
  return Response.json(
    {
      error: SESSION_EXPIRED_MESSAGE,
      code: "session_expired",
      sign_in_required: true,
    },
    { status: 401 }
  );
}

/**
 * Usage:
 *   const { user, response } = await requireUser(base44);
 *   if (response) return response;
 */
export async function requireUser(base44) {
  const user = await currentUser(base44);
  if (!user) {
    console.error("[authGate] rejected a call: no signed-in user (401 session_expired)");
    return { response: sessionExpiredResponse() };
  }
  return { user };
}