import Link from 'next/link';
import { auth } from '@clerk/nextjs/server';

import { ProUpsell } from '@/components/ProUpsell';
import { countNeedsInput } from '@/lib/applications';
import { formatLongDate } from '@/lib/date';
import { listKits } from '@/lib/kits';
import { hasProAccess } from '@/lib/plan';
import { getCurrentSubscription } from '@/lib/stripe/subscription';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{ upgraded?: string }>;

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  applied: 'Applied',
  skipped: 'Skipped',
};

export default async function ApplicationsPage(props: { searchParams: SearchParams }) {
  // Layout enforced auth + resume + a subscription; the tier is checked here.
  const { userId } = await auth();
  const sub = await getCurrentSubscription(userId!);
  const { upgraded } = await props.searchParams;

  const header = (
    <header>
      <h1 className="font-display text-4xl tracking-tight">Applications</h1>
      <p className="mt-2 max-w-prose text-[0.9375rem] text-muted-foreground">
        Drafted answers for the jobs you choose. Nothing is sent for you: you review each kit, then
        apply on the company&apos;s page.
      </p>
    </header>
  );

  if (!hasProAccess(sub)) {
    return (
      <div className="space-y-12">
        {header}
        <ProUpsell />
      </div>
    );
  }

  const kits = await listKits(userId!);

  return (
    <div className="space-y-12">
      {upgraded && (
        <div className="border border-border px-5 py-4 text-[0.9375rem]">
          You&apos;re on Pro. Start by filling in your answer bank, then use &ldquo;Prepare
          application&rdquo; on any match.
        </div>
      )}
      {header}

      <section className="flex flex-wrap items-baseline justify-between gap-4 border-y border-border py-5">
        <p className="text-[0.9375rem]">
          Your answer bank holds the facts and stories every kit is drafted from.
        </p>
        <Link
          href="/dashboard/applications/answers"
          className="text-[0.8125rem] font-medium underline-offset-4 hover:underline"
        >
          Edit answer bank →
        </Link>
      </section>

      {kits.length === 0 ? (
        <p className="py-12 text-center text-[0.9375rem] text-muted-foreground">
          No kits yet. Open{' '}
          <Link href="/dashboard" className="text-foreground underline underline-offset-2">
            today&apos;s matches
          </Link>{' '}
          and choose &ldquo;Prepare application&rdquo; on a job.
        </p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {kits.map(k => {
            const open = countNeedsInput(k.answers);
            return (
              <li key={k.id}>
                <Link
                  href={`/dashboard/applications/${k.id}`}
                  className="grid gap-1 py-5 sm:grid-cols-[1fr_auto] sm:items-baseline"
                >
                  <span>
                    <span className="font-display text-lg tracking-tight">{k.job.company}</span>
                    <span className="ml-3 text-[0.9375rem] text-foreground/85">{k.job.title}</span>
                  </span>
                  <span className="text-[0.8125rem] text-muted-foreground">
                    {STATUS_LABEL[k.status] ?? k.status}
                    {k.status === 'draft' && open > 0 ? ` · ${open} to fill` : ''} ·{' '}
                    {formatLongDate(k.createdAt.toISOString())}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
