import { createHmac, timingSafeEqual } from 'node:crypto';

import { appUrl } from '@/lib/app-url';

/**
 * Signed, login-free unsubscribe links for the digest email.
 *
 * The token is an HMAC of the user id, so a link can't be forged for someone
 * else and needs no DB lookup to check. It never expires: an unsubscribe link
 * in a months-old email still has to work (CAN-SPAM, and Gmail/Yahoo's bulk
 * sender rules).
 *
 * Keyed by UNSUBSCRIBE_SECRET, falling back to CRON_SECRET with a domain
 * label, the same pattern RATE_LIMIT_SALT uses. Rotating the key breaks every
 * link already sent, so set UNSUBSCRIBE_SECRET explicitly if you ever plan to
 * rotate CRON_SECRET.
 */

const LABEL = 'job-cannon:unsubscribe:v1:';

function secret(): string | null {
  return process.env.UNSUBSCRIBE_SECRET || process.env.CRON_SECRET || null;
}

function sign(userId: string, key: string): string {
  return createHmac('sha256', key).update(LABEL + userId).digest('base64url');
}

export function unsubscribeToken(userId: string): string | null {
  const key = secret();
  return key ? sign(userId, key) : null;
}

export function verifyUnsubscribeToken(userId: string, token: string): boolean {
  const key = secret();
  if (!key || !userId || !token) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(sign(userId, key));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type UnsubscribeLinks = {
  /** Human link for the email footer: a confirm page, safe to prefetch. */
  pageUrl: string;
  /** RFC 8058 one-click target for the List-Unsubscribe header (POST only). */
  oneClickUrl: string;
};

/** Null when no signing key is configured, so callers can fall back. */
export function unsubscribeLinks(userId: string): UnsubscribeLinks | null {
  const t = unsubscribeToken(userId);
  if (!t) return null;
  const qs = `u=${encodeURIComponent(userId)}&t=${encodeURIComponent(t)}`;
  return {
    pageUrl: appUrl(`/unsubscribe?${qs}`),
    oneClickUrl: appUrl(`/api/unsubscribe?${qs}`),
  };
}
