import { and, desc, eq } from 'drizzle-orm';

import { db } from '@/db';
import { jobActions } from '@/db/schema';
import type { JobAction, MatchedJob } from '@/lib/types';

/** job id → action, for rendering card state on a page of digest jobs. */
export async function getJobActionMap(userId: string): Promise<Map<string, JobAction>> {
  const rows = await db
    .select({ jobId: jobActions.jobId, action: jobActions.action })
    .from(jobActions)
    .where(eq(jobActions.userId, userId));
  return new Map(rows.map(r => [r.jobId, r.action]));
}

/** Saved jobs, newest save first, as the snapshots taken at save time. */
export async function getSavedJobs(userId: string): Promise<MatchedJob[]> {
  const rows = await db
    .select({ job: jobActions.job })
    .from(jobActions)
    .where(and(eq(jobActions.userId, userId), eq(jobActions.action, 'saved')))
    .orderBy(desc(jobActions.createdAt));
  return rows.map(r => r.job);
}

/**
 * Every job this user has saved or dismissed, for the digest's exclusion set.
 * Ids only — the snapshots stay in Postgres.
 */
export async function actedOnJobIds(userId: string): Promise<string[]> {
  const rows = await db
    .select({ jobId: jobActions.jobId })
    .from(jobActions)
    .where(eq(jobActions.userId, userId));
  return rows.map(r => r.jobId);
}
