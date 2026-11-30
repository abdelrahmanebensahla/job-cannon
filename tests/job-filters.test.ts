import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  locationFit,
  locationTerms,
  regionsOf,
  seniorityFit,
  skillMatcher,
  titleLevel,
} from '@/lib/job-filters';
import type { Job } from '@/lib/types';

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 'x',
    source: 'greenhouse',
    company: 'Acme',
    title: 'Software Engineer',
    location: 'London, UK',
    remote: false,
    description: '',
    url: 'https://example.com',
    posted_at: '2026-08-01T00:00:00.000Z',
    ...overrides,
  };
}

function hits(skill: string, text: string): boolean {
  const m = skillMatcher(skill);
  assert.ok(m, `matcher for ${skill}`);
  return m(text);
}

describe('skillMatcher', () => {
  it('matches on word boundaries, not substrings', () => {
    assert.equal(hits('Rust', 'We build trust with customers.'), false);
    assert.equal(hits('Java', 'Strong JavaScript skills.'), false);
    assert.equal(hits('Rust', 'Systems code in Rust.'), true);
  });

  it('does not let a short language match English words', () => {
    assert.equal(hits('Go', 'Ready to go above and beyond.'), false);
    assert.equal(hits('Go', 'A go-getter attitude.'), false);
    assert.equal(hits('Go', 'Proficient in Go, TypeScript or Python.'), true);
    assert.equal(hits('Go', 'Experience with Go.'), true);
  });

  it('skips known false friends like "Go To Market"', () => {
    assert.equal(hits('Go', 'Join our Go To Market team.'), false);
    assert.equal(hits('Go', 'Partner with Go-to-Market leadership.'), false);
  });

  it('keeps single letters out of other tokens', () => {
    assert.equal(hits('C', 'Modern C++ and C# experience.'), false);
    assert.equal(hits('C', 'Firmware in C and assembly.'), true);
    assert.equal(hits('R', 'Analysis in R or Python.'), true);
    assert.equal(hits('R', 'Our R&D org.'), false);
    assert.equal(hits('T', 'Customers like AT&T.'), false);
  });

  it('handles skills that contain symbols', () => {
    assert.equal(hits('C++', 'Modern C++ required.'), true);
    assert.equal(hits('C#', 'C#/.NET backend.'), true);
    assert.equal(hits('.NET', 'C#/.NET backend.'), true);
    assert.equal(hits('Node.js', 'APIs in Node.js.'), true);
  });

  it('is case-insensitive for longer skills', () => {
    assert.equal(hits('typescript', 'Senior TYPESCRIPT engineer'), true);
  });

  it('returns null for an empty skill', () => {
    assert.equal(skillMatcher('  '), null);
  });
});

describe('locationTerms', () => {
  it('uses the city, not the state or country tail', () => {
    assert.deepEqual(locationTerms('London, UK'), ['london']);
    assert.deepEqual(locationTerms('Austin, TX'), ['austin']);
  });

  it('expands known aliases', () => {
    assert.ok(locationTerms('NYC').includes('new york'));
    assert.ok(locationTerms('Bangalore, India').includes('bengaluru'));
  });

  it('treats "Remote" as no place', () => {
    assert.deepEqual(locationTerms('Remote'), []);
  });
});

describe('locationFit', () => {
  it('fits everything when the profile names no location', () => {
    const fit = locationFit({ locations: [], remote_ok: false });
    assert.equal(fit(job({ location: 'Tokyo, Japan' })), true);
  });

  it('reads no locations plus remote_ok as remote-only', () => {
    const fit = locationFit({ locations: [], remote_ok: true });
    assert.equal(fit(job({ location: 'Bengaluru, India', remote: false })), false);
    assert.equal(fit(job({ location: 'US Only', remote: true })), true);
  });

  it('matches a city across source spellings', () => {
    const fit = locationFit({ locations: ['New York, NY'], remote_ok: false });
    assert.equal(fit(job({ location: 'New York City Office' })), true);
    assert.equal(fit(job({ location: 'NYC' })), true);
    assert.equal(fit(job({ location: 'San Francisco, CA | New York City, NY' })), true);
    assert.equal(fit(job({ location: 'San Francisco, CA' })), false);
  });

  it('admits remote jobs only when remote_ok', () => {
    const remote = job({ location: 'Remote', remote: true });
    assert.equal(locationFit({ locations: ['London'], remote_ok: true })(remote), true);
    assert.equal(locationFit({ locations: ['London'], remote_ok: false })(remote), false);
  });

  it('admits remote jobs only from the candidate region', () => {
    const london = locationFit({ locations: ['London, UK'], remote_ok: true });
    assert.equal(london(job({ location: 'US Only', remote: true })), false);
    assert.equal(london(job({ location: 'San Francisco', remote: true })), false);
    assert.equal(london(job({ location: 'Remote - EMEA', remote: true })), true);
    assert.equal(london(job({ location: 'United Kingdom (Remote)', remote: true })), true);
    assert.equal(london(job({ location: 'Worldwide', remote: true })), true);

    const nyc = locationFit({ locations: ['New York, NY'], remote_ok: true });
    assert.equal(nyc(job({ location: 'Remote, United States', remote: true })), true);
    assert.equal(nyc(job({ location: 'US-WA-Bellevue', remote: true })), true);
    assert.equal(nyc(job({ location: 'Canada Only', remote: true })), false);
  });

  it('admits any remote job when the candidate region is unknown', () => {
    const fit = locationFit({ locations: ['Springfield'], remote_ok: true });
    assert.equal(fit(job({ location: 'US Only', remote: true })), true);
  });

  it('keeps a remote job that names the candidate city', () => {
    const fit = locationFit({ locations: ['London'], remote_ok: false });
    assert.equal(fit(job({ location: 'Remote, London', remote: true })), true);
  });

  it('does not let a short alias match inside another city', () => {
    const fit = locationFit({ locations: ['LA'], remote_ok: false });
    assert.equal(fit(job({ location: 'Atlanta, GA' })), false);
    assert.equal(fit(job({ location: 'Los Angeles, CA' })), true);
  });

  it('rejects a job with no location unless remote fits', () => {
    assert.equal(locationFit({ locations: ['London'], remote_ok: false })(job({ location: null })), false);
  });
});

describe('regionsOf', () => {
  it('resolves countries, cities, umbrella regions and US state codes', () => {
    assert.deepEqual([...regionsOf('London')], ['uk']);
    assert.deepEqual([...regionsOf('Austin, TX')].sort(), ['us']);
    assert.deepEqual([...regionsOf('Remote - EMEA')].sort(), ['eu', 'uk']);
    assert.deepEqual([...regionsOf('Remote, Canada; Remote, United States')].sort(), ['ca', 'us']);
    assert.equal(regionsOf('Remote').size, 0);
    assert.equal(regionsOf(null).size, 0);
  });
});

describe('titleLevel', () => {
  it('reads common markers', () => {
    assert.equal(titleLevel('Software Engineering Intern'), 'intern');
    assert.equal(titleLevel('New Grad Software Engineer'), 'junior');
    assert.equal(titleLevel('Software Engineer I'), 'junior');
    assert.equal(titleLevel('Software Engineer II'), null);
    assert.equal(titleLevel('Sr. Backend Engineer'), 'senior');
    assert.equal(titleLevel('Senior Staff Engineer'), 'staff');
    assert.equal(titleLevel('Director of Engineering'), 'exec');
    assert.equal(titleLevel('Backend Engineer'), null);
  });
});

describe('seniorityFit', () => {
  it('allows one level either way and every unmarked title', () => {
    const mid = seniorityFit('mid');
    assert.equal(mid(job({ title: 'Senior Engineer' })), true);
    assert.equal(mid(job({ title: 'Staff Engineer' })), false);
    assert.equal(mid(job({ title: 'Engineering Intern' })), false);
    assert.equal(mid(job({ title: 'Backend Engineer' })), true);
  });

  it('keeps junior candidates away from senior roles', () => {
    const junior = seniorityFit('junior');
    assert.equal(junior(job({ title: 'Senior Engineer' })), false);
    assert.equal(junior(job({ title: 'Junior Engineer' })), true);
  });
});
