import 'server-only';
import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { answerBanks, applications, dailyDigests, resumes, type ApplicationRow } from '@/db/schema';
import { emptyFacts } from '@/lib/applications';
import type { AnswerBank, KitJob, MatchedJob, Profile } from '@/lib/types';

/**
 * DB reads for application kits. The pure rules live in lib/applications.ts.
 */

export async function getAnswerBank(userId: string): Promise<AnswerBank> {
  const [row] = await db
    .select({ facts: answerBanks.facts, stories: answerBanks.stories })
    .from(answerBanks)
    .where(eq(answerBanks.userId, userId))
    .limit(1);
  if (!row) return { facts: emptyFacts(), stories: [] };
  // Merge over empty facts so a key added after the row was written reads as ''.
  return { facts: { ...emptyFacts(), ...row.facts }, stories: row.stories };
}

/**
 * Kits are only built for jobs the user was matched with, looked up in their
 * own digests. That keeps the route off the ~44 MB `jobs.json` (no runtime
 * file read, no `outputFileTracingIncludes` entry) and means a kit can't be
 * pointed at an arbitrary job id. The digest stores the full job, description
 * included.
 */
export async function findMatchedJob(userId: string, jobId: string): Promise<MatchedJob | null> {
  const [row] = await db
    .select({ jobs: dailyDigests.jobs })
    .from(dailyDigests)
    .where(
      and(
        eq(dailyDigests.userId, userId),
        sql`${dailyDigests.jobs} @> ${JSON.stringify([{ id: jobId }])}::jsonb`,
      ),
    )
    .orderBy(desc(dailyDigests.digestDate))
    .limit(1);
  return row?.jobs.find(j => j.id === jobId) ?? null;
}

export async function getActiveProfile(userId: string): Promise<Profile | null> {
  const [row] = await db
    .select({ profile: resumes.profile })
    .from(resumes)
    .where(and(eq(resumes.userId, userId), eq(resumes.isActive, true)))
    .orderBy(desc(resumes.createdAt))
    .limit(1);
  return row?.profile ?? null;
}

export async function getKitByJob(userId: string, jobId: string): Promise<ApplicationRow | null> {
  const [row] = await db
    .select()
    .from(applications)
    .where(and(eq(applications.userId, userId), eq(applications.jobId, jobId)))
    .limit(1);
  return row ?? null;
}

/** Owner-scoped: another user's kit id reads as not found. */
export async function getKit(userId: string, id: string): Promise<ApplicationRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select()
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function listKits(userId: string): Promise<ApplicationRow[]> {
  return db
    .select()
    .from(applications)
    .where(eq(applications.userId, userId))
    .orderBy(desc(applications.createdAt))
    .limit(200);
}

/** Job ids the user already has a kit for, any status — the digest skips these. */
export async function kitJobIds(userId: string): Promise<string[]> {
  const rows = await db
    .select({ jobId: applications.jobId })
    .from(applications)
    .where(eq(applications.userId, userId));
  return rows.map(r => r.jobId);
}

export function toKitJob(job: MatchedJob): KitJob {
  return {
    id: job.id,
    source: job.source,
    company: job.company,
    title: job.title,
    location: job.location,
    remote: job.remote,
    url: job.url,
  };
}
