import Link from 'next/link';
import { notFound } from 'next/navigation';
import { auth } from '@clerk/nextjs/server';

import { KitClient } from '@/components/KitClient';
import { ProUpsell } from '@/components/ProUpsell';
import { getKit } from '@/lib/kits';
import { hasProAccess } from '@/lib/plan';
import { getCurrentSubscription } from '@/lib/stripe/subscription';

export const dynamic = 'force-dynamic';

export default async function KitPage(props: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  const { id } = await props.params;
  const sub = await getCurrentSubscription(userId!);
  if (!hasProAccess(sub)) return <ProUpsell />;

  const kit = await getKit(userId!, id);
  if (!kit) notFound();

  return (
    <div className="space-y-10">
      <header>
        <Link
          href="/dashboard/applications"
          className="text-[0.8125rem] text-muted-foreground hover:text-foreground"
        >
          ← Applications
        </Link>
        <h1 className="mt-3 font-display text-4xl tracking-tight">{kit.job.company}</h1>
        <p className="mt-1 text-[0.9375rem]">
          {kit.job.title}
          {kit.job.location ? <span className="text-muted-foreground"> · {kit.job.location}</span> : null}
        </p>
        <p className="mt-4 max-w-prose text-[0.8125rem] text-muted-foreground">
          {kit.questionSource === 'greenhouse'
            ? "These are this job's actual application questions."
            : "This company's form isn't readable from outside, so these are the questions most startup forms ask. Match them to the real form."}{' '}
          Read every answer before you paste it: you are the one submitting.
        </p>
      </header>

      <KitClient
        id={kit.id}
        url={kit.job.url}
        questions={kit.questions}
        initialAnswers={kit.answers}
        initialCoverLetter={kit.coverLetter}
        initialStatus={kit.status}
      />
    </div>
  );
}
