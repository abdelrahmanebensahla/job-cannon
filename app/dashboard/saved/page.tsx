import Link from 'next/link';
import { auth } from '@clerk/nextjs/server';

import { ActionableJobCard } from '@/components/ActionableJobCard';
import { getSavedJobs } from '@/lib/job-actions';

export const dynamic = 'force-dynamic';

export default async function DashboardSavedPage() {
  // Layout already enforced auth + resume + active sub.
  const { userId } = await auth();
  const jobs = await getSavedJobs(userId!);

  return (
    <div className="space-y-12">
      <header>
        <h1 className="font-display text-4xl tracking-tight">Saved</h1>
        <p className="mt-2 text-[0.9375rem] text-muted-foreground">
          Jobs you saved from your digests. They stay here after your match history expires.
        </p>
      </header>

      {jobs.length === 0 ? (
        <p className="border-t border-border pt-8 text-[0.9375rem] text-muted-foreground">
          Nothing saved yet. Hit Save on any job in{' '}
          <Link href="/dashboard" className="text-foreground underline-offset-4 hover:underline">
            today&apos;s matches
          </Link>{' '}
          and it&apos;ll show up here.
        </p>
      ) : (
        <div className="divide-y divide-border border-y border-border">
          {jobs.map(job => (
            <ActionableJobCard key={job.id} job={job} initialAction="saved" />
          ))}
        </div>
      )}
    </div>
  );
}
