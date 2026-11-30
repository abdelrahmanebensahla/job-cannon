/**
 * "Today" in America/New_York as a YYYY-MM-DD string. The daily digest is
 * keyed by date (no time), and the cron runs at 13:00 UTC (= 8am EST /
 * 9am EDT), so the user-facing "today" is the ET date.
 */
export function todayInET(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Parse the date input into a Date. Accepts:
 *   - A Date instance (returned as-is).
 *   - A YYYY-MM-DD date-only string — anchored at 12:00 UTC so the ET
 *     formatter never rolls back to the previous day for timezones west
 *     of UTC.
 *   - A full ISO 8601 string (e.g. from new Date().toISOString()) — parsed
 *     directly; SubscriptionView fields like `endsAt` and `renewsAt` come
 *     through this path. Without the length check, the legacy
 *     `input + 'T12:00:00Z'` would corrupt an ISO string and throw
 *     "Invalid time value" at format time.
 */
function toDate(input: string | Date): Date {
  if (typeof input !== 'string') return input;
  return new Date(input.length === 10 ? input + 'T12:00:00Z' : input);
}

/**
 * Pretty-prints a YYYY-MM-DD date string, ISO string, or Date as e.g. "May 24".
 */
export function formatShortDate(input: string | Date): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'America/New_York',
  }).format(toDate(input));
}

export function formatLongDate(input: string | Date): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/New_York',
  }).format(toDate(input));
}

/**
 * The ET date N days before today, as YYYY-MM-DD. Used for retention cutoffs
 * and history windows — both must agree, and both are anchored to the same
 * America/New_York "day" the digest itself is keyed by (see todayInET).
 */
export function daysAgoInET(days: number, now: Date = new Date()): string {
  return todayInET(new Date(now.getTime() - days * 86_400_000));
}

/** How long a generated digest is retained. Mirrored in the privacy policy. */
export const DIGEST_RETENTION_DAYS = 30;

/**
 * The digest cron's UTC hour. Must match `vercel.json` ("0 13 * * 1-5").
 * The schedule is fixed in UTC, so the ET wall-clock time moves with DST:
 * 8am in winter (EST), 9am in summer (EDT).
 */
export const DIGEST_CRON_UTC_HOUR = 13;

/** The next digest run strictly after `now`: 13:00 UTC on a Mon–Fri (UTC) day. */
export function nextDigestAt(now: Date = new Date()): Date {
  const next = new Date(now);
  next.setUTCHours(DIGEST_CRON_UTC_HOUR, 0, 0, 0);
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  while (next.getUTCDay() === 0 || next.getUTCDay() === 6) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next;
}

/** The calendar day after a YYYY-MM-DD string, DST-proof (noon-anchored). */
function nextCalendarDay(ymd: string): string {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * When the next digest lands, phrased for copy: "today at 8am ET",
 * "tomorrow at 8am ET", or "Monday at 8am ET". Replaces a hardcoded
 * "tomorrow", which was wrong for anyone signing up on a Friday or Saturday
 * (digests are weekday-only) and the hour was wrong half the year.
 */
export function describeNextDigest(now: Date = new Date()): string {
  const next = nextDigestAt(now);
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    hour12: true,
    timeZone: 'America/New_York',
  }).formatToParts(next);
  const hour = parts.find(p => p.type === 'hour')?.value ?? '';
  const period = (parts.find(p => p.type === 'dayPeriod')?.value ?? '').toLowerCase();
  const time = `${hour}${period} ET`;

  const today = todayInET(now);
  const day = todayInET(next);
  if (day === today) return `today at ${time}`;
  if (day === nextCalendarDay(today)) return `tomorrow at ${time}`;
  const weekday = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    timeZone: 'America/New_York',
  }).format(next);
  return `${weekday} at ${time}`;
}
