import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Job, Profile } from './types';
import { JobSchema } from './types';
import { locationFit, seniorityFit, skillMatcher } from './job-filters';

let JOBS: Job[] | null = null;
let JOBS_PROMISE: Promise<Job[]> | null = null;

const CANDIDATE_LIMIT = 50;

async function readJobs(): Promise<Job[]> {
  const file = path.join(process.cwd(), 'data', 'jobs.json');
  const raw = await readFile(file, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error('data/jobs.json is not an array');
  }
  const out: Job[] = [];
  for (const item of parsed) {
    const r = JobSchema.safeParse(item);
    if (r.success) out.push(r.data);
  }
  return out;
}

export async function loadJobs(): Promise<Job[]> {
  if (JOBS) return JOBS;
  // Share one read across concurrent callers. Without this, several requests
  // arriving on a cold lambda each parse the same ~25 MB file — the cache is
  // only populated after the await, so they all miss.
  JOBS_PROMISE ??= readJobs().then(
    jobs => {
      JOBS = jobs;
      JOBS_PROMISE = null;
      return jobs;
    },
    err => {
      JOBS_PROMISE = null;
      throw err;
    },
  );
  return JOBS_PROMISE;
}

export type JobsMeta = {
  count: number;
  companies: number;
  sources: string[];
  generatedAt: string;
};

let META: JobsMeta | null = null;

/**
 * Corpus stats from the sidecar `data/jobs-meta.json` written by the scrape.
 *
 * Exists so a page that only wants to print "ranked from N roles" doesn't read
 * and parse the whole ~44 MB corpus to call `.length` on it. Returns null when
 * the sidecar is missing (a checkout that hasn't scraped yet) — callers must
 * treat the stat line as optional, never as a hard dependency.
 */
export async function loadJobsMeta(): Promise<JobsMeta | null> {
  if (META) return META;
  try {
    const file = path.join(process.cwd(), 'data', 'jobs-meta.json');
    const parsed = JSON.parse(await readFile(file, 'utf8')) as JobsMeta;
    if (typeof parsed?.count !== 'number') return null;
    META = parsed;
    return META;
  } catch {
    return null;
  }
}

/**
 * Compares real instants. The sources disagree on ISO format — Greenhouse and
 * Ashby emit UTC offsets (`...-04:00`), Lever and RemoteOK emit `Z` — so a
 * lexical compare interleaves them incorrectly. Mirrors `byPostedAtDesc` in
 * scripts/scrape.ts.
 */
function byPostedAtDesc(a: Job, b: Job): number {
  return (Date.parse(b.posted_at) || 0) - (Date.parse(a.posted_at) || 0);
}

/**
 * Narrow the corpus to the jobs worth paying Claude to rank.
 *
 * Every job is sorted into one of four tiers, and the slate is filled tier by
 * tier, freshest first within each:
 *
 *   0. fits location/remote + seniority, and mentions a top-5 skill
 *   1. fits location/remote + seniority, no skill mention
 *   2. mentions a skill but misses on location or seniority
 *   3. everything else
 *
 * Tiers 2–3 are padding: they only appear when the fitting jobs run out, so
 * Claude still sees a full slate. Fit beats skill because a perfect-stack job
 * in the wrong city is worth less to the candidate than a near-miss stack in
 * theirs, and the ranker can judge stack fit but can't conjure local jobs that
 * were never sent to it. A London onsite profile used to get 0 London jobs in
 * its pool.
 *
 * Skills match on word boundaries (see `skillMatcher`), not as substrings —
 * "Go" used to substring-match 9,791 of 12,009 jobs.
 *
 * Reads only `profile.skills`, `.locations`, `.remote_ok` and `.seniority`, so
 * user preferences can be applied by overriding those fields before the call.
 *
 * `excludeIds` drops jobs the user has already been sent, so a daily digest
 * doesn't re-serve yesterday's list against a corpus that turns over slowly.
 */
export function preFilter(
  jobs: Job[],
  profile: Profile,
  excludeIds?: ReadonlySet<string>,
): Job[] {
  const pool =
    excludeIds && excludeIds.size > 0 ? jobs.filter(j => !excludeIds.has(j.id)) : jobs;

  const skillMatchers = [...profile.skills]
    .sort((a, b) => b.years - a.years)
    .slice(0, 5)
    .map(s => skillMatcher(s.name))
    .filter((m): m is NonNullable<typeof m> => m !== null);

  const placeOk = locationFit(profile);
  const levelOk = seniorityFit(profile.seniority);

  const tiers: Job[][] = [[], [], [], []];
  for (const job of pool) {
    const hay = `${job.title} ${job.description}`;
    const skill = skillMatchers.some(m => m(hay));
    const fit = placeOk(job) && levelOk(job);
    tiers[fit ? (skill ? 0 : 1) : skill ? 2 : 3].push(job);
  }

  const out: Job[] = [];
  for (const tier of tiers) {
    if (out.length >= CANDIDATE_LIMIT) break;
    tier.sort(byPostedAtDesc);
    out.push(...tier.slice(0, CANDIDATE_LIMIT - out.length));
  }
  return out;
}
