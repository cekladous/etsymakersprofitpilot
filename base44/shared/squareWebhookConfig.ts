/**
 * Single source of truth for the Square webhook endpoint.
 *
 * Square signs `notificationUrl + rawBody` with the subscription's signature key,
 * so the URL used to verify an incoming event (squareWebhook) and the URL sent when
 * registering the subscription (squareWebhookSetup) MUST be the exact same string —
 * a single character difference makes every genuine event fail verification.
 * Both functions import this constant; never inline the URL anywhere else.
 */
export const SQUARE_WEBHOOK_URL = "https://makersprofitpilot.base44.app/functions/squareWebhook";

/** Header Square uses for the HMAC-SHA256 signature of notificationUrl + body. */
export const SQUARE_SIGNATURE_HEADER = "x-square-hmacsha256-signature";