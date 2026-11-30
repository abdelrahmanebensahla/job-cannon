'use client';

import { useState } from 'react';

import { JobCard } from './JobCard';
import { cn } from '@/lib/utils';
import type { JobAction, MatchedJob } from '@/lib/types';

type ApiResponse = { ok: true; action: JobAction | null } | { ok: false; error: string };

const ERROR_COPY: Record<string, string> = {
  not_subscribed: 'Your subscription has ended.',
  job_not_found: 'This job is no longer in your history.',
};

/**
 * JobCard with save / dismiss for subscriber pages. Optimistic: the state flips
 * on click and rolls back if the request fails. A dismissed card collapses to a
 * one-line row with Undo rather than vanishing, so a misclick is recoverable
 * without leaving the page.
 */
export function ActionableJobCard({
  job,
  initialAction,
}: {
  job: MatchedJob;
  initialAction: JobAction | null;
}) {
  const [action, setAction] = useState<JobAction | null>(initialAction);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function set(next: JobAction | null) {
    const prev = action;
    setAction(next);
    setPending(true);
    setError(null);
    try {
      const res = await fetch('/api/jobs/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobId: job.id, action: next }),
      });
      const data = (await res.json()) as ApiResponse;
      if (!res.ok || !data.ok) {
        const code = !data.ok ? data.error : 'unknown';
        throw new Error(ERROR_COPY[code] ?? "Couldn't save that. Try again.");
      }
    } catch (e) {
      setAction(prev);
      setError(e instanceof Error ? e.message : "Couldn't save that. Try again.");
    } finally {
      setPending(false);
    }
  }

  const buttonClass =
    'inline-flex min-h-[44px] items-center text-[0.8125rem] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50 sm:min-h-0';

  if (action === 'dismissed') {
    return (
      <div className="flex items-baseline justify-between gap-6 py-4 text-[0.8125rem] text-muted-foreground">
        <span className="min-w-0 truncate">
          Dismissed · {job.company}, {job.title}
          {error && <span className="ml-2 text-destructive">{error}</span>}
        </span>
        <button type="button" className={buttonClass} disabled={pending} onClick={() => set(null)}>
          Undo
        </button>
      </div>
    );
  }

  const saved = action === 'saved';

  return (
    <JobCard
      job={job}
      actions={
        <>
          <button
            type="button"
            className={cn(buttonClass, saved && 'font-medium text-foreground')}
            aria-pressed={saved}
            disabled={pending}
            onClick={() => set(saved ? null : 'saved')}
          >
            {saved ? 'Saved ✓' : 'Save'}
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={pending}
            onClick={() => set('dismissed')}
            title="Hide this job and keep it out of future digests"
          >
            Not interested
          </button>
          {error && <span className="text-[0.8125rem] text-destructive">{error}</span>}
        </>
      }
    />
  );
}
