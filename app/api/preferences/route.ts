import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';

import { db } from '@/db';
import { hasActiveSubscription, matchPreferences } from '@/db/schema';
import { ensureUser } from '@/lib/auth/ensure-user';
import { PreferencesInputSchema, type MatchPreferences } from '@/lib/preferences';
import { getCurrentSubscription } from '@/lib/stripe/subscription';

export const runtime = 'nodejs';

type PreferencesResponse =
  | { ok: true; preferences: MatchPreferences }
  | { ok: false; error: string; detail?: string };

function fail(error: string, status = 400, detail?: string): NextResponse<PreferencesResponse> {
  return NextResponse.json({ ok: false, error, ...(detail ? { detail } : {}) }, { status });
}

/**
 * Replace the caller's match preferences wholesale. The body is the full
 * preferences object (nulls clear an override), so there is no partial-update
 * ambiguity. Takes effect at the next daily digest; nothing is re-ranked here.
 */
export async function PUT(request: Request): Promise<NextResponse<PreferencesResponse>> {
  const { userId } = await auth();
  if (!userId) return fail('unauthorized', 401);

  // Preferences only steer the paid digest — gate like /api/review does, since
  // the route is callable without going through the dashboard layout.
  const sub = await getCurrentSubscription(userId);
  if (!hasActiveSubscription(sub)) return fail('not_subscribed', 403);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail('invalid_json');
  }

  const parsed = PreferencesInputSchema.safeParse(body);
  if (!parsed.success) return fail('invalid_preferences', 400, z.prettifyError(parsed.error));
  const prefs = parsed.data;

  try {
    await ensureUser(userId);
  } catch (e) {
    console.error('ensureUser failed:', e);
    return fail('user_not_provisioned', 500);
  }

  const values = {
    locations: prefs.locations,
    remote: prefs.remote,
    seniority: prefs.seniority,
    excludedTerms: prefs.excludedTerms,
    updatedAt: new Date(),
  };

  try {
    await db
      .insert(matchPreferences)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: matchPreferences.userId, set: values });
  } catch (e) {
    console.error('preferences upsert failed:', e);
    return fail('preferences_persist_failed', 500);
  }

  return NextResponse.json({ ok: true, preferences: prefs });
}
