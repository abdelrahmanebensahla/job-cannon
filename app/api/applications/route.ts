import { NextResponse } from 'next/server';
import { z } from 'zod';

import { db } from '@/db';
import { applications } from '@/db/schema';
import { draftApplication } from '@/lib/ai/draft-application';
import { enforceFactRules, openQuestions } from '@/lib/applications';
import { fetchApplicationQuestions } from '@/lib/ats/questions';
import { requirePro } from '@/lib/auth/require-pro';
import {
  findMatchedJob,
  getActiveProfile,
  getAnswerBank,
  getKitByJob,
  toKitJob,
} from '@/lib/kits';
import { consumeKitQuota } from '@/lib/rate-limit';
import type { ApplicationDraft } from '@/lib/types';

export const runtime = 'nodejs';
// One Greenhouse read (5s timeout) + one Claude call, with a possible retry.
export const maxDuration = 120;

const BodySchema = z.object({ jobId: z.string().min(1).max(200) });

type CreateResponse =
  | { ok: true; id: string; reused: boolean }
  | { ok: false; error: string; limit?: number };

function fail(error: string, status = 400, extra?: { limit?: number }): NextResponse<CreateResponse> {
  return NextResponse.json({ ok: false, error, ...extra }, { status });
}

/**
 * Create (or reopen) the application kit for one matched job.
 *
 * Order mirrors /api/match: validate cheaply, reuse anything already paid
 * for, THEN consume quota, THEN spend. Nothing here submits an application —
 * the kit is drafted for the user to review and paste on the employer's page.
 */
export async function POST(request: Request): Promise<NextResponse<CreateResponse>> {
  const gate = await requirePro();
  if (!gate.ok) return fail(gate.error, gate.status);
  const { userId } = gate;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return fail('invalid_json');
  }
  const parsed = BodySchema.safeParse(json);
  if (!parsed.success) return fail('invalid_body');
  const { jobId } = parsed.data;

  // Reopen, don't re-pay. The unique (user_id, job_id) index backs this up.
  const existing = await getKitByJob(userId, jobId);
  if (existing) return NextResponse.json({ ok: true, id: existing.id, reused: true });

  const job = await findMatchedJob(userId, jobId);
  if (!job) return fail('job_not_found', 404);

  const profile = await getActiveProfile(userId);
  if (!profile) return fail('no_active_resume', 400);

  const quota = await consumeKitQuota(userId);
  if (!quota.allowed) return fail('daily_kit_limit', 429, { limit: quota.limit });

  const bank = await getAnswerBank(userId);
  const kitJob = toKitJob(job);
  const { questions, source } = await fetchApplicationQuestions(kitJob);

  let draft: ApplicationDraft;
  try {
    draft = await draftApplication(job, profile, bank.stories, openQuestions(questions));
  } catch (e) {
    console.error(`kit draft failed for user ${userId}:`, e);
    return fail('draft_failed', 502);
  }

  const answers = enforceFactRules(questions, draft.answers, bank.facts);

  const [inserted] = await db
    .insert(applications)
    .values({
      userId,
      jobId,
      job: kitJob,
      questions,
      answers,
      coverLetter: draft.cover_letter,
      questionSource: source,
    })
    .onConflictDoNothing({ target: [applications.userId, applications.jobId] })
    .returning({ id: applications.id });

  if (inserted) return NextResponse.json({ ok: true, id: inserted.id, reused: false });

  // A concurrent request (double click) won the insert; return its kit.
  const raced = await getKitByJob(userId, jobId);
  if (raced) return NextResponse.json({ ok: true, id: raced.id, reused: true });
  return fail('persist_failed', 500);
}
