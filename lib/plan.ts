import { hasActiveSubscription, type Subscription } from '@/db/schema';

/**
 * Which tier a subscription is on. Pure — no `server-only`, so tests and
 * client components can import it.
 *
 * The tier is derived from the Stripe price id rather than stored, for the
 * same reason `hasActiveSubscription` is derived from dates: the webhook
 * already keeps `subscriptions.price_id` current (including plan switches made
 * in the Customer Portal), so there is no second column to drift.
 *
 * Anything that isn't the configured Pro price is Basic. That makes a missing
 * env var fail closed: Pro features switch off, the digest keeps working.
 */
export type Plan = 'basic' | 'pro';

export function proPriceIds(): string[] {
  return [process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_MONTHLY].filter(
    (id): id is string => typeof id === 'string' && id.length > 0,
  );
}

export function planFromPriceId(priceId: string | null | undefined): Plan {
  if (!priceId) return 'basic';
  return proPriceIds().includes(priceId) ? 'pro' : 'basic';
}

/**
 * The entitlement check for Pro-only features (application kits, the answer
 * bank). Same access window as `hasActiveSubscription` — trialing, active, or
 * canceled-but-paid-through — and on the Pro price.
 */
export function hasProAccess(sub: Subscription | null | undefined): boolean {
  return hasActiveSubscription(sub) && planFromPriceId(sub?.priceId) === 'pro';
}
