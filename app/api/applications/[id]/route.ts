import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/db';
import { applications } from '@/db/schema';
import { requirePro } from '@/lib/auth/require-pro';
import { getKit } from '@/lib/kits';
import { APPLICATION_STATUSES } from '@/lib/types';

export const runtime = 'nodejs';

// Edits only change answer text and status. The question set, sources and
// job snapshot are fixed at draft time; the user can't retarget a kit.
const PatchSchema = z.object({
  answers: z
    .array(z.object({ question_id: z.string(), answer: z.string().max(4000) }))
    .max(40)
    .optional(),
  coverLetter: z.string().max(4000).optional(),
  status: z.enum(APPLICATION_STATUSES).optional(),
});

type Response = { ok: true } | { ok: false; error: string };

function fail(error: string, status = 400): NextResponse<Response> {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse<Response>> {
  const gate = await requirePro();
  if (!gate.ok) return fail(gate.error, gate.status);
  const { id } = await ctx.params;

  const kit = await getKit(gate.userId, id);
  if (!kit) return fail('not_found', 404);

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return fail('invalid_json');
  }
  const parsed = PatchSchema.safeParse(json);
  if (!parsed.success) return fail('invalid_body');
  const body = parsed.data;

  const edits = new Map(body.answers?.map(a => [a.question_id, a.answer]));
  const answers = kit.answers.map(a => {
    const next = edits.get(a.question_id);
    if (next === undefined || next === a.answer) return a;
    // Once the user has written it, it's theirs: no longer flagged.
    return { ...a, answer: next, needs_input: next.trim() === '' && a.needs_input };
  });

  await db
    .update(applications)
    .set({
      answers,
      ...(body.coverLetter !== undefined ? { coverLetter: body.coverLetter } : {}),
      ...(body.status
        ? { status: body.status, appliedAt: body.status === 'applied' ? new Date() : null }
        : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(applications.id, kit.id), eq(applications.userId, gate.userId)));

  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse<Response>> {
  const gate = await requirePro();
  if (!gate.ok) return fail(gate.error, gate.status);
  const { id } = await ctx.params;

  const kit = await getKit(gate.userId, id);
  if (!kit) return fail('not_found', 404);

  await db
    .delete(applications)
    .where(and(eq(applications.id, kit.id), eq(applications.userId, gate.userId)));
  return NextResponse.json({ ok: true });
}
