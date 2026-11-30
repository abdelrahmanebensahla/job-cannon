import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';

import { hasActiveSubscription } from '@/db/schema';
import { planFromPriceId } from '@/lib/plan';
import { getStripe, resolvePriceId } from '@/lib/stripe/client';
import { getCurrentSubscription, syncSubscriptionFromStripe } from '@/lib/stripe/subscription';

export const runtime = 'nodejs';

type UpgradeResponse = { ok: true } | { ok: false; error: string };

function fail(error: string, status = 400): NextResponse<UpgradeResponse> {
  return NextResponse.json({ ok: false, error }, { status });
}

/**
 * Basic → Pro for an existing subscriber, in place.
 *
 * Checkout refuses a second subscription (`already_subscribed`), and the
 * Customer Portal only offers plan switches that someone configured in the
 * Stripe dashboard. Swapping the price on the existing subscription item
 * avoids both: one click, prorated, same customer, same trial if one is
 * running.
 *
 * The DB row is synced from Stripe's response right away so the Pro pages
 * open on the next navigation; the `customer.subscription.updated` webhook
 * then lands the same values (the upsert is idempotent).
 */
export async function POST(): Promise<NextResponse<UpgradeResponse>> {
  const { userId } = await auth();
  if (!userId) return fail('unauthorized', 401);

  const sub = await getCurrentSubscription(userId);
  if (!sub || !hasActiveSubscription(sub) || sub.status === 'canceled') {
    // A canceled sub can't be updated in Stripe; they start fresh at checkout.
    return fail('no_active_subscription', 409);
  }
  if (planFromPriceId(sub.priceId) === 'pro') return NextResponse.json({ ok: true });

  let proPrice: string;
  try {
    proPrice = resolvePriceId('pro_monthly');
  } catch (e) {
    console.error('Pro price not configured:', e);
    return fail('price_not_configured', 500);
  }

  try {
    const stripe = getStripe();
    const current = await stripe.subscriptions.retrieve(sub.id);
    const item = current.items.data[0];
    if (!item) return fail('no_subscription_item', 500);

    const updated = await stripe.subscriptions.update(sub.id, {
      items: [{ id: item.id, price: proPrice }],
      proration_behavior: 'create_prorations',
      metadata: { ...current.metadata, userId },
    });
    await syncSubscriptionFromStripe(updated, userId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('Stripe upgrade failed:', e);
    return fail('stripe_upgrade_failed', 502);
  }
}
