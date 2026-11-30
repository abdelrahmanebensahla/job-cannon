import {
  ANSWER_FACT_KEYS,
  type AnswerFactKey,
  type AnswerFacts,
  type ApplicationDraft,
  type ApplicationQuestion,
  type KitAnswer,
} from './types';

/**
 * Pure guardrails for application kits. No DB, no network, no model — this is
 * the part that decides what may be written under a user's name, so it is
 * kept testable and deterministic (tests/applications.test.ts).
 *
 * The rule: the model drafts free-text answers; it never decides facts.
 * Anything that is an attestation (work authorization, sponsorship, salary,
 * start date, contact details) comes verbatim from the user's answer bank or
 * is left blank and flagged. Voluntary self-identification questions (EEOC,
 * demographics, criminal history) are always left blank for the user.
 */

export function emptyFacts(): AnswerFacts {
  return Object.fromEntries(ANSWER_FACT_KEYS.map(k => [k, ''])) as AnswerFacts;
}

// Order matters: sensitive patterns win, then the more specific facts. E.g.
// "Will you now or in the future require visa sponsorship?" must map to
// sponsorship, not work authorization.
const SENSITIVE_RE =
  /\b(gender|sex\b|race|racial|ethnic|hispanic|latin[oax]|veteran|disabilit|criminal|convict|felony|pronoun|sexual orientation|transgender|age range|date of birth)/i;

const FACT_PATTERNS: [AnswerFactKey, RegExp][] = [
  ['needs_sponsorship', /\b(sponsor|visa|h-?1b)/i],
  ['work_authorization', /\b(authori[sz]ed|authori[sz]ation|eligible to work|legally (able|permitted|allowed) to work|right to work)/i],
  ['salary_expectation', /\b(salary|compensation|pay expectation|expected pay|desired pay|rate expectation)/i],
  ['start_date', /\b(start date|notice period|when (can|could) you start|available to start|earliest start|availability)/i],
  ['willing_to_relocate', /\b(relocat)/i],
  ['linkedin_url', /\blinked\s?in\b/i],
  ['github_url', /\bgit\s?hub\b/i],
  ['portfolio_url', /\b(portfolio|personal (web)?site|website)\b/i],
  ['phone', /\b(phone|mobile number)\b/i],
  ['current_location', /\b(where are you (currently )?(located|based)|current location|city of residence|which (city|country|time ?zone))/i],
];

export type QuestionClass = { kind: 'sensitive' } | { kind: 'fact'; key: AnswerFactKey } | { kind: 'open' };

export function classifyQuestion(label: string): QuestionClass {
  if (SENSITIVE_RE.test(label)) return { kind: 'sensitive' };
  for (const [key, re] of FACT_PATTERNS) {
    if (re.test(label)) return { kind: 'fact', key };
  }
  return { kind: 'open' };
}

/** Questions the model should see — sensitive and fact questions are filled here, not by it. */
export function openQuestions(questions: ApplicationQuestion[]): ApplicationQuestion[] {
  return questions.filter(q => classifyQuestion(q.label).kind === 'open');
}

/**
 * Fallback for jobs whose form we can't read (Ashby, Lever and RemoteOK
 * don't expose questions without the employer's key). These are the
 * questions most startup forms ask, so a kit is still useful to paste from.
 */
export function genericQuestions(company: string): ApplicationQuestion[] {
  const labels: [string, ApplicationQuestion['kind'], boolean][] = [
    [`Why do you want to work at ${company}?`, 'textarea', true],
    ['Tell us about a project you are proud of and your role in it.', 'textarea', false],
    ['Are you legally authorized to work in the country where this role is based?', 'text', true],
    ['Will you now or in the future require visa sponsorship?', 'text', true],
    ['What are your salary expectations?', 'text', false],
    ['When can you start?', 'text', false],
    ['LinkedIn profile', 'text', false],
    ['GitHub or portfolio', 'text', false],
  ];
  return labels.map(([label, kind, required], i) => ({ id: `q${i}`, label, kind, required }));
}

/**
 * Merge the model's draft with the deterministic rules into one answer per
 * question, in question order. Whatever the model said about a fact or
 * sensitive question is discarded.
 */
export function enforceFactRules(
  questions: ApplicationQuestion[],
  draft: ApplicationDraft['answers'],
  facts: AnswerFacts,
): KitAnswer[] {
  const byId = new Map(draft.map(a => [a.question_id, a]));

  return questions.map((q): KitAnswer => {
    const cls = classifyQuestion(q.label);

    if (cls.kind === 'sensitive') {
      return { question_id: q.id, answer: '', source: 'sensitive', source_ref: null, needs_input: false };
    }

    if (cls.kind === 'fact') {
      const value = facts[cls.key]?.trim() ?? '';
      return value
        ? { question_id: q.id, answer: value, source: 'fact', source_ref: cls.key, needs_input: false }
        : { question_id: q.id, answer: '', source: 'none', source_ref: cls.key, needs_input: true };
    }

    const a = byId.get(q.id);
    if (!a || !a.answer.trim()) {
      return { question_id: q.id, answer: '', source: 'none', source_ref: null, needs_input: true };
    }
    // The model may not claim a fact source for an open question — facts only
    // enter through the branch above.
    const source = a.source === 'fact' ? 'resume' : a.source;
    return {
      question_id: q.id,
      answer: a.answer.trim(),
      source,
      source_ref: a.source_ref,
      needs_input: a.needs_input || source === 'none',
    };
  });
}

/** Answers still blank and flagged for the user. */
export function countNeedsInput(answers: KitAnswer[]): number {
  return answers.filter(a => a.needs_input && !a.answer.trim()).length;
}
