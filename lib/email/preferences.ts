import 'server-only';

import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { users } from '@/db/schema';

/** Pause or resume digest emails. Never touches the subscription. */
export async function setDigestEmailsPaused(userId: string, paused: boolean): Promise<void> {
  await db
    .update(users)
    .set({ digestEmailsPausedAt: paused ? new Date() : null })
    .where(eq(users.id, userId));
}

export async function digestEmailsPaused(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ pausedAt: users.digestEmailsPausedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.pausedAt != null;
}
