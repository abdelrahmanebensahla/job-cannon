import 'server-only';
import { auth } from '@clerk/nextjs/server';

import { hasProAccess } from '@/lib/plan';
import { getCurrentSubscription } from '@/lib/stripe/subscription';

/**
 * Gate for Pro-only API routes. The dashboard layout only checks for *a*
 * subscription, so every Pro route re-checks the tier itself — the routes
 * spend money and can be called directly.
 */
export async function requirePro(): Promise<
  { ok: true; userId: string } | { ok: false; error: 'unauthorized' | 'not_pro'; status: 401 | 403 }
> {
  const { userId } = await auth();
  if (!userId) return { ok: false, error: 'unauthorized', status: 401 };
  const sub = await getCurrentSubscription(userId);
  if (!hasProAccess(sub)) return { ok: false, error: 'not_pro', status: 403 };
  return { ok: true, userId };
}
