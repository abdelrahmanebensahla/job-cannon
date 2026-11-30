import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { dailyDigests, hasActiveSubscription, jobActions } from '@/db/schema';
import { getCurrentSubscription } from '@/lib/stripe/subscription';
import { JobActionRequestSchema, type JobAction, type MatchedJob } from '@/lib/types';

export const runtime = 'nodejs';

type ActionResponse =
  | { ok: true; jobId: string; action: JobAction | null }
  | { ok: false; error: string };

function fail(error: string, status = 400): NextResponse<ActionResponse> {
  return NextResponse.json({ ok: false, error }, { status });
}

/**
 * The job as it appeared in one of this user's digests, or null if they were
 * never sent it. Looked up server-side rather than taken from the request so a
 * client can only act on jobs it was actually shown, and the snapshot we store
 * can't be forged. The `@>` containment filter narrows rows before the JSON
 * path pulls out the one element.
 */
async function findSentJob(userId: string, jobId: string): Promise<MatchedJob | null> {
  const [row] = await db
    .select({
      job: sql<MatchedJob | null>`jsonb_path_query_first(${dailyDigests.jobs}, '$[*] ? (@.id == $id)', jsonb_build_object('id', ${jobId}::text))`,
    })
    .from(dailyDigests)
    .where(
      and(
        eq(dailyDigests.userId, userId),
        sql`${dailyDigests.jobs} @> ${JSON.stringify([{ id: jobId }])}::jsonb`,
      ),
    )
    .orderBy(desc(dailyDigests.digestDate))
    .limit(1);
  return row?.job ?? null;
}

export async function POST(request: Request): Promise<NextResponse<ActionResponse>> {
  const { userId } = await auth();
  if (!userId) return fail('unauthorized', 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail('invalid_body');
  }
  const parsed = JobActionRequestSchema.safeParse(body);
  if (!parsed.success) return fail('invalid_body');
  const { jobId, action } = parsed.data;

  // Same gate as resume review: the dashboard layout gates the pages, but the
  // route can be called on its own.
  const sub = await getCurrentSubscription(userId);
  if (!hasActiveSubscription(sub)) return fail('not_subscribed', 403);

  if (action === null) {
    await db
      .delete(jobActions)
      .where(and(eq(jobActions.userId, userId), eq(jobActions.jobId, jobId)));
    return NextResponse.json({ ok: true, jobId, action: null });
  }

  const job = await findSentJob(userId, jobId);
  if (!job) return fail('job_not_found', 404);

  await db
    .insert(jobActions)
    .values({ userId, jobId, action, job })
    .onConflictDoUpdate({
      target: [jobActions.userId, jobActions.jobId],
      set: { action, createdAt: new Date() },
    });

  return NextResponse.json({ ok: true, jobId, action });
}
