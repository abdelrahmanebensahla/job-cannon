'use client';

import { useState } from 'react';

import type { AnswerBank, AnswerFactKey } from '@/lib/types';

const FACT_FIELDS: { key: AnswerFactKey; label: string; placeholder: string }[] = [
  { key: 'work_authorization', label: 'Work authorization', placeholder: 'e.g. US citizen, authorized to work in the US' },
  { key: 'needs_sponsorship', label: 'Visa sponsorship needed?', placeholder: 'e.g. No' },
  { key: 'salary_expectation', label: 'Salary expectation', placeholder: 'e.g. $150,000 base, flexible for equity' },
  { key: 'start_date', label: 'Start date / notice period', placeholder: 'e.g. Two weeks after an offer' },
  { key: 'willing_to_relocate', label: 'Open to relocating?', placeholder: 'e.g. Yes, to NYC or SF' },
  { key: 'current_location', label: 'Current location', placeholder: 'e.g. Brooklyn, NY (ET)' },
  { key: 'phone', label: 'Phone', placeholder: '' },
  { key: 'linkedin_url', label: 'LinkedIn URL', placeholder: 'https://linkedin.com/in/…' },
  { key: 'github_url', label: 'GitHub URL', placeholder: 'https://github.com/…' },
  { key: 'portfolio_url', label: 'Portfolio or website', placeholder: 'https://…' },
];

const MAX_STORIES = 12;

const inputClass =
  'w-full border border-border bg-background px-3 py-2 text-[0.9375rem] outline-none focus:border-foreground';

export function AnswerBankClient({ initial }: { initial: AnswerBank }) {
  const [bank, setBank] = useState<AnswerBank>(initial);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const setFact = (key: AnswerFactKey, value: string) => {
    setStatus('idle');
    setBank(b => ({ ...b, facts: { ...b.facts, [key]: value } }));
  };
  const setStory = (i: number, patch: Partial<AnswerBank['stories'][number]>) => {
    setStatus('idle');
    setBank(b => ({ ...b, stories: b.stories.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  };

  const save = async () => {
    setStatus('saving');
    // Half-written stories (no title or no body) would fail validation; drop them.
    const body: AnswerBank = {
      facts: bank.facts,
      stories: bank.stories.filter(s => s.title.trim() && s.body.trim()),
    };
    try {
      const res = await fetch('/api/answers', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      setStatus(res.ok ? 'saved' : 'error');
      if (res.ok) setBank(body);
    } catch {
      setStatus('error');
    }
  };

  return (
    <div className="space-y-12">
      <section>
        <h2 className="font-display text-xl tracking-tight">Facts</h2>
        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          {FACT_FIELDS.map(f => (
            <label key={f.key} className="block">
              <span className="text-[0.8125rem] text-muted-foreground">{f.label}</span>
              <input
                className={`mt-1 ${inputClass}`}
                value={bank.facts[f.key]}
                placeholder={f.placeholder}
                maxLength={500}
                onChange={e => setFact(f.key, e.target.value)}
              />
            </label>
          ))}
        </div>
      </section>

      <section>
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-xl tracking-tight">Stories</h2>
          <span className="text-[0.8125rem] text-muted-foreground">
            {bank.stories.length} / {MAX_STORIES}
          </span>
        </div>
        <p className="mt-2 max-w-prose text-[0.8125rem] text-muted-foreground">
          A few paragraphs each, in your own words: a project you led, why you&apos;re in this field,
          a hard problem you solved. Kits cite which story each answer comes from.
        </p>
        <div className="mt-5 space-y-6">
          {bank.stories.map((s, i) => (
            <div key={i} className="space-y-2 border-l border-border pl-4">
              <div className="flex gap-3">
                <input
                  className={inputClass}
                  value={s.title}
                  placeholder="Title, e.g. Rebuilt the billing pipeline"
                  maxLength={120}
                  onChange={e => setStory(i, { title: e.target.value })}
                />
                <button
                  type="button"
                  onClick={() => setBank(b => ({ ...b, stories: b.stories.filter((_, j) => j !== i) }))}
                  className="shrink-0 text-[0.8125rem] text-muted-foreground hover:text-destructive"
                >
                  Remove
                </button>
              </div>
              <textarea
                className={`${inputClass} min-h-32`}
                value={s.body}
                maxLength={3000}
                onChange={e => setStory(i, { body: e.target.value })}
              />
            </div>
          ))}
        </div>
        {bank.stories.length < MAX_STORIES && (
          <button
            type="button"
            onClick={() => setBank(b => ({ ...b, stories: [...b.stories, { title: '', body: '' }] }))}
            className="mt-5 text-[0.8125rem] font-medium underline-offset-4 hover:underline"
          >
            + Add a story
          </button>
        )}
      </section>

      <div className="flex items-center gap-4 border-t border-border pt-6">
        <button
          type="button"
          onClick={save}
          disabled={status === 'saving'}
          className="inline-flex h-11 items-center justify-center border border-foreground bg-foreground px-6 text-[0.875rem] font-medium text-background hover:bg-foreground/90 disabled:opacity-60"
        >
          {status === 'saving' ? 'Saving…' : 'Save answer bank'}
        </button>
        {status === 'saved' && <span className="text-[0.8125rem] text-muted-foreground">Saved.</span>}
        {status === 'error' && (
          <span className="text-[0.8125rem] text-destructive" role="alert">
            Couldn&apos;t save. Check for an empty story and try again.
          </span>
        )}
      </div>
    </div>
  );
}
