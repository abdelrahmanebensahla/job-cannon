import { z } from 'zod';
import type Anthropic from '@anthropic-ai/sdk';

import { getClient, MODEL } from './client';
import {
  ApplicationDraftSchema,
  type AnswerStory,
  type ApplicationDraft,
  type ApplicationQuestion,
  type Job,
  type Profile,
} from '../types';

/**
 * Drafts one job's application answers from the user's resume profile and
 * answer-bank stories. Same rigid pattern as extract / rank / review: forced
 * tool call, Zod validation, one `is_error` replay, then `draft_failed`.
 *
 * It only ever sees OPEN questions. Fact and sensitive questions are filled
 * (or left blank) deterministically by `enforceFactRules` in
 * lib/applications.ts — the model is not trusted with attestations, so it is
 * not given the chance to make them.
 */

const TOOL_NAME = 'submit_application_draft';

// The ranker caps descriptions at 1,200 chars because it reads 50 at once.
// Here there is one job and the answers must reference it specifically, so it
// gets far more — still bounded so a pathological posting can't blow up cost.
export const DRAFT_DESCRIPTION_CHARS = 8_000;

const INPUT_SCHEMA = (() => {
  const schema = z.toJSONSchema(ApplicationDraftSchema) as Record<string, unknown>;
  delete schema.$schema;
  return schema as { type: 'object'; [k: string]: unknown };
})();

const SYSTEM_PROMPT = `You draft job application answers for a candidate, to be reviewed and edited by the candidate before they submit it themselves.

Rules you must follow:
- Use ONLY facts present in the candidate's resume profile and stories. Never invent employers, titles, dates, metrics, degrees, or skills. If the material doesn't support an answer, return an empty answer with needs_input=true and source="none".
- Every non-empty answer names its basis: source="story" with source_ref = the story's exact title, or source="resume" with source_ref = a short phrase naming the resume fact used.
- Write in the first person, plainly, specific to THIS company and role. No clichés ("I am passionate", "fast-paced environment"), no flattery, no em dashes.
- Match length to the question: a short text field gets one or two sentences; a long-form question gets at most ~200 words.
- For select questions, answer with one of the listed options verbatim, or leave empty with needs_input=true if unsure.
- The cover letter is at most ~220 words, grounded in the same sources, and addressed to the hiring team at the company.

Call the ${TOOL_NAME} tool exactly once, with one entry per question id you were given.`;

function findToolUse(blocks: Anthropic.ContentBlock[]): Anthropic.ToolUseBlock | undefined {
  return blocks.find(
    (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === TOOL_NAME,
  );
}

function buildPrompt(
  job: Job,
  profile: Profile,
  stories: AnswerStory[],
  questions: ApplicationQuestion[],
): string {
  const qs = questions.map(q => ({
    id: q.id,
    question: q.label,
    kind: q.kind,
    required: q.required,
    ...(q.options ? { options: q.options } : {}),
  }));
  return [
    `<job company="${job.company}" title="${job.title}" location="${job.location ?? ''}" remote="${job.remote}">`,
    job.description.slice(0, DRAFT_DESCRIPTION_CHARS),
    `</job>`,
    ``,
    `<resume_profile>`,
    JSON.stringify(profile),
    `</resume_profile>`,
    ``,
    `<stories>`,
    stories.length > 0
      ? stories.map(s => `## ${s.title}\n${s.body}`).join('\n\n')
      : '(none saved — rely on the resume profile only)',
    `</stories>`,
    ``,
    `<questions>`,
    JSON.stringify(qs),
    `</questions>`,
    ``,
    `Draft the answers and a cover letter.`,
  ].join('\n');
}

/** Valid if it parses AND covers only question ids we asked about. */
function validate(
  input: unknown,
  ids: Set<string>,
): { ok: true; data: ApplicationDraft } | { ok: false; error: string } {
  const parsed = ApplicationDraftSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: z.prettifyError(parsed.error) };
  const unknown = parsed.data.answers.map(a => a.question_id).filter(id => !ids.has(id));
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `Unknown question_id(s): ${unknown.join(', ')}. Use only: ${[...ids].join(', ')}.`,
    };
  }
  return { ok: true, data: parsed.data };
}

export async function draftApplication(
  job: Job,
  profile: Profile,
  stories: AnswerStory[],
  questions: ApplicationQuestion[],
): Promise<ApplicationDraft> {
  const client = getClient();
  const ids = new Set(questions.map(q => q.id));
  const tools: Anthropic.Tool[] = [
    {
      name: TOOL_NAME,
      description: 'Submit the drafted application answers and cover letter.',
      input_schema: INPUT_SCHEMA,
    },
  ];
  const messages: Anthropic.MessageParam[] = [
    { role: 'user', content: buildPrompt(job, profile, stories, questions) },
  ];

  const request = (msgs: Anthropic.MessageParam[]) =>
    client.messages.create({
      model: MODEL,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      tools,
      tool_choice: { type: 'tool', name: TOOL_NAME },
      messages: msgs,
    });

  const first = await request(messages);
  const firstBlock = findToolUse(first.content);
  if (!firstBlock) {
    console.error(`draft: no tool_use in first response (stop_reason=${first.stop_reason})`);
    throw new Error('draft_failed');
  }
  const v1 = validate(firstBlock.input, ids);
  if (v1.ok) return v1.data;
  console.warn(`draft: attempt 1 failed validation (stop_reason=${first.stop_reason}):\n${v1.error}`);

  const second = await request([
    ...messages,
    { role: 'assistant', content: first.content },
    {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: firstBlock.id,
          is_error: true,
          content: `Your submission did not validate. Issues:\n${v1.error}\n\nPlease call ${TOOL_NAME} again with valid input.`,
        },
      ],
    },
  ]);
  const secondBlock = findToolUse(second.content);
  if (!secondBlock) {
    console.error(`draft: no tool_use in retry (stop_reason=${second.stop_reason})`);
    throw new Error('draft_failed');
  }
  const v2 = validate(secondBlock.input, ids);
  if (v2.ok) return v2.data;
  console.error(`draft: attempt 2 failed validation (stop_reason=${second.stop_reason}):\n${v2.error}`);
  throw new Error('draft_failed');
}
