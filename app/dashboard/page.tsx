import Link from 'next/link';
import { auth } from '@clerk/nextjs/server';
import { and, eq } from 'drizzle-orm';

import { ActionableJobCard } from '@/components/ActionableJobCard';
import { NextDigestCountdown } from '@/components/NextDigestCountdown';
import { SubscriptionBadge } from '@/components/SubscriptionBadge';
import { db } from '@/db';
import { getJobActionMap } from '@/lib/job-actions';
import { dailyDigests } from '@/db/schema';
import { describeNextDigest, formatLongDate, todayInET } from '@/lib/date';
import { digestEmailsPaused } from '@/lib/email/preferences';
import { loadJobsMeta } from '@/lib/jobs';
import type { JobAction, MatchedJob } from '@/lib/types';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{ welcome?: string }>;

export default async function DashboardTodayPage(props: { searchParams: SearchParams }) {
  // Layout already enforced auth + resume + active sub.
  const { userId } = await auth();
  const today = todayInET();

  const rows = await db
    .select({ jobs: dailyDigests.jobs, sentAt: dailyDigests.sentAt })
    .from(dailyDigests)
    .where(and(eq(dailyDigests.userId, userId!), eq(dailyDigests.digestDate, today)))
    .limit(1);

  const digest = rows[0];
  const { welcome } = await props.searchParams;
  const paused = await digestEmailsPaused(userId!);

  // Corpus size for the stats strip. Reads the ~100-byte sidecar, not the
  // ~44 MB corpus — this page only ever needed the number, and loading the
  // whole file for it cost a multi-hundred-ms parse on every cold start.
  // `loadJobsMeta` returns null rather than throwing, so a missing sidecar
  // just drops the clause.
  const [meta, actions] = digest
    ? await Promise.all([loadJobsMeta(), getJobActionMap(userId!)])
    : [null, new Map<string, JobAction>()];
  const totalJobs = meta?.count ?? 0;

  return (
    <div className="space-y-12">
      {welcome && (
        <div className="border border-border px-5 py-4 text-[0.9375rem]">
          You&apos;re in. Your trial is active, and your first digest lands {describeNextDigest()}.
        </div>
      )}

      {paused && (
        <div className="border border-border px-5 py-4 text-[0.9375rem]">
          Digest emails are paused. Your matches still show up here every weekday.{' '}
          <Link href="/dashboard/billing" className="underline underline-offset-4">
            Resume emails
          </Link>
        </div>
      )}

      <header className="flex flex-wrap items-baseline justify-between gap-4">
        <h1 className="font-display text-4xl tracking-tight leading-tight">
          {digest ? (
            <>Today&apos;s matches</>
          ) : (
            <>Dashboard</>
          )}
          <span className="ml-3 text-muted-foreground text-[1.5rem] font-normal">
            {formatLongDate(today)}
          </span>
        </h1>
        <SubscriptionBadge />
      </header>

      {digest ? (
        <section className="space-y-8">
          <p className="text-[0.8125rem] text-muted-foreground">
            {digest.jobs.length} jobs
            {totalJobs > 0 ? ` · ranked from ${totalJobs.toLocaleString()} startup roles` : ''}
            {digest.sentAt ? ' · emailed' : paused ? ' · email paused' : ' · email pending'}
          </p>

          <div className="divide-y divide-border border-y border-border">
            {(digest.jobs as MatchedJob[]).map(j => (
              <ActionableJobCard key={j.id} job={j} initialAction={actions.get(j.id) ?? null} />
            ))}
          </div>
        </section>
      ) : (
        <section className="py-20 text-center">
          <p className="font-display text-[3rem] leading-[1.05] tracking-tight">
            Next digest in <NextDigestCountdown />
          </p>
          <p className="mt-4 text-[0.9375rem] text-muted-foreground">
            {paused
              ? `Your next 10 startup matches land here ${describeNextDigest()}. Emails are paused.`
              : `We\u2019ll send your next 10 startup matches ${describeNextDigest()}.`}
          </p>
          <Link
            href="/dashboard/resume"
            className="mt-8 inline-flex text-[0.8125rem] text-muted-foreground transition-colors hover:text-foreground"
          >
            Need to update your resume? →
          </Link>
        </section>
      )}
    </div>
  );
}
