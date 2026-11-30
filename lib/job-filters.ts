import type { Job, Profile } from './types';

/**
 * Pure predicates behind `preFilter`. Kept apart from `lib/jobs.ts` so they
 * can be tested without touching the filesystem, and so the thresholds live
 * next to the reasoning for them.
 */

type Seniority = Profile['seniority'];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ── Skills ──────────────────────────────────────────────────────────────────

/**
 * Skills at or under this length match case-sensitively. "Go", "R" and "C"
 * are English words or single letters: case-insensitive, "Go" hit 3,480 of
 * 12,009 jobs on word boundaries alone (9,791 as a substring); case-sensitive
 * it is ~950, nearly all real language mentions.
 */
const CASE_SENSITIVE_MAX_LEN = 2;

/**
 * Phrases that look like a skill on a word boundary but aren't. Keyed by the
 * lowercased skill; the value is a negative lookahead appended after it.
 * "Go To Market" is the big one — every GTM role at OpenAI/Anthropic-scale
 * companies says it. Spelled with character classes because short skills
 * match case-sensitively, and the phrase shows up as "Go To Market" and
 * "go-to-market" alike.
 */
const FALSE_FRIENDS: Record<string, string> = {
  go: '(?![\\s-]+[Tt][Oo][\\s-]+[Mm][Aa][Rr][Kk][Ee][Tt])',
};

/**
 * Builds a matcher for one skill. A "word" here is bounded by anything that
 * isn't a letter, digit, `+` or `#`, so "C" doesn't match inside "C++" or
 * "C#", "Java" doesn't match "JavaScript", and "Rust" doesn't match "trust".
 * A trailing `.` is allowed (end of sentence: "…in Go.") but a leading one
 * isn't required, so ".NET" and "Node.js" match as written.
 *
 * Short skills also refuse an adjoining hyphen or ampersand ("go-to",
 * "R&D", "AT&T") — "R&D" alone put R on hundreds of sales and ops roles.
 */
export function skillMatcher(skill: string): ((text: string) => boolean) | null {
  const name = skill.trim();
  if (name.length === 0) return null;

  const short = name.length <= CASE_SENSITIVE_MAX_LEN;
  const before = short ? '(?<![A-Za-z0-9+#&])' : '(?<![A-Za-z0-9+#])';
  const after = short ? '(?![A-Za-z0-9+#&-])' : '(?![A-Za-z0-9+#])';
  const friend = FALSE_FRIENDS[name.toLowerCase()] ?? '';
  const re = new RegExp(
    `${before}${escapeRegExp(name)}${after}${friend}`,
    short ? '' : 'i',
  );
  return text => re.test(text);
}

// ── Location + remote ───────────────────────────────────────────────────────

/**
 * Spellings the sources use for the same place. Each group is matched as a
 * unit: a candidate in any spelling matches a job in any other. Only cities
 * with real volume in the corpus are listed — a city absent here still
 * matches by its own name.
 */
const CITY_ALIASES: string[][] = [
  ['new york', 'new york city', 'nyc', 'manhattan', 'brooklyn'],
  ['san francisco', 'sf', 'bay area', 'sf bay area'],
  ['washington', 'washington dc', 'washington d.c.', 'dc', 'd.c.'],
  ['bengaluru', 'bangalore'],
  ['los angeles', 'la'],
  ['gurugram', 'gurgaon'],
  ['mumbai', 'bombay'],
];

function normalizePlace(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * The searchable terms for one profile location. "London, UK" → the city
 * ("london"). A single-segment value ("Canada", "Remote") is used whole.
 *
 * Only the first comma segment is used for multi-segment values: the state or
 * country tail ("CA", "UK") would turn a San Francisco candidate into
 * "anywhere in California".
 */
export function locationTerms(location: string): string[] {
  const head = normalizePlace(location.split(/[,(|•;]/)[0] ?? '');
  if (head.length < 2 || head === 'remote') return [];
  const group = CITY_ALIASES.find(g => g.includes(head));
  return group ?? [head];
}

export type LocationMatcher = (job: Job) => boolean;

/**
 * Returns a predicate for "this job's location is somewhere the candidate
 * named", or null if the profile names nowhere usable (no constraint).
 */
export function locationMatcher(locations: readonly string[]): LocationMatcher | null {
  const terms = [...new Set(locations.flatMap(locationTerms))];
  if (terms.length === 0) return null;
  // Short aliases ("sf", "la", "dc") are matched case-insensitively but on
  // strict word boundaries, so "la" doesn't match "Atlanta" or "Lagos".
  const re = new RegExp(
    `(?<![a-z0-9])(?:${terms.map(escapeRegExp).join('|')})(?![a-z0-9])`,
    'i',
  );
  return job => job.location != null && re.test(job.location);
}

// ── Remote regions ──────────────────────────────────────────────────────────

/**
 * Coarse hiring regions. Most "remote" postings are remote *within* somewhere:
 * of 4,548 remote jobs in the 2026-11-30 corpus, the top entries are
 * "San Francisco" (610), "US Only" (217) and "United States (Remote)" (116).
 * Without this, a London candidate open to remote gets a pool of US-only roles.
 */
export type Region = 'us' | 'ca' | 'uk' | 'eu' | 'in' | 'apac' | 'latam';

/** Words in a location string that name a region (or several). */
const REGION_TERMS: [string, Region[]][] = [
  ['united states', ['us']], ['usa', ['us']], ['u.s.a.', ['us']], ['u.s.', ['us']], ['us', ['us']],
  ['north america', ['us', 'ca']], ['amer', ['us', 'ca', 'latam']], ['americas', ['us', 'ca', 'latam']],
  ['canada', ['ca']],
  ['united kingdom', ['uk']], ['uk', ['uk']], ['england', ['uk']], ['scotland', ['uk']], ['great britain', ['uk']],
  ['emea', ['uk', 'eu']], ['europe', ['uk', 'eu']], ['european union', ['eu']], ['eu', ['eu']],
  ['ireland', ['eu']], ['germany', ['eu']], ['france', ['eu']], ['spain', ['eu']], ['netherlands', ['eu']],
  ['portugal', ['eu']], ['italy', ['eu']], ['poland', ['eu']], ['sweden', ['eu']], ['denmark', ['eu']],
  ['switzerland', ['eu']], ['austria', ['eu']], ['belgium', ['eu']], ['finland', ['eu']], ['norway', ['eu']],
  ['india', ['in']],
  ['apac', ['apac', 'in']], ['asia', ['apac', 'in']], ['singapore', ['apac']], ['japan', ['apac']],
  ['korea', ['apac']], ['australia', ['apac']], ['new zealand', ['apac']],
  ['latam', ['latam']], ['latin america', ['latam']], ['brazil', ['latam']], ['mexico', ['latam']],
  ['argentina', ['latam']], ['colombia', ['latam']],
];

/** Cities with volume in the corpus, so "London" or "San Francisco" alone resolve. */
const CITY_REGION: [string, Region][] = [
  ...[
    'san francisco', 'bay area', 'new york', 'nyc', 'seattle', 'boston', 'austin', 'chicago',
    'los angeles', 'washington', 'denver', 'menlo park', 'mountain view', 'san mateo', 'palo alto',
    'foster city', 'sunnyvale', 'san jose', 'bellevue', 'atlanta', 'portland', 'miami', 'redwood city',
  ].map(c => [c, 'us'] as [string, Region]),
  ...['toronto', 'vancouver', 'montreal'].map(c => [c, 'ca'] as [string, Region]),
  ...['london', 'manchester', 'edinburgh', 'cambridge, uk'].map(c => [c, 'uk'] as [string, Region]),
  ...[
    'dublin', 'paris', 'berlin', 'munich', 'amsterdam', 'madrid', 'barcelona', 'lisbon',
    'zurich', 'stockholm', 'warsaw', 'copenhagen', 'vienna',
  ].map(c => [c, 'eu'] as [string, Region]),
  ...['bengaluru', 'bangalore', 'hyderabad', 'mumbai', 'delhi', 'pune', 'gurugram', 'gurgaon', 'chennai']
    .map(c => [c, 'in'] as [string, Region]),
  ...['singapore', 'tokyo', 'seoul', 'sydney', 'melbourne', 'hong kong']
    .map(c => [c, 'apac'] as [string, Region]),
  ...['sao paulo', 'são paulo', 'mexico city', 'buenos aires', 'bogota']
    .map(c => [c, 'latam'] as [string, Region]),
];

const REGION_RE: [RegExp, Region[]][] = [
  ...REGION_TERMS,
  ...CITY_REGION.map(([c, r]): [string, Region[]] => [c, [r]]),
].map(([term, regions]) => [
  new RegExp(`(?<![a-z0-9])${escapeRegExp(term)}(?![a-z0-9])`, 'i'),
  regions,
]);

/** ", CA" / "US-WA-Bellevue" style US state codes. Case-sensitive on purpose. */
const US_STATE_RE =
  /(?:,\s*|US-)(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b/;

/** Every region a location string names. Empty means "nowhere in particular". */
export function regionsOf(location: string | null): Set<Region> {
  const out = new Set<Region>();
  if (!location) return out;
  for (const [re, regions] of REGION_RE) {
    if (re.test(location)) regions.forEach(r => out.add(r));
  }
  if (US_STATE_RE.test(location)) out.add('us');
  return out;
}

// ── Location fit ────────────────────────────────────────────────────────────

/**
 * Does the job's location/remote setup fit the candidate?
 *
 * - No usable locations and `remote_ok` → only remote jobs fit. Remote is
 *   the one place the candidate said they'd work; reading "no city" as
 *   "anywhere onsite" put Bengaluru onsite roles in a US remote profile's
 *   pool (eval location fit 0.07).
 * - No usable locations, not `remote_ok` → no location constraint.
 * - `remote_ok` → jobs in a named location fit, and so do remote jobs open to
 *   the candidate's region. A remote job that names no region ("Remote",
 *   "Worldwide") is treated as open to all; if the candidate's own region
 *   can't be resolved, every remote job fits.
 * - not `remote_ok` → only jobs in a named location fit. A remote job that
 *   names the candidate's city ("Remote, London") still passes.
 */
export function locationFit(profile: Pick<Profile, 'locations' | 'remote_ok'>): LocationMatcher {
  const inPlace = locationMatcher(profile.locations);
  if (!inPlace) return profile.remote_ok ? job => job.remote : () => true;
  if (!profile.remote_ok) return inPlace;

  const home = new Set(profile.locations.flatMap(l => [...regionsOf(l)]));
  const remoteOpenToHome = (job: Job): boolean => {
    if (home.size === 0) return true;
    const where = regionsOf(job.location);
    return where.size === 0 || [...where].some(r => home.has(r));
  };
  return job => inPlace(job) || (job.remote && remoteOpenToHome(job));
}

// ── Seniority ───────────────────────────────────────────────────────────────

/** A title's level, or null when the title carries no marker. */
export type TitleLevel = Seniority | 'exec';

/**
 * Ordered most-specific first: "Senior Staff Engineer" is staff, "Director of
 * Engineering" is exec, "Engineering Manager, New Grad Hiring" is junior.
 */
const LEVEL_PATTERNS: [TitleLevel, RegExp][] = [
  ['intern', /\b(?:intern|internship|co-?op|apprentice)\b/i],
  ['exec', /\b(?:director|head of|vp|vice president|chief|cto|ceo|cfo|coo)\b/i],
  ['staff', /\b(?:staff|principal|distinguished|fellow|architect)\b/i],
  ['senior', /\b(?:senior|sr|lead|iii|iv)\b/i],
  ['junior', /\b(?:junior|jr|new grad|graduate|entry[- ]level|early career|associate engineer)\b|\b(?:engineer|developer|scientist|analyst)\s+i\b/i],
];

export function titleLevel(title: string): TitleLevel | null {
  for (const [level, re] of LEVEL_PATTERNS) {
    if (re.test(title)) return level;
  }
  return null;
}

/**
 * Which marked title levels a candidate of each seniority should see. One step
 * either way: a mid-level candidate sees junior and senior roles, not intern
 * or staff. Unmarked titles always fit — most postings carry no level.
 */
const COMPATIBLE: Record<Seniority, ReadonlySet<TitleLevel>> = {
  intern: new Set(['intern', 'junior']),
  junior: new Set(['intern', 'junior']),
  mid: new Set(['junior', 'mid', 'senior']),
  senior: new Set(['mid', 'senior', 'staff']),
  staff: new Set(['senior', 'staff', 'exec']),
};

export function seniorityFit(seniority: Seniority): (job: Job) => boolean {
  const ok = COMPATIBLE[seniority];
  return job => {
    const level = titleLevel(job.title);
    return level === null || ok.has(level);
  };
}
