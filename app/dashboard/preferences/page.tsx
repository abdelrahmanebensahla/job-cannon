import { auth } from '@clerk/nextjs/server';
import { and, desc, eq } from 'drizzle-orm';

import { PreferencesClient } from '@/components/PreferencesClient';
import { db } from '@/db';
import { matchPreferences, resumes } from '@/db/schema';
import { toPreferences } from '@/lib/preferences';

export const dynamic = 'force-dynamic';

export default async function DashboardPreferencesPage() {
  // Layout already enforced auth + active resume + active subscription.
  const { userId } = await auth();

  const [[active], [row]] = await Promise.all([
    // Profile only — never pull the large base64 file_data blob into the page.
    db
      .select({ profile: resumes.profile })
      .from(resumes)
      .where(and(eq(resumes.userId, userId!), eq(resumes.isActive, true)))
      .orderBy(desc(resumes.createdAt))
      .limit(1),
    db.select().from(matchPreferences).where(eq(matchPreferences.userId, userId!)).limit(1),
  ]);

  return (
    <div className="space-y-10">
      <header>
        <h1 className="font-display text-4xl tracking-tight">Preferences</h1>
        <p className="mt-2 max-w-prose text-[0.9375rem] text-muted-foreground">
          By default we match on what we read from your resume. Anything you set here overrides
          it, and stays in place when you upload a new resume. Changes apply from your next 8am
          digest.
        </p>
      </header>

      <PreferencesClient initial={toPreferences(row)} profile={active!.profile} />
    </div>
  );
}
