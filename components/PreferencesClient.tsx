'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';

import {
  MAX_EXCLUDED_TERMS,
  MAX_LOCATIONS,
  type MatchPreferences,
  type RemotePreference,
} from '@/lib/preferences';
import type { Profile } from '@/lib/types';
import { cn } from '@/lib/utils';

const SENIORITY_OPTIONS: { value: Profile['seniority']; label: string }[] = [
  { value: 'intern', label: 'Intern' },
  { value: 'junior', label: 'Junior' },
  { value: 'mid', label: 'Mid-level' },
  { value: 'senior', label: 'Senior' },
  { value: 'staff', label: 'Staff+' },
];

const REMOTE_OPTIONS: { value: RemotePreference; label: string; hint: string }[] = [
  { value: 'only', label: 'Remote only', hint: 'On-site and hybrid roles are dropped.' },
  { value: 'yes', label: 'Remote or my locations', hint: 'Remote roles, plus roles in your locations.' },
  { value: 'no', label: 'My locations only', hint: 'Roles based in your locations.' },
];

const ERROR_COPY: Record<string, string> = {
  unauthorized: 'Your session expired. Sign in again.',
  not_subscribed: 'Preferences are a subscriber feature. Start a plan to use them.',
  invalid_preferences: 'Some of those values were not accepted. Check the fields and retry.',
  preferences_persist_failed: "Couldn't save your preferences. Please retry.",
  user_not_provisioned: 'Your account is still being set up. Refresh and try again.',
};

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error'; message: string };

function Section({
  title,
  description,
  fromResume,
  children,
}: {
  title: string;
  description: string;
  fromResume: string;
  children: React.ReactNode;
}) {
  return (
    <section className="grid gap-4 border-t border-border py-6 sm:grid-cols-[12rem_1fr]">
      <div>
        <h2 className="text-[0.9375rem] font-medium text-foreground">{title}</h2>
        <p className="mt-1 text-[0.8125rem] text-muted-foreground">{description}</p>
      </div>
      <div className="space-y-3">
        {children}
        <p className="text-[0.75rem] text-muted-foreground">From your resume: {fromResume}</p>
      </div>
    </section>
  );
}

function OptionButton({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-9 items-center border px-3 text-[0.8125rem] transition-colors',
        selected
          ? 'border-foreground bg-foreground text-background'
          : 'border-border bg-background text-foreground hover:bg-foreground/[0.04]',
      )}
    >
      {children}
    </button>
  );
}

function ChipInput({
  label,
  values,
  onChange,
  max,
  placeholder,
}: {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  max: number;
  placeholder: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState('');
  const full = values.length >= max;

  function commit() {
    const v = draft.trim().replace(/\s+/g, ' ');
    if (!v) return;
    if (!values.some(x => x.toLowerCase() === v.toLowerCase()) && !full) {
      onChange([...values, v]);
    }
    setDraft('');
  }

  return (
    <div className="space-y-3">
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={label}>
          {values.map(v => (
            <li key={v}>
              <span className="inline-flex items-center gap-1.5 border border-border py-1 pr-1.5 pl-2.5 text-[0.8125rem] text-foreground">
                {v}
                <button
                  type="button"
                  onClick={() => onChange(values.filter(x => x !== v))}
                  aria-label={`Remove ${v}`}
                  className="text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <input
          id={id}
          type="text"
          value={draft}
          disabled={full}
          maxLength={60}
          placeholder={full ? `Limit of ${max} reached` : placeholder}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Backspace' && draft === '' && values.length > 0) {
              onChange(values.slice(0, -1));
            }
          }}
          className="h-9 min-w-0 flex-1 border border-border bg-background px-3 text-[0.875rem] text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none disabled:opacity-60"
        />
        <button
          type="button"
          onClick={commit}
          disabled={full || draft.trim() === ''}
          className="inline-flex h-9 items-center border border-border bg-background px-3 text-[0.8125rem] font-medium text-foreground transition-colors hover:bg-foreground/[0.04] disabled:cursor-not-allowed disabled:opacity-60"
        >
          Add
        </button>
      </div>
    </div>
  );
}

export function PreferencesClient({
  initial,
  profile,
}: {
  initial: MatchPreferences;
  profile: Profile;
}) {
  const router = useRouter();
  const [prefs, setPrefs] = useState<MatchPreferences>(initial);
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });

  function update(patch: Partial<MatchPreferences>) {
    setPrefs(p => ({ ...p, ...patch }));
    setSave({ kind: 'idle' });
  }

  async function submit(next: MatchPreferences) {
    setSave({ kind: 'saving' });
    try {
      const res = await fetch('/api/preferences', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(next),
      });
      const data = (await res.json()) as
        | { ok: true; preferences: MatchPreferences }
        | { ok: false; error: string };
      if (!res.ok || !data.ok) {
        const code = !data.ok ? data.error : 'unknown';
        setSave({
          kind: 'error',
          message: ERROR_COPY[code] ?? `Something went wrong (${code}). Please try again.`,
        });
        return;
      }
      setPrefs(data.preferences);
      setSave({ kind: 'saved' });
      router.refresh();
    } catch {
      setSave({ kind: 'error', message: 'Network error. Try again.' });
    }
  }

  const resumeSeniority =
    SENIORITY_OPTIONS.find(o => o.value === profile.seniority)?.label ?? profile.seniority;
  const resumeLocations = profile.locations.length > 0 ? profile.locations.join(', ') : 'none listed';
  const resumeRemote = profile.remote_ok ? 'open to remote' : 'not open to remote';

  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        void submit(prefs);
      }}
    >
      <Section
        title="Locations"
        description="Where you want to work. Overrides the cities on your resume."
        fromResume={resumeLocations}
      >
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Location source">
          <OptionButton selected={prefs.locations === null} onClick={() => update({ locations: null })}>
            Use my resume
          </OptionButton>
          <OptionButton
            selected={prefs.locations !== null}
            onClick={() => update({ locations: prefs.locations ?? [...profile.locations] })}
          >
            Set my own
          </OptionButton>
        </div>
        {prefs.locations !== null && (
          <ChipInput
            label="Preferred locations"
            values={prefs.locations}
            onChange={locations => update({ locations })}
            max={MAX_LOCATIONS}
            placeholder="e.g. London, New York, Berlin"
          />
        )}
      </Section>

      <Section
        title="Remote"
        description="How remote roles should be treated."
        fromResume={resumeRemote}
      >
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Remote preference">
          <OptionButton selected={prefs.remote === null} onClick={() => update({ remote: null })}>
            Use my resume
          </OptionButton>
          {REMOTE_OPTIONS.map(o => (
            <OptionButton
              key={o.value}
              selected={prefs.remote === o.value}
              onClick={() => update({ remote: o.value })}
            >
              {o.label}
            </OptionButton>
          ))}
        </div>
        {prefs.remote !== null && (
          <p className="text-[0.8125rem] text-muted-foreground">
            {REMOTE_OPTIONS.find(o => o.value === prefs.remote)?.hint}
            {prefs.remote === 'only' && prefs.locations && prefs.locations.length > 0
              ? ' Your locations are ignored while this is on.'
              : ''}
          </p>
        )}
      </Section>

      <Section
        title="Seniority"
        description="The level you're targeting next, if it differs from your resume."
        fromResume={resumeSeniority}
      >
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Seniority">
          <OptionButton selected={prefs.seniority === null} onClick={() => update({ seniority: null })}>
            Use my resume
          </OptionButton>
          {SENIORITY_OPTIONS.map(o => (
            <OptionButton
              key={o.value}
              selected={prefs.seniority === o.value}
              onClick={() => update({ seniority: o.value })}
            >
              {o.label}
            </OptionButton>
          ))}
        </div>
      </Section>

      <section className="grid gap-4 border-t border-b border-border py-6 sm:grid-cols-[12rem_1fr]">
        <div>
          <h2 className="text-[0.9375rem] font-medium text-foreground">Excluded terms</h2>
          <p className="mt-1 text-[0.8125rem] text-muted-foreground">
            Never show a role whose title or company contains one of these. Not case-sensitive.
          </p>
        </div>
        <ChipInput
          label="Excluded terms"
          values={prefs.excludedTerms}
          onChange={excludedTerms => update({ excludedTerms })}
          max={MAX_EXCLUDED_TERMS}
          placeholder="e.g. manager, crypto, contract"
        />
      </section>

      <div className="mt-6 flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={save.kind === 'saving'}
          className="inline-flex h-10 items-center border border-foreground bg-foreground px-5 text-[0.8125rem] font-medium text-background transition-colors hover:bg-foreground/90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {save.kind === 'saving' ? 'Saving…' : 'Save preferences'}
        </button>
        <button
          type="button"
          disabled={save.kind === 'saving'}
          onClick={() => {
            const cleared: MatchPreferences = {
              locations: null,
              remote: null,
              seniority: null,
              excludedTerms: [],
            };
            setPrefs(cleared);
            void submit(cleared);
          }}
          className="text-[0.8125rem] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
        >
          Reset to resume
        </button>
        <p className="text-[0.8125rem]" role="status" aria-live="polite">
          {save.kind === 'saved' && (
            <span className="text-muted-foreground">Saved. Your next digest will use these.</span>
          )}
          {save.kind === 'error' && <span className="text-destructive">{save.message}</span>}
        </p>
      </div>
    </form>
  );
}
