import Stripe from 'stripe';

let client: Stripe | null = null;

export function getStripe(): Stripe {
  if (!client) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
    client = new Stripe(key, {
      // No apiVersion — let the SDK pick the version it's typed against
      // (currently 2025-04-30+). Avoids us drifting from the type defs.
      typescript: true,
      appInfo: { name: 'Job Cannon', version: '0.1.0' },
    });
  }
  return client;
}

export const PRICE_KEYS = ['monthly', 'yearly', 'pro_monthly'] as const;
export type PriceKey = (typeof PRICE_KEYS)[number];

export function resolvePriceId(key: PriceKey): string {
  const id = {
    monthly: process.env.NEXT_PUBLIC_STRIPE_PRICE_MONTHLY,
    yearly: process.env.NEXT_PUBLIC_STRIPE_PRICE_YEARLY,
    pro_monthly: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_MONTHLY,
  }[key];
  if (!id) throw new Error(`price_not_configured:${key}`);
  return id;
}

export const TRIAL_PERIOD_DAYS = 7;
