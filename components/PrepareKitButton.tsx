'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { useSubscription } from '@/hooks/use-subscription';
import { viewHasPro } from '@/lib/subscription-view';

const ERROR_COPY: Record<string, string> = {
  not_pro: 'Application kits are a Pro feature.',
  job_not_found: 'This job is no longer in your match history.',
  no_active_resume: 'Upload a resume first.',
  daily_kit_limit: "You've hit today's kit limit. It resets at midnight ET.",
  draft_failed: 'Drafting failed. Try again in a minute.',
};

/**
 * "Prepare application" on a matched job. Renders nothing outside Pro, so the
 * free preview and Basic dashboards are unchanged. The server re-checks Pro.
 */
export function PrepareKitButton({ jobId }: { jobId: string }) {
  const view = useSubscription();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!viewHasPro(view)) return null;

  const onClick = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/applications', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobId }),
      });
      const data = (await res.json()) as { ok: true; id: string } | { ok: false; error: string };
      if (!res.ok || !data.ok) {
        const code = !data.ok ? data.error : 'unknown';
        setError(ERROR_COPY[code] ?? `Something went wrong (${code}).`);
        return;
      }
      router.push(`/dashboard/applications/${data.id}`);
    } catch {
      setError('Network error. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        onClick={onClick}
        disabled={loading}
        className="inline-flex text-[0.8125rem] font-medium text-foreground underline-offset-4 hover:underline disabled:cursor-wait disabled:opacity-60"
      >
        {loading ? 'Drafting answers…' : 'Prepare application →'}
      </button>
      {error && (
        <span className="mt-1 text-[0.75rem] text-destructive" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
