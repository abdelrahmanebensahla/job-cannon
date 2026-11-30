import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  applyPreferences,
  EMPTY_PREFERENCES,
  filterByPreferences,
  PreferencesInputSchema,
  toPreferences,
  type MatchPreferences,
} from '@/lib/preferences';
import type { Job, Profile } from '@/lib/types';

function job(overrides: Partial<Job> & { id: string }): Job {
  return {
    source: 'greenhouse',
    company: 'Acme',
    title: 'Software Engineer',
    location: 'Remote',
    remote: true,
    description: 'Build things.',
    url: 'https://example.com',
    posted_at: '2026-08-01T00:00:00.000Z',
    ...overrides,
  };
}

const PROFILE: Profile = {
  name: 'Test Candidate',
  target_roles: ['Software Engineer'],
  seniority: 'mid',
  skills: [{ name: 'TypeScript', years: 5 }],
  locations: ['Boston'],
  remote_ok: false,
  summary: 'A candidate.',
};

function prefs(p: Partial<MatchPreferences>): MatchPreferences {
  return { ...EMPTY_PREFERENCES, ...p };
}

describe('applyPreferences', () => {
  it('returns the resume profile unchanged with no overrides', () => {
    assert.deepEqual(applyPreferences(PROFILE, EMPTY_PREFERENCES), PROFILE);
  });

  it('overrides locations, seniority and remote_ok', () => {
    const out = applyPreferences(
      PROFILE,
      prefs({ locations: ['London'], seniority: 'senior', remote: 'yes' }),
    );
    assert.deepEqual(out.locations, ['London']);
    assert.equal(out.seniority, 'senior');
    assert.equal(out.remote_ok, true);
  });

  it('an empty locations override clears resume locations (not "use resume")', () => {
    assert.deepEqual(applyPreferences(PROFILE, prefs({ locations: [] })).locations, []);
  });

  it('"no" sets remote_ok false; "only" sets it true and keeps locations for region fit', () => {
    const open = { ...PROFILE, remote_ok: true };
    assert.equal(applyPreferences(open, prefs({ remote: 'no' })).remote_ok, false);
    const only = applyPreferences(PROFILE, prefs({ remote: 'only', locations: ['London'] }));
    assert.equal(only.remote_ok, true);
    assert.deepEqual(only.locations, ['London']);
  });

  it('does not mutate the input profile', () => {
    const copy = structuredClone(PROFILE);
    applyPreferences(PROFILE, prefs({ locations: ['London'], seniority: 'staff' }));
    assert.deepEqual(PROFILE, copy);
  });
});

describe('filterByPreferences', () => {
  const jobs = [
    job({ id: 'a', title: 'Engineering Manager' }),
    job({ id: 'b', title: 'Backend Engineer', company: 'CryptoCo' }),
    job({ id: 'c', title: 'Frontend Engineer', remote: false, location: 'London' }),
    job({ id: 'd', title: 'Platform Engineer', description: 'Report to your manager.' }),
  ];

  it('returns the same array when there is nothing to filter', () => {
    assert.equal(filterByPreferences(jobs, EMPTY_PREFERENCES), jobs);
  });

  it('drops jobs whose title or company contains an excluded term, case-insensitively', () => {
    const out = filterByPreferences(jobs, prefs({ excludedTerms: ['MANAGER', 'crypto'] }));
    assert.deepEqual(out.map(j => j.id), ['c', 'd']);
  });

  it('ignores the description when matching excluded terms', () => {
    const out = filterByPreferences(jobs, prefs({ excludedTerms: ['manager'] }));
    assert.ok(out.some(j => j.id === 'd'));
  });

  it('remote only drops non-remote jobs', () => {
    const out = filterByPreferences(jobs, prefs({ remote: 'only' }));
    assert.deepEqual(out.map(j => j.id), ['a', 'b', 'd']);
  });

  it('remote yes/no is not a hard filter', () => {
    assert.equal(filterByPreferences(jobs, prefs({ remote: 'no' })).length, 4);
    assert.equal(filterByPreferences(jobs, prefs({ remote: 'yes' })).length, 4);
  });
});

describe('PreferencesInputSchema', () => {
  it('trims, collapses whitespace and dedupes case-insensitively', () => {
    const r = PreferencesInputSchema.parse({
      locations: ['  New   York ', 'new york', '', 'London'],
      remote: null,
      seniority: null,
      excludedTerms: ['Crypto', 'crypto ', ' '],
    });
    assert.deepEqual(r.locations, ['New York', 'London']);
    assert.deepEqual(r.excludedTerms, ['Crypto']);
  });

  it('rejects unknown enums and one-character exclusions', () => {
    const base = { locations: null, remote: null, seniority: null, excludedTerms: [] };
    assert.equal(PreferencesInputSchema.safeParse({ ...base, remote: 'sometimes' }).success, false);
    assert.equal(PreferencesInputSchema.safeParse({ ...base, seniority: 'cto' }).success, false);
    assert.equal(PreferencesInputSchema.safeParse({ ...base, excludedTerms: ['c'] }).success, false);
  });

  it('caps list sizes', () => {
    const base = { locations: null, remote: null, seniority: null, excludedTerms: [] };
    const many = Array.from({ length: 11 }, (_, i) => `City ${i}`);
    assert.equal(PreferencesInputSchema.safeParse({ ...base, locations: many }).success, false);
  });
});

describe('toPreferences', () => {
  it('treats a missing row as no overrides', () => {
    assert.deepEqual(toPreferences(null), EMPTY_PREFERENCES);
    assert.deepEqual(toPreferences(undefined), EMPTY_PREFERENCES);
  });

  it('treats a left-join miss (all nulls) as no overrides', () => {
    assert.deepEqual(
      toPreferences({ locations: null, remote: null, seniority: null, excludedTerms: null }),
      EMPTY_PREFERENCES,
    );
  });

  it('drops unknown stored enum values instead of throwing', () => {
    const p = toPreferences({ locations: ['Berlin'], remote: 'bogus', seniority: 'cto', excludedTerms: ['x'] });
    assert.deepEqual(p, { locations: ['Berlin'], remote: null, seniority: null, excludedTerms: ['x'] });
  });
});
