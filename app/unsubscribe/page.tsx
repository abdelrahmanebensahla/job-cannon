import type { Metadata } from 'next';
import Link from 'next/link';

import { digestEmailsPaused } from '@/lib/email/preferences';
import { verifyUnsubscribeToken } from '@/lib/email/unsubscribe';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Email preferences · Job Cannon',
  robots: { index: false, follow: false },
};

type SearchParams = Promise<{ u?: string; t?: string; done?: string }>;

/**
 * Landing page for the footer link in the digest email. Deliberately a
 * confirm step, not an instant unsubscribe on load: mail scanners prefetch
 * every link, and a GET that paused emails would pause people who never
 * clicked. One-click unsubscribe from the mail client itself goes straight to
 * POST /api/unsubscribe via the List-Unsubscribe header.
 */
export default async function UnsubscribePage(props: { searchParams: SearchParams }) {
  const { u = '', t = '', done } = await props.searchParams;
  const valid = verifyUnsubscribeToken(u, t);

  let paused = false;
  if (valid) {
    try {
      paused = await digestEmailsPaused(u);
    } catch (e) {
      console.error('[unsubscribe] lookup failed:', e);
    }
  }

  const button =
    'inline-flex items-center bg-foreground px-5 py-3 text-[0.8125rem] font-medium text-background transition-opacity hover:opacity-90';

  return (
    <main className="mx-auto w-full max-w-xl px-4 py-24 sm:px-6">
      <h1 className="font-display text-4xl tracking-tight">Digest emails</h1>

      {!valid ? (
        <p className="mt-4 text-[0.9375rem] text-muted-foreground">
          This link isn&apos;t valid. Sign in and use{' '}
          <Link href="/dashboard/billing" className="underline underline-offset-4">
            Billing
          </Link>{' '}
          to manage your emails.
        </p>
      ) : (
        <>
          <p className="mt-4 text-[0.9375rem] text-muted-foreground">
            {paused
              ? done === 'paused'
                ? "Done. You won't get any more digest emails."
                : 'Digest emails are paused.'
              : done === 'resumed'
                ? "Done. Digest emails are back on, starting with the next weekday's digest."
                : 'Stop the weekday digest emails?'}
          </p>
          <p className="mt-3 text-[0.9375rem] text-muted-foreground">
            This only stops the emails. Your subscription stays active and your matches keep
            appearing on the{' '}
            <Link href="/dashboard" className="underline underline-offset-4">
              dashboard
            </Link>
            . To stop billing, cancel from{' '}
            <Link href="/dashboard/billing" className="underline underline-offset-4">
              Billing
            </Link>
            .
          </p>
          <form action="/api/unsubscribe" method="post" className="mt-8">
            <input type="hidden" name="u" value={u} />
            <input type="hidden" name="t" value={t} />
            <input type="hidden" name="action" value={paused ? 'resume' : 'pause'} />
            <button type="submit" className={button}>
              {paused ? 'Resume digest emails' : 'Unsubscribe from digest emails'}
            </button>
          </form>
        </>
      )}
    </main>
  );
}
