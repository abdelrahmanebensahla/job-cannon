import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DIGEST_RETENTION_DAYS,
  daysAgoInET,
  describeNextDigest,
  formatLongDate,
  formatShortDate,
  nextDigestAt,
  todayInET,
} from '@/lib/date';

// These helpers exist because of two real bugs: a digest keyed to the wrong
// day, and an "Invalid time value" crash when a full ISO string hit a parser
// that only expected YYYY-MM-DD. The tests pin both.
describe('todayInET', () => {
  it('uses the ET calendar day, not UTC', () => {
    // 03:00 UTC on the 28th is still 23:00 on the 27th in New York.
    assert.equal(todayInET(new Date('2026-08-28T03:00:00Z')), '2026-08-27');
  });

  it('rolls over at ET midnight, not UTC midnight', () => {
    assert.equal(todayInET(new Date('2026-08-28T04:00:00Z')), '2026-08-28');
  });

  it('always returns a sortable YYYY-MM-DD string', () => {
    assert.match(todayInET(new Date('2026-01-05T18:00:00Z')), /^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('daysAgoInET', () => {
  it('walks back whole days on the ET calendar', () => {
    assert.equal(daysAgoInET(1, new Date('2026-08-28T18:00:00Z')), '2026-08-27');
    assert.equal(daysAgoInET(30, new Date('2026-08-28T18:00:00Z')), '2026-07-29');
  });

  it('agrees with the retention constant the policy promises', () => {
    assert.equal(DIGEST_RETENTION_DAYS, 30);
  });

  it('crosses a month boundary correctly', () => {
    assert.equal(daysAgoInET(5, new Date('2026-03-03T18:00:00Z')), '2026-02-26');
  });
});

describe('formatShortDate / formatLongDate', () => {
  it('formats a date-only string without slipping a day westward', () => {
    // The naive `new Date('2026-08-27')` parses as UTC midnight, which is the
    // 26th in ET. The noon-UTC anchor is what prevents that.
    assert.equal(formatShortDate('2026-08-27'), 'Aug 27');
    assert.equal(formatLongDate('2026-08-27'), 'August 27, 2026');
  });

  it('accepts a full ISO string — the SubscriptionView case', () => {
    // Before the length check, this path built '2026-08-27T12:00:00.000ZT12:00:00Z'
    // and threw "Invalid time value" at format time.
    assert.doesNotThrow(() => formatShortDate('2026-08-27T18:30:00.000Z'));
    assert.equal(formatShortDate('2026-08-27T18:30:00.000Z'), 'Aug 27');
  });

  it('accepts a Date instance', () => {
    assert.equal(formatShortDate(new Date('2026-08-27T18:30:00.000Z')), 'Aug 27');
  });

  it('handles the first of a month in both formats', () => {
    assert.equal(formatLongDate('2026-01-01'), 'January 1, 2026');
    assert.equal(formatLongDate('2026-01-01T12:00:00.000Z'), 'January 1, 2026');
  });
});

// Digests go out 13:00 UTC Mon–Fri. The copy used to say "tomorrow at 8am ET"
// unconditionally, which was wrong for Friday/Saturday signups and wrong about
// the hour all summer (13:00 UTC is 9am EDT).
describe('nextDigestAt', () => {
  it('is later the same day before the run', () => {
    // Mon 30 Nov 2026, 03:00 UTC
    assert.equal(nextDigestAt(new Date('2026-11-30T03:00:00Z')).toISOString(), '2026-11-30T13:00:00.000Z');
  });

  it('moves to the next day once the run has started', () => {
    assert.equal(nextDigestAt(new Date('2026-11-30T13:00:00Z')).toISOString(), '2026-12-01T13:00:00.000Z');
  });

  it('skips the weekend', () => {
    // Fri 4 Dec 2026, after the run → Mon 7 Dec
    assert.equal(nextDigestAt(new Date('2026-12-04T15:00:00Z')).toISOString(), '2026-12-07T13:00:00.000Z');
  });
});

describe('describeNextDigest', () => {
  it('says "today" before the morning run', () => {
    assert.equal(describeNextDigest(new Date('2026-11-30T11:00:00Z')), 'today at 8am ET');
  });

  it('says "tomorrow" on a weekday evening', () => {
    assert.equal(describeNextDigest(new Date('2026-12-01T22:00:00Z')), 'tomorrow at 8am ET');
  });

  it('names Monday for a Friday signup', () => {
    assert.equal(describeNextDigest(new Date('2026-12-04T20:00:00Z')), 'Monday at 8am ET');
  });

  it('names Monday for a Saturday signup', () => {
    assert.equal(describeNextDigest(new Date('2026-12-05T15:00:00Z')), 'Monday at 8am ET');
  });

  it('says "tomorrow" late Sunday ET', () => {
    // Sun 6 Dec 23:30 ET = Mon 7 Dec 04:30 UTC; the ET day is still Sunday.
    assert.equal(describeNextDigest(new Date('2026-12-07T04:30:00Z')), 'tomorrow at 8am ET');
  });

  it('reports 9am in summer, when 13:00 UTC is EDT', () => {
    // Wed 15 Jul 2026, 20:00 UTC
    assert.equal(describeNextDigest(new Date('2026-07-15T20:00:00Z')), 'tomorrow at 9am ET');
  });
});
