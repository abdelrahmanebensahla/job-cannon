import Link from 'next/link';
import { auth } from '@clerk/nextjs/server';

import { AnswerBankClient } from '@/components/AnswerBankClient';
import { ProUpsell } from '@/components/ProUpsell';
import { getAnswerBank } from '@/lib/kits';
import { hasProAccess } from '@/lib/plan';
import { getCurrentSubscription } from '@/lib/stripe/subscription';

export const dynamic = 'force-dynamic';

export default async function AnswerBankPage() {
  const { userId } = await auth();
  const sub = await getCurrentSubscription(userId!);

  return (
    <div className="space-y-12">
      <header>
        <Link
          href="/dashboard/applications"
          className="text-[0.8125rem] text-muted-foreground hover:text-foreground"
        >
          ← Applications
        </Link>
        <h1 className="mt-3 font-display text-4xl tracking-tight">Answer bank</h1>
        <p className="mt-2 max-w-prose text-[0.9375rem] text-muted-foreground">
          Facts are copied word for word into matching questions and are never written by AI. Leave
          one blank and kits flag it for you instead of guessing. Stories are the raw material for
          open questions like &ldquo;why us&rdquo; or &ldquo;a project you&apos;re proud of.&rdquo;
        </p>
      </header>
      {hasProAccess(sub) ? <AnswerBankClient initial={await getAnswerBank(userId!)} /> : <ProUpsell />}
    </div>
  );
}
