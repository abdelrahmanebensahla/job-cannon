'use server';

import { revalidatePath } from 'next/cache';
import { auth } from '@clerk/nextjs/server';

import { setDigestEmailsPaused } from '@/lib/email/preferences';

/** Signed-in toggle for digest emails. The emailed link uses /api/unsubscribe. */
export async function setDigestEmails(formData: FormData): Promise<void> {
  const { userId } = await auth();
  if (!userId) return;
  await setDigestEmailsPaused(userId, formData.get('paused') === 'true');
  revalidatePath('/dashboard', 'layout');
}
