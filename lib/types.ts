import { z } from 'zod';

export type JobSource = 'greenhouse' | 'lever' | 'remoteok' | 'ashby';

export const JobSchema = z.object({
  id: z.string(),
  source: z.enum(['greenhouse', 'lever', 'remoteok', 'ashby']),
  company: z.string(),
  title: z.string(),
  location: z.string().nullable(),
  remote: z.boolean(),
  description: z.string(),
  url: z.string(),
  posted_at: z.string(),
});

export type Job = z.infer<typeof JobSchema>;

export const ProfileSchema = z.object({
  name: z.string(),
  target_roles: z.array(z.string()).min(1),
  seniority: z.enum(['intern', 'junior', 'mid', 'senior', 'staff']),
  skills: z
    .array(
      z.object({
        name: z.string(),
        years: z.number(),
      }),
    )
    .min(1),
  locations: z.array(z.string()),
  remote_ok: z.boolean(),
  summary: z.string(),
});

export type Profile = z.infer<typeof ProfileSchema>;

export const RankedJobsSchema = z.object({
  rankings: z
    .array(
      z.object({
        job_id: z.string(),
        match_score: z.number().min(0).max(100),
        reasoning: z.string().max(400),
      }),
    )
    .max(20),
});

export type RankedJobs = z.infer<typeof RankedJobsSchema>;

export type MatchedJob = Job & {
  match_score: number;
  reasoning: string;
};

/** Subscriber feedback on a digest job. See `jobActions` in db/schema.ts. */
export const JOB_ACTIONS = ['saved', 'dismissed'] as const;
export type JobAction = (typeof JOB_ACTIONS)[number];

/** Body of POST /api/jobs/action. `null` clears whatever state the job had. */
export const JobActionRequestSchema = z.object({
  jobId: z.string().min(1).max(256),
  action: z.enum(JOB_ACTIONS).nullable(),
});

// Caps are generous-but-bounded: loose enough that Claude reliably satisfies
// them on the first try (tight limits across many fields caused validation
// failures + retries → review_failed), while maxItems keeps total output under
// max_tokens so the tool call never truncates. See lib/ai/review.ts.
export const ResumeReviewSchema = z.object({
  overall_score: z.number().min(0).max(100),
  summary: z.string().max(800),
  strengths: z.array(z.string().max(300)).max(5),
  weaknesses: z.array(z.string().max(300)).max(5),
  section_feedback: z
    .array(
      z.object({
        section: z.string().max(80),
        assessment: z.string().max(400),
        suggestions: z.array(z.string().max(300)).max(3),
      }),
    )
    .max(3),
  revision_suggestions: z
    .array(
      z.object({
        original: z.string().max(400),
        revised: z.string().max(400),
        rationale: z.string().max(300),
      }),
    )
    .max(3),
  recommendations: z.array(z.string().max(300)).max(6),
});

export type ResumeReview = z.infer<typeof ResumeReviewSchema>;

// ─── Application kits (Pro) ──────────────────────────────────────────────────
//
// The answer bank is what the user tells us once; a kit is one job's drafted
// answers built from it. Kits are never submitted by us — the user reviews
// them and applies on the employer's own page.

// Facts are copied verbatim into matching questions and never written by the
// model (see lib/applications.ts → enforceFactRules). Empty string = not set.
export const ANSWER_FACT_KEYS = [
  'work_authorization',
  'needs_sponsorship',
  'salary_expectation',
  'start_date',
  'willing_to_relocate',
  'current_location',
  'phone',
  'linkedin_url',
  'github_url',
  'portfolio_url',
] as const;

export type AnswerFactKey = (typeof ANSWER_FACT_KEYS)[number];

export const AnswerFactsSchema = z.object(
  Object.fromEntries(ANSWER_FACT_KEYS.map(k => [k, z.string().max(500).default('')])) as Record<
    AnswerFactKey,
    z.ZodDefault<z.ZodString>
  >,
);

export type AnswerFacts = z.infer<typeof AnswerFactsSchema>;

export const AnswerStorySchema = z.object({
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(3000),
});

export type AnswerStory = z.infer<typeof AnswerStorySchema>;

export const AnswerBankSchema = z.object({
  facts: AnswerFactsSchema,
  stories: z.array(AnswerStorySchema).max(12),
});

export type AnswerBank = z.infer<typeof AnswerBankSchema>;

export type ApplicationQuestion = {
  id: string; // q0, q1, … — stable within one kit
  label: string;
  required: boolean;
  kind: 'text' | 'textarea' | 'select' | 'multiselect';
  options?: string[];
};

// What the model returns. `source` makes every answer checkable: a free-text
// answer names the story or resume fact it adapts, or says it had nothing.
export const ApplicationDraftSchema = z.object({
  answers: z
    .array(
      z.object({
        question_id: z.string(),
        answer: z.string().max(4000),
        source: z.enum(['story', 'resume', 'fact', 'none']),
        source_ref: z.string().max(200).nullable(),
        needs_input: z.boolean(),
      }),
    )
    .max(40),
  cover_letter: z.string().max(4000),
});

export type ApplicationDraft = z.infer<typeof ApplicationDraftSchema>;

export type KitAnswer = {
  question_id: string;
  answer: string;
  source: 'story' | 'resume' | 'fact' | 'none' | 'sensitive';
  source_ref: string | null;
  needs_input: boolean;
};

export type KitJob = Pick<Job, 'id' | 'source' | 'company' | 'title' | 'location' | 'remote' | 'url'>;

export const APPLICATION_STATUSES = ['draft', 'applied', 'skipped'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
