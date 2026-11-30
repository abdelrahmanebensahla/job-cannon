import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type { Subscription } from '@/db/schema';
import { hasProAccess, planFromPriceId } from '@/lib/plan';
import { toView, viewHasPro } from '@/lib/subscription-view';

// Who gets the paid-for-per-call Pro features. A false positive spends Claude
// money on a $8 seat; a false negative locks out a $19 customer.

const DAY_MS = 86_400_000;
const FUTURE = new Date(Date.now() + 30 * DAY_MS);
const PAST = new Date(Date.now() - 30 * DAY_MS);

function sub(overrides: Partial<Subscription> = {}): Subscription {
  return {
    id: 'sub_test',
    userId: 'user_test',
    stripeCustomerId: 'cus_test',
    status: 'active',
    priceId: 'price_pro',
    currentPeriodEnd: FUTURE,
    cancelAtPeriodEnd: false,
    createdAt: PAST,
    ...overrides,
  };
}

describe('plan', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_MONTHLY = 'price_pro';
  });
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_MONTHLY;
  });

  it('maps the configured Pro price to pro and anything else to basic', () => {
    assert.equal(planFromPriceId('price_pro'), 'pro');
    assert.equal(planFromPriceId('price_monthly'), 'basic');
    assert.equal(planFromPriceId(''), 'basic');
    assert.equal(planFromPriceId(null), 'basic');
  });

  it('fails closed when the Pro price env var is missing', () => {
    delete process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_MONTHLY;
    assert.equal(planFromPriceId('price_pro'), 'basic');
    assert.equal(planFromPriceId(''), 'basic');
  });

  it('grants Pro access on trialing, active, and canceled-but-paid-through Pro subs', () => {
    assert.equal(hasProAccess(sub({ status: 'trialing' })), true);
    assert.equal(hasProAccess(sub({ status: 'active' })), true);
    assert.equal(hasProAccess(sub({ status: 'canceled', currentPeriodEnd: FUTURE })), true);
  });

  it('denies Basic subs, lapsed Pro subs, and no sub', () => {
    assert.equal(hasProAccess(sub({ priceId: 'price_monthly' })), false);
    assert.equal(hasProAccess(sub({ status: 'canceled', currentPeriodEnd: PAST })), false);
    assert.equal(hasProAccess(sub({ status: 'past_due' })), false);
    assert.equal(hasProAccess(null), false);
  });

  it('carries the plan onto the view for client-side rendering', () => {
    assert.equal(viewHasPro(toView(sub())), true);
    assert.equal(viewHasPro(toView(sub({ priceId: 'price_monthly' }))), false);
    assert.equal(viewHasPro(toView(sub({ status: 'canceled', currentPeriodEnd: PAST }))), false);
    assert.equal(viewHasPro(toView(null)), false);
  });
});
