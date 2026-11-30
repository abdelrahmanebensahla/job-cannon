import { NextResponse } from 'next/server';

import { db } from '@/db';
import { answerBanks } from '@/db/schema';
import { requirePro } from '@/lib/auth/require-pro';
import { getAnswerBank } from '@/lib/kits';
import { AnswerBankSchema, type AnswerBank } from '@/lib/types';

export const runtime = 'nodejs';

type AnswersResponse = { ok: true; bank: AnswerBank } | { ok: false; error: string };

function fail(error: string, status = 400): NextResponse<AnswersResponse> {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function GET(): Promise<NextResponse<AnswersResponse>> {
  const gate = await requirePro();
  if (!gate.ok) return fail(gate.error, gate.status);
  return NextResponse.json({ ok: true, bank: await getAnswerBank(gate.userId) });
}

export async function PUT(request: Request): Promise<NextResponse<AnswersResponse>> {
  const gate = await requirePro();
  if (!gate.ok) return fail(gate.error, gate.status);

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return fail('invalid_json');
  }
  const parsed = AnswerBankSchema.safeParse(json);
  if (!parsed.success) return fail('invalid_body');
  const bank = parsed.data;

  await db
    .insert(answerBanks)
    .values({ userId: gate.userId, facts: bank.facts, stories: bank.stories })
    .onConflictDoUpdate({
      target: answerBanks.userId,
      set: { facts: bank.facts, stories: bank.stories, updatedAt: new Date() },
    });

  return NextResponse.json({ ok: true, bank });
}
