import { z } from 'zod';

import { genericQuestions } from '@/lib/applications';
import { GREENHOUSE_COMPANIES } from '@/lib/scrapers/greenhouse-companies';
import type { ApplicationQuestion, KitJob } from '@/lib/types';

/**
 * Read a job's real application questions where the ATS allows it publicly.
 *
 * Only Greenhouse does: `GET /v1/boards/{slug}/jobs/{id}?questions=true` is
 * an unauthenticated read. Ashby's form spec (`jobPosting.info`) and Lever's
 * need the employer's API key, and RemoteOK links to arbitrary sites, so
 * those fall back to `genericQuestions`.
 *
 * This is a READ. Submitting through any of these APIs requires the
 * employer's secret key; Job Cannon never submits — see README "Application
 * kits".
 *
 * Fails open to the generic set: a kit with generic questions beats no kit.
 */

const FETCH_TIMEOUT_MS = 5_000;

const GreenhouseQuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        label: z.string(),
        required: z.boolean().nullable().optional(),
        fields: z.array(
          z.object({
            type: z.string(),
            values: z
              .array(z.object({ label: z.string() }).passthrough())
              .optional()
              .default([]),
          }).passthrough(),
        ),
      }).passthrough(),
    )
    .default([]),
}).passthrough();

// Name/email/phone/resume are on every form and either typed once or
// uploaded — no value in drafting them.
const SKIP_LABEL_RE = /^(first name|last name|preferred (first )?name|name|email|resume\/cv|resume|cv|cover letter)\b/i;

const KIND_BY_TYPE: Record<string, ApplicationQuestion['kind'] | undefined> = {
  input_text: 'text',
  textarea: 'textarea',
  multi_value_single_select: 'select',
  multi_value_multi_select: 'multiselect',
};

export function mapGreenhouseQuestions(raw: unknown): ApplicationQuestion[] {
  const parsed = GreenhouseQuestionsSchema.safeParse(raw);
  if (!parsed.success) return [];

  const out: ApplicationQuestion[] = [];
  for (const q of parsed.data.questions) {
    const label = q.label.trim();
    if (!label || SKIP_LABEL_RE.test(label)) continue;
    // First answerable field decides the kind; file/hidden-only questions
    // (uploads, tracking) are dropped.
    const field = q.fields.find(f => KIND_BY_TYPE[f.type]);
    if (!field) continue;
    const kind = KIND_BY_TYPE[field.type]!;
    const options = field.values.map(v => v.label).filter(Boolean);
    out.push({
      id: `q${out.length}`,
      label: label.slice(0, 500),
      required: q.required === true,
      kind,
      ...(options.length > 0 ? { options: options.slice(0, 50) } : {}),
    });
    if (out.length >= 30) break;
  }
  return out;
}

function greenhouseSlug(company: string): string | null {
  return GREENHOUSE_COMPANIES.find(c => c.name === company)?.slug ?? null;
}

export async function fetchApplicationQuestions(
  job: KitJob,
): Promise<{ questions: ApplicationQuestion[]; source: 'greenhouse' | 'generic' }> {
  const fallback = { questions: genericQuestions(job.company), source: 'generic' as const };
  if (job.source !== 'greenhouse') return fallback;

  const slug = greenhouseSlug(job.company);
  const ghId = job.id.startsWith('greenhouse:') ? job.id.slice('greenhouse:'.length) : null;
  if (!slug || !ghId || !/^\d+$/.test(ghId)) return fallback;

  try {
    const res = await fetch(
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs/${ghId}?questions=true`,
      { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
    );
    if (!res.ok) {
      console.warn(`questions: greenhouse ${slug}/${ghId} HTTP ${res.status}, using generic`);
      return fallback;
    }
    const questions = mapGreenhouseQuestions(await res.json());
    // A form with nothing beyond name/email/resume still benefits from the
    // generic set (a cover letter and "why us" are what get pasted).
    if (questions.length === 0) return fallback;
    return { questions, source: 'greenhouse' };
  } catch (e) {
    console.warn(`questions: greenhouse ${slug}/${ghId} failed, using generic:`, e);
    return fallback;
  }
}
