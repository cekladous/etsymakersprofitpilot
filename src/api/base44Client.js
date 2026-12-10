import { createClient } from '@base44/sdk';
import { appParams } from '@/lib/app-params';

const { appId, token, functionsVersion, appBaseUrl } = appParams;

//Create a client with authentication required
export const base44 = createClient({
  appId,
  token,
  functionsVersion,
  serverUrl: '',
  requiresAuth: false,
  appBaseUrl
});

// --- One gate for every backend function call ------------------------------
// The platform answers a call that carries no valid session with HTTP 500 and
// "You must be logged in to access this app". Left alone, each surface shows the
// browser's "Request failed with status code 500", which tells a seller nothing.
// This wrapper turns that, and a real 401 from a function, into one sign-in
// message, and otherwise surfaces the function's own error text instead of the
// bare status code. Every surface inherits it, so none has to invent its own.
export const SESSION_EXPIRED_MESSAGE = "Your session expired. Please sign in again.";

const responseBody = (err) => {
  const data = err?.response?.data;
  if (!data) return null;
  if (typeof data === "string") return { error: data };
  return data;
};

const isSessionExpired = (err) => {
  if (err?.response?.status === 401) return true;
  const body = responseBody(err);
  if (body?.code === "session_expired") return true;
  return /must be logged in/i.test(String(body?.error || body?.message || ""));
};

const invokeFunction = base44.functions.invoke.bind(base44.functions);
base44.functions.invoke = async (name, payload) => {
  try {
    return await invokeFunction(name, payload);
  } catch (err) {
    if (isSessionExpired(err)) {
      const expired = new Error(SESSION_EXPIRED_MESSAGE);
      expired.session_expired = true;
      expired.response = err?.response;
      throw expired;
    }
    const body = responseBody(err);
    const message = body?.error || body?.message;
    if (message && typeof message === "string") {
      const surfaced = new Error(message);
      surfaced.response = err?.response;
      throw surfaced;
    }
    throw err;
  }
};