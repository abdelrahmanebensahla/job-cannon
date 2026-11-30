'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import type { ApplicationQuestion, KitAnswer } from '@/lib/types';

type Props = {
  id: string;
  url: string;
  questions: ApplicationQuestion[];
  initialAnswers: KitAnswer[];
  initialCoverLetter: string;
  initialStatus: string;
};

const FACT_LABEL: Record<string, string> = {
  work_authorization: 'work authorization',
  needs_sponsorship: 'sponsorship',
  salary_expectation: 'salary expectation',
  start_date: 'start date',
  willing_to_relocate: 'relocation',
  current_location: 'current location',
  phone: 'phone',
  linkedin_url: 'LinkedIn',
  github_url: 'GitHub',
  portfolio_url: 'portfolio',
};

function sourceNote(a: KitAnswer): string {
  switch (a.source) {
    case 'fact':
      return `From your answer bank: ${FACT_LABEL[a.source_ref ?? ''] ?? a.source_ref}`;
    case 'story':
      return `Drafted from your story “${a.source_ref ?? ''}”`;
    case 'resume':
      return `Drafted from your resume${a.source_ref ? `: ${a.source_ref}` : ''}`;
    case 'sensitive':
      return 'Voluntary self-identification. Left for you to answer on the form.';
    default:
      return a.source_ref && FACT_LABEL[a.source_ref]
        ? `Add your ${FACT_LABEL[a.source_ref]} to the answer bank, or type it here.`
        : 'Nothing in your resume or stories covered this. Write it yourself.';
  }
}

const inputClass =
  'w-full border border-border bg-background px-3 py-2 text-[0.9375rem] leading-relaxed outline-none focus:border-foreground';

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  if (!text.trim()) return null;
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // Clipboard blocked (permissions/insecure context): the text is still selectable.
        }
      }}
      className="text-[0.75rem] text-muted-foreground hover:text-foreground"
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

export function KitClient({ id, url, questions, initialAnswers, initialCoverLetter, initialStatus }: Props) {
  const router = useRouter();
  const [answers, setAnswers] = useState(initialAnswers);
  const [coverLetter, setCoverLetter] = useState(initialCoverLetter);
  const [status, setStatus] = useState(initialStatus);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const byId = new Map(answers.map(a => [a.question_id, a]));

  const patch = async (body: Record<string, unknown>) => {
    setSaveState('saving');
    try {
      const res = await fetch(`/api/applications/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      setSaveState(res.ok ? 'saved' : 'error');
      return res.ok;
    } catch {
      setSaveState('error');
      return false;
    }
  };

  const saveEdits = () =>
    patch({ answers: answers.map(a => ({ question_id: a.question_id, answer: a.answer })), coverLetter });

  const setStatusAndSave = async (next: 'applied' | 'skipped' | 'draft') => {
    if (await patch({ status: next, answers: answers.map(a => ({ question_id: a.question_id, answer: a.answer })), coverLetter })) {
      setStatus(next);
      router.refresh();
    }
  };

  const remove = async () => {
    const res = await fetch(`/api/applications/${id}`, { method: 'DELETE' });
    if (res.ok) router.push('/dashboard/applications');
  };

  return (
    <div className="space-y-10">
      <ol className="space-y-8">
        {questions.map(q => {
          const a = byId.get(q.id);
          if (!a) return null;
          const flagged = a.needs_input && !a.answer.trim();
          return (
            <li key={q.id} className="space-y-2">
              <div className="flex items-baseline justify-between gap-4">
                <p className="text-[0.9375rem] font-medium">
                  {q.label}
                  {q.required && <span className="text-muted-foreground"> *</span>}
                </p>
                <CopyButton text={a.answer} />
              </div>
              {q.options && (
                <p className="text-[0.75rem] text-muted-foreground">Options: {q.options.join(' · ')}</p>
              )}
              <textarea
                className={`${inputClass} ${q.kind === 'textarea' ? 'min-h-32' : 'min-h-11'} ${flagged ? 'border-destructive/60' : ''}`}
                value={a.answer}
                maxLength={4000}
                placeholder={a.source === 'sensitive' ? 'Optional. Answer on the form.' : ''}
                onChange={e => {
                  setSaveState('idle');
                  const value = e.target.value;
                  setAnswers(prev => prev.map(x => (x.question_id === q.id ? { ...x, answer: value } : x)));
                }}
              />
              <p className={`text-[0.75rem] ${flagged ? 'text-destructive' : 'text-muted-foreground'}`}>
                {sourceNote(a)}
              </p>
            </li>
          );
        })}
      </ol>

      <section className="space-y-2">
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-xl tracking-tight">Cover letter</h2>
          <CopyButton text={coverLetter} />
        </div>
        <textarea
          className={`${inputClass} min-h-64`}
          value={coverLetter}
          maxLength={4000}
          onChange={e => {
            setSaveState('idle');
            setCoverLetter(e.target.value);
          }}
        />
      </section>

      <div className="sticky bottom-16 flex flex-wrap items-center gap-3 border-t border-border bg-background py-4 sm:bottom-0">
        <button
          type="button"
          onClick={saveEdits}
          disabled={saveState === 'saving'}
          className="inline-flex h-11 items-center border border-border px-5 text-[0.875rem] hover:border-foreground disabled:opacity-60"
        >
          {saveState === 'saving' ? 'Saving…' : 'Save edits'}
        </button>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => void saveEdits()}
          className="inline-flex h-11 items-center border border-foreground bg-foreground px-5 text-[0.875rem] font-medium text-background hover:bg-foreground/90"
        >
          Open application ↗
        </a>
        {status === 'applied' ? (
          <button type="button" onClick={() => setStatusAndSave('draft')} className="text-[0.8125rem] text-muted-foreground hover:text-foreground">
            Applied ✓ (undo)
          </button>
        ) : (
          <button type="button" onClick={() => setStatusAndSave('applied')} className="text-[0.8125rem] font-medium underline-offset-4 hover:underline">
            I applied
          </button>
        )}
        {status !== 'skipped' && (
          <button type="button" onClick={() => setStatusAndSave('skipped')} className="text-[0.8125rem] text-muted-foreground hover:text-foreground">
            Skip this job
          </button>
        )}
        <button type="button" onClick={remove} className="ml-auto text-[0.8125rem] text-muted-foreground hover:text-destructive">
          Delete kit
        </button>
        {saveState === 'saved' && <span className="text-[0.75rem] text-muted-foreground">Saved.</span>}
        {saveState === 'error' && <span className="text-[0.75rem] text-destructive" role="alert">Save failed.</span>}
      </div>
    </div>
  );
}
