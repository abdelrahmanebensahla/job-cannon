import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { and, eq, gt, gte, inArray, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { dailyDigests, matchPreferences, resumes, subscriptions, users } from '@/db/schema';
import { rankJobs } from '@/lib/ai/rank';
import { actedOnJobIds } from '@/lib/job-actions';
import { loadJobs, preFilter } from '@/lib/jobs';
import { daysAgoInET, todayInET } from '@/lib/date';
import { sendDigestEmail } from '@/lib/email/send-digest';
import { kitJobIds } from '@/lib/kits';
import {
  applyPreferences,
  filterByPreferences,
  toPreferences,
  type MatchPreferences,
} from '@/lib/preferences';
import { pruneExpiredRateLimits } from '@/lib/rate-limit';
import { pruneExpiredDigests } from '@/lib/retention';
import type { MatchedJob, Profile } from '@/lib/types';

export const runtime = 'nodejs';
// Vercel Pro: 300s. On Hobby this is capped at 60s — if you're on Hobby
// either upgrade or drop the ranking pool further / batch users across
// multiple cron invocations (out of scope for v1).
export const maxDuration = 300;

const RANK_CANDIDATE_POOL = 30; // smaller than MVP's 50 — per-user cost matters
const CONCURRENCY = 5;

/**
 * How far back to look when excluding jobs a subscriber has already been sent.
 * Without this the digest re-serves yesterday's list: the corpus turns over
 * slowly, the profile doesn't change, and preFilter is deterministic.
 */
const DEDUPE_WINDOW_DAYS = 14;

type Eligible = {
  userId: string;
  email: string;
  profile: Profile;
  preferences: MatchPreferences;
  emailsPaused: boolean;
};

// 'paused': ranked and stored (the dashboard still shows it), email withheld
// because the user unsubscribed from digest emails.
type UserStatus = 'sent' | 'resent' | 'skipped' | 'paused' | 'inserted_no_email' | 'error';

// Deliberately carries no email address: this payload is returned to whoever
// holds CRON_SECRET and echoed into Vercel's logs. userId identifies the row
// without putting the whole subscriber list into log retention.
type CronUserResult = {
  userId: string;
  status: UserStatus;
  error?: string;
};

type CronResponse =
  | {
      ok: true;
      processed: number;
      sent: number;
      resent: number;
      paused: number;
      errors: number;
      skipped: number;
      pruned: number;
      digestDate: string;
      details: CronUserResult[];
    }
  | { ok: false; error: string };

function fail(error: string, status = 400): NextResponse<CronResponse> {
  return NextResponse.json({ ok: false, error }, { status });
}

async function eligibleSubscribers(): Promise<Eligible[]> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      profile: resumes.profile,
      prefLocations: matchPreferences.locations,
      prefRemote: matchPreferences.remote,
      prefSeniority: matchPreferences.seniority,
      prefExcludedTerms: matchPreferences.excludedTerms,
      pausedAt: users.digestEmailsPausedAt,
    })
    .from(users)
    .innerJoin(subscriptions, eq(subscriptions.userId, users.id))
    .innerJoin(resumes, and(eq(resumes.userId, users.id), eq(resumes.isActive, true)))
    // Left join: most users never set preferences, and no row = no overrides.
    .leftJoin(matchPreferences, eq(matchPreferences.userId, users.id))
    // Mirror hasActiveSubscription (db/schema.ts): trialing/active qualify, and
    // a canceled sub whose paid period hasn't elapsed still qualifies — they
    // paid through currentPeriodEnd, so they keep getting digests until then.
    .where(
      or(
        inArray(subscriptions.status, ['trialing', 'active']),
        and(eq(subscriptions.status, 'canceled'), gt(subscriptions.currentPeriodEnd, new Date())),
      ),
    );

  // A user with multiple active subs (rare but possible) shows up multiple
  // times. Collapse to one row per userId.
  const seen = new Map<string, Eligible>();
  for (const r of rows) {
    if (seen.has(r.userId)) continue;
    seen.set(r.userId, {
      userId: r.userId,
      email: r.email,
      profile: r.profile,
      // All-null columns from the left join (no row) normalise to "no overrides".
      preferences: toPreferences({
        locations: r.prefLocations,
        remote: r.prefRemote,
        seniority: r.prefSeniority,
        excludedTerms: r.prefExcludedTerms,
      }),
      emailsPaused: r.pausedAt !== null,
    });
  }
  return [...seen.values()];
}

/**
 * Job ids this user has been sent recently. Unnested in Postgres rather than
 * pulled over the wire — the ids are a few KB, the digests holding them are
 * megabytes of JSONB.
 */
async function recentlySentJobIds(userId: string): Promise<Set<string>> {
  const cutoff = daysAgoInET(DEDUPE_WINDOW_DAYS);
  const rows = await db
    .select({ id: sql<string>`jsonb_array_elements(${dailyDigests.jobs})->>'id'` })
    .from(dailyDigests)
    .where(and(eq(dailyDigests.userId, userId), gte(dailyDigests.digestDate, cutoff)));
  return new Set(rows.map(r => r.id).filter(Boolean));
}

/**
 * Union of the two exclusion sources. Each lookup fails open on its own:
 * dedupe is a quality feature, not a correctness one, so a lookup failure
 * should degrade to a possibly-repetitive digest, not to no digest at all —
 * and one source failing shouldn't throw away the other.
 */
async function excludedJobIds(userId: string): Promise<Set<string>> {
  const [sent, acted, kits] = await Promise.allSettled([
    recentlySentJobIds(userId),
    actedOnJobIds(userId),
    // Jobs a Pro user already built a kit for (applied, skipped or drafting)
    // never come back, even after the dedupe window.
    kitJobIds(userId),
  ]);
  const exclude = new Set<string>();
  if (sent.status === 'fulfilled') sent.value.forEach(id => exclude.add(id));
  else console.warn(`[cron] dedupe lookup failed for user ${userId}:`, sent.reason);
  if (acted.status === 'fulfilled') acted.value.forEach(id => exclude.add(id));
  else console.warn(`[cron] job-action lookup failed for user ${userId}:`, acted.reason);
  if (kits.status === 'fulfilled') kits.value.forEach(id => exclude.add(id));
  else console.warn(`[cron] kit exclusion lookup failed for user ${userId}:`, kits.reason);
  return exclude;
}

async function markSent(id: string): Promise<void> {
  await db.update(dailyDigests).set({ sentAt: new Date() }).where(eq(dailyDigests.id, id));
}

async function processUser(
  user: Eligible,
  allJobs: Awaited<ReturnType<typeof loadJobs>>,
  digestDate: string,
): Promise<{ status: UserStatus; error?: string }> {
  // 1. Idempotency — but only a digest that actually *reached* the subscriber
  //    counts as done. A row with sentAt = null means the ranking survived and
  //    the email didn't, so re-attempt the send from the stored jobs (no
  //    re-rank; we already paid for it). Previously the mere existence of the
  //    row made every later run skip the user, and they lost that day for good.
  const [existing] = await db
    .select({ id: dailyDigests.id, sentAt: dailyDigests.sentAt, jobs: dailyDigests.jobs })
    .from(dailyDigests)
    .where(and(eq(dailyDigests.userId, user.userId), eq(dailyDigests.digestDate, digestDate)))
    .limit(1);

  if (existing?.sentAt) return { status: 'skipped' };

  if (existing) {
    if (user.emailsPaused) return { status: 'paused' };
    try {
      await sendDigestEmail({
        userId: user.userId,
        to: user.email,
        digestDate,
        jobs: existing.jobs as MatchedJob[],
      });
      await markSent(existing.id);
      return { status: 'resent' };
    } catch (e) {
      return { status: 'inserted_no_email', error: e instanceof Error ? e.message : 'unknown' };
    }
  }

  // 2. Pre-filter + rank, excluding what they've already seen this fortnight
  //    and anything they've saved or dismissed (no window — dismissed means
  //    never again, and a saved job is already on their list).
  const exclude = await excludedJobIds(user.userId);

  // Preferences: hard vetoes come off the corpus first, then the profile the
  // filter and the ranker both see carries the user's overrides.
  const profile = applyPreferences(user.profile, user.preferences);
  const pool = filterByPreferences(allJobs, user.preferences);
  const candidates = preFilter(pool, profile, exclude).slice(0, RANK_CANDIDATE_POOL);

  let ranked: MatchedJob[];
  try {
    ranked = await rankJobs(profile, candidates);
  } catch (e) {
    return { status: 'error', error: `rank_failed:${e instanceof Error ? e.message : 'unknown'}` };
  }
  const top10 = ranked.slice(0, 10);

  // 3. Persist before sending, so a failed email leaves recoverable work
  //    rather than discarding a ranking we already paid Claude for.
  let insertedId: string;
  try {
    const [inserted] = await db
      .insert(dailyDigests)
      .values({ userId: user.userId, digestDate, jobs: top10 })
      .onConflictDoNothing({ target: [dailyDigests.userId, dailyDigests.digestDate] })
      .returning({ id: dailyDigests.id });
    if (!inserted) return { status: 'skipped' }; // someone else won the race
    insertedId = inserted.id;
  } catch (e) {
    return { status: 'error', error: `insert_failed:${e instanceof Error ? e.message : 'unknown'}` };
  }

  // 4. Send email + mark sentAt. A paused user still paid for the ranking, so
  //    it stays on their dashboard; only the email is withheld. sentAt stays
  //    null, which the dashboard reads as "email paused".
  if (user.emailsPaused) return { status: 'paused' };
  try {
    await sendDigestEmail({ userId: user.userId, to: user.email, digestDate, jobs: top10 });
    await markSent(insertedId);
    return { status: 'sent' };
  } catch (e) {
    console.error(`Email send failed for user ${user.userId}:`, e);
    return { status: 'inserted_no_email', error: e instanceof Error ? e.message : 'unknown' };
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function next(): Promise<void> {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await worker(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => next()));
  return results;
}

/**
 * Retention sweep. Enforces the 30-day promise in the privacy policy and
 * clears spent rate-limit counters. Never allowed to fail the run — it comes
 * after every send, so a prune error can't cost anyone their digest.
 */
async function prune(): Promise<number> {
  try {
    const pruned = await pruneExpiredDigests();
    await pruneExpiredRateLimits();
    return pruned;
  } catch (e) {
    console.error('[cron] prune failed:', e);
    return 0;
  }
}

async function run(): Promise<NextResponse<CronResponse>> {
  const digestDate = todayInET();
  const startedAt = Date.now();

  const subscribers = await eligibleSubscribers();
  console.log(`[cron] ${subscribers.length} eligible subscribers for ${digestDate}`);

  if (subscribers.length === 0) {
    return NextResponse.json({
      ok: true,
      processed: 0,
      sent: 0,
      resent: 0,
      paused: 0,
      errors: 0,
      skipped: 0,
      pruned: await prune(),
      digestDate,
      details: [],
    });
  }

  const allJobs = await loadJobs();

  const rawResults = await runWithConcurrency(subscribers, CONCURRENCY, async user => {
    try {
      const r = await processUser(user, allJobs, digestDate);
      return { userId: user.userId, ...r };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'unknown';
      console.error(`processUser threw for user ${user.userId}:`, e);
      return { userId: user.userId, status: 'error' as const, error: msg };
    }
  });

  const details: CronUserResult[] = rawResults.map(r => ({
    userId: r.userId,
    status: r.status,
    error: r.error,
  }));

  const sent = details.filter(r => r.status === 'sent').length;
  const resent = details.filter(r => r.status === 'resent').length;
  const skipped = details.filter(r => r.status === 'skipped').length;
  const paused = details.filter(r => r.status === 'paused').length;
  const errors = details.filter(r => r.status === 'error' || r.status === 'inserted_no_email').length;

  const pruned = await prune();

  const ms = Date.now() - startedAt;
  console.log(
    `[cron] processed=${subscribers.length} sent=${sent} resent=${resent} paused=${paused} skipped=${skipped} errors=${errors} pruned=${pruned} in ${ms}ms`,
  );

  return NextResponse.json({
    ok: true,
    processed: subscribers.length,
    sent,
    resent,
    paused,
    errors,
    skipped,
    pruned,
    digestDate,
    details,
  });
}

/**
 * Constant-time bearer check. The plain `===` it replaces was never a
 * realistic timing attack over HTTPS, but `timingSafeEqual` costs nothing and
 * removes the question. Lengths are compared first — it throws on a mismatch.
 */
function authorized(request: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const header = request.headers.get('authorization');
  if (!header) return false;

  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${expected}`);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function GET(request: Request): Promise<NextResponse<CronResponse>> {
  if (!authorized(request)) return fail('unauthorized', 401);
  return run();
}

// Vercel Cron sends GET by default but accept POST too for manual triggers.
export async function POST(request: Request): Promise<NextResponse<CronResponse>> {
  if (!authorized(request)) return fail('unauthorized', 401);
  return run();
}
