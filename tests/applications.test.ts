import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  classifyQuestion,
  countNeedsInput,
  emptyFacts,
  enforceFactRules,
  genericQuestions,
  openQuestions,
} from '@/lib/applications';
import { mapGreenhouseQuestions } from '@/lib/ats/questions';
import type { ApplicationDraft, ApplicationQuestion } from '@/lib/types';

// These rules decide what may be written under a user's name on a real job
// application. The cases below are the ones where a wrong answer is an
// attestation the user never made.

function q(id: string, label: string, extra: Partial<ApplicationQuestion> = {}): ApplicationQuestion {
  return { id, label, required: false, kind: 'text', ...extra };
}

type DraftAnswer = ApplicationDraft['answers'][number];
function d(question_id: string, answer: string, extra: Partial<DraftAnswer> = {}): DraftAnswer {
  return { question_id, answer, source: 'resume', source_ref: 'resume', needs_input: false, ...extra };
}

describe('classifyQuestion', () => {
  it('maps sponsorship before work authorization', () => {
    assert.deepEqual(
      classifyQuestion('Will you now or in the future require sponsorship for employment visa status?'),
      { kind: 'fact', key: 'needs_sponsorship' },
    );
    assert.deepEqual(classifyQuestion('Are you legally authorized to work in the United States?'), {
      kind: 'fact',
      key: 'work_authorization',
    });
  });

  it('treats self-identification questions as sensitive', () => {
    for (const label of [
      'Gender',
      'Are you Hispanic/Latino?',
      'Veteran Status',
      'Disability Status',
      'Have you ever been convicted of a felony?',
      'What are your pronouns?',
    ]) {
      assert.equal(classifyQuestion(label).kind, 'sensitive', label);
    }
  });

  it('recognises common fact fields', () => {
    assert.deepEqual(classifyQuestion('What are your salary expectations?'), { kind: 'fact', key: 'salary_expectation' });
    assert.deepEqual(classifyQuestion('LinkedIn Profile'), { kind: 'fact', key: 'linkedin_url' });
    assert.deepEqual(classifyQuestion('Website'), { kind: 'fact', key: 'portfolio_url' });
    assert.deepEqual(classifyQuestion('Are you open to relocation?'), { kind: 'fact', key: 'willing_to_relocate' });
  });

  it('leaves real open questions to the model', () => {
    assert.equal(classifyQuestion('Why do you want to work at Acme?').kind, 'open');
    assert.equal(classifyQuestion('Tell us about a hard technical problem you solved.').kind, 'open');
  });
});

describe('enforceFactRules', () => {
  const questions = [
    q('q0', 'Why do you want to work here?', { kind: 'textarea' }),
    q('q1', 'Do you require visa sponsorship?'),
    q('q2', 'What are your salary expectations?'),
    q('q3', 'Gender'),
  ];

  it('copies facts verbatim and ignores what the model wrote for them', () => {
    const facts = { ...emptyFacts(), needs_sponsorship: 'No' };
    const out = enforceFactRules(
      questions,
      [d('q0', 'Because of the product.'), d('q1', 'Yes, H-1B transfer'), d('q3', 'Male')],
      facts,
    );
    assert.equal(out[1]!.answer, 'No');
    assert.equal(out[1]!.source, 'fact');
  });

  it('blanks and flags a fact the bank does not have, never guessing', () => {
    const out = enforceFactRules(questions, [d('q2', '$200k')], emptyFacts());
    assert.equal(out[2]!.answer, '');
    assert.equal(out[2]!.needs_input, true);
    assert.equal(out[2]!.source_ref, 'salary_expectation');
  });

  it('always leaves sensitive questions blank, even if the model answered', () => {
    const out = enforceFactRules(questions, [d('q3', 'Male')], emptyFacts());
    assert.equal(out[3]!.answer, '');
    assert.equal(out[3]!.source, 'sensitive');
  });

  it('flags an open question the model skipped or left unsourced', () => {
    const missing = enforceFactRules(questions, [], emptyFacts());
    assert.equal(missing[0]!.needs_input, true);
    const unsourced = enforceFactRules(questions, [d('q0', 'Something', { source: 'none' })], emptyFacts());
    assert.equal(unsourced[0]!.needs_input, true);
  });

  it('does not let the model claim a fact source on an open question', () => {
    const out = enforceFactRules(questions, [d('q0', 'Because.', { source: 'fact' })], emptyFacts());
    assert.equal(out[0]!.source, 'resume');
  });

  it('returns exactly one answer per question, in question order', () => {
    const out = enforceFactRules(questions, [d('q0', 'x'), d('q9', 'stray')], emptyFacts());
    assert.deepEqual(out.map(a => a.question_id), ['q0', 'q1', 'q2', 'q3']);
  });

  it('counts only blank flagged answers as still to fill', () => {
    const out = enforceFactRules(questions, [d('q0', 'x')], emptyFacts());
    // q1, q2 flagged blank; q3 sensitive is not counted.
    assert.equal(countNeedsInput(out), 2);
  });
});

describe('openQuestions / genericQuestions', () => {
  it('sends only open questions to the model', () => {
    const generic = genericQuestions('Acme');
    const open = openQuestions(generic).map(x => x.label);
    assert.ok(open.some(l => l.includes('Acme')));
    assert.ok(!open.some(l => /sponsor|authorized|salary|LinkedIn/i.test(l)));
  });
});

describe('mapGreenhouseQuestions', () => {
  it('keeps answerable custom questions and drops identity and upload fields', () => {
    const out = mapGreenhouseQuestions({
      questions: [
        { label: 'First Name', required: true, fields: [{ name: 'first_name', type: 'input_text' }] },
        { label: 'Resume/CV', required: true, fields: [{ name: 'resume', type: 'input_file' }] },
        { label: 'Why Acme?', required: true, fields: [{ name: 'q1', type: 'textarea' }] },
        {
          label: 'Do you require sponsorship?',
          required: true,
          fields: [{ name: 'q2', type: 'multi_value_single_select', values: [{ label: 'Yes', value: 1 }, { label: 'No', value: 0 }] }],
        },
        { label: 'Upload a writing sample', required: false, fields: [{ name: 'q3', type: 'input_file' }] },
      ],
    });
    assert.deepEqual(out.map(x => x.label), ['Why Acme?', 'Do you require sponsorship?']);
    assert.deepEqual(out.map(x => x.id), ['q0', 'q1']);
    assert.equal(out[1]!.kind, 'select');
    assert.deepEqual(out[1]!.options, ['Yes', 'No']);
  });

  it('returns nothing for an unexpected shape rather than throwing', () => {
    assert.deepEqual(mapGreenhouseQuestions({ nope: true }), []);
    assert.deepEqual(mapGreenhouseQuestions(null), []);
  });
});
