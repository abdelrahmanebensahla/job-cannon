import { z } from 'zod';

import type { Job, Profile } from './types';

/**
 * User-editable match preferences. Every field is an *override*: `null` (or an
 * empty list for excluded terms) means "use what we extracted from the resume".
 *
 * This module is deliberately pure — no DB, no `server-only` — so the cron
 * route, the API route and tests can all share it.
 *
 * How preferences reach the pipeline, in two halves:
 *
 * - `applyPreferences` folds locations / remote / seniority into the Profile.
 *   Everything downstream (preFilter, rankJobs' prompt) already reads those
 *   Profile fields, so the override flows through without either of them
 *   knowing preferences exist.
 * - `filterByPreferences` is the hard filter: it removes jobs the user never
 *   wants to see (excluded terms, and on-site roles for "remote only") before
 *   preFilter picks candidates. These are vetoes, not signals for the ranker,
 *   so they're enforced in code rather than left to the prompt.
 */

export const SENIORITY_LEVELS = ['intern', 'junior', 'mid', 'senior', 'staff'] as const;

/**
 * `only`: remote roles exclusively (hard filter + remote_ok on the profile).
 * `yes`: open to remote alongside the listed locations.
 * `no`: on-site / in-office only.
 */
export const REMOTE_PREFERENCES = ['only', 'yes', 'no'] as const;
export type RemotePreference = (typeof REMOTE_PREFERENCES)[number];

export const MAX_LOCATIONS = 10;
export const MAX_EXCLUDED_TERMS = 25;

export type MatchPreferences = {
  locations: string[] | null;
  remote: RemotePreference | null;
  seniority: Profile['seniority'] | null;
  excludedTerms: string[];
};

export const EMPTY_PREFERENCES: MatchPreferences = {
  locations: null,
  remote: null,
  seniority: null,
  excludedTerms: [],
};

/** Trim, drop empties, dedupe case-insensitively (first spelling wins). */
function cleanList(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const v = raw.trim().replace(/\s+/g, ' ');
    if (!v) continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

/** Request body for PUT /api/preferences. */
export const PreferencesInputSchema = z.object({
  locations: z
    .array(z.string().max(80))
    .max(MAX_LOCATIONS * 2)
    .nullable()
    .transform(v => (v === null ? null : cleanList(v)))
    .pipe(z.array(z.string()).max(MAX_LOCATIONS).nullable()),
  remote: z.enum(REMOTE_PREFERENCES).nullable(),
  seniority: z.enum(SENIORITY_LEVELS).nullable(),
  excludedTerms: z
    .array(z.string().max(60))
    .max(MAX_EXCLUDED_TERMS * 2)
    .transform(cleanList)
    .pipe(z.array(z.string().min(2)).max(MAX_EXCLUDED_TERMS)),
});

export type PreferencesInput = z.infer<typeof PreferencesInputSchema>;

/**
 * Normalise a stored row (or nothing) into MatchPreferences. Tolerates junk in
 * the DB — an unknown enum value is treated as "no override" rather than
 * crashing the digest for that user.
 */
export function toPreferences(
  row:
    | {
        locations: string[] | null;
        remote: string | null;
        seniority: string | null;
        excludedTerms: string[] | null;
      }
    | null
    | undefined,
): MatchPreferences {
  if (!row) return EMPTY_PREFERENCES;
  return {
    locations: row.locations ? cleanList(row.locations) : null,
    remote: (REMOTE_PREFERENCES as readonly string[]).includes(row.remote ?? '')
      ? (row.remote as RemotePreference)
      : null,
    seniority: (SENIORITY_LEVELS as readonly string[]).includes(row.seniority ?? '')
      ? (row.seniority as Profile['seniority'])
      : null,
    excludedTerms: cleanList(row.excludedTerms ?? []),
  };
}

/** The profile the pipeline should match against: resume, with overrides on top. */
export function applyPreferences(profile: Profile, prefs: MatchPreferences): Profile {
  const out: Profile = { ...profile };
  if (prefs.locations !== null) out.locations = prefs.locations;
  if (prefs.seniority !== null) out.seniority = prefs.seniority;
  if (prefs.remote !== null) out.remote_ok = prefs.remote !== 'no';
  // "Remote only" keeps locations on purpose: on-site roles are already gone
  // (filterByPreferences), and preFilter uses locations to tell which remote
  // roles are open to the candidate's region (a London candidate shouldn't
  // get "US only" remote roles).
  return out;
}

/**
 * Hard vetoes, applied before preFilter.
 *
 * Excluded terms match the job **title and company** only (case-insensitive
 * substring). Matching the description too would be far too aggressive: a
 * user excluding "manager" doesn't want to lose every IC role that mentions
 * "you'll work with your manager".
 *
 * Returns the input array untouched when there's nothing to filter, so the
 * common no-preferences path costs nothing on a ~12K-job corpus.
 */
export function filterByPreferences(jobs: Job[], prefs: MatchPreferences): Job[] {
  const terms = prefs.excludedTerms.map(t => t.toLowerCase());
  const remoteOnly = prefs.remote === 'only';
  if (terms.length === 0 && !remoteOnly) return jobs;

  return jobs.filter(job => {
    if (remoteOnly && !job.remote) return false;
    if (terms.length === 0) return true;
    const hay = `${job.title} ${job.company}`.toLowerCase();
    return !terms.some(t => hay.includes(t));
  });
}

export function hasAnyPreference(prefs: MatchPreferences): boolean {
  return (
    prefs.locations !== null ||
    prefs.remote !== null ||
    prefs.seniority !== null ||
    prefs.excludedTerms.length > 0
  );
}
