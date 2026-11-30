"""Rule-based relevance judge for the golden profiles.

A job is relevant to a golden profile when three independent checks pass:

  title      the title names the profile's role family (`judge.title_any`)
             and none of its exclusions (`judge.title_none`)
  location   the job is in one of the profile's cities, or it is remote, the
             profile accepts remote, and the job's region is one the profile
             can work from (`judge.remote_regions`)
  seniority  the level the title implies is within one step of the
             profile's seniority, and the title is not a management role

None of these look at skills. That is deliberate: preFilter selects on skill
keywords, so a judge built on skills would grade the pre-filter against
itself. The judge only knows what a recruiter would check first.

These are silver labels, not human ones. They are strict on purpose (a
"Remote - US" role is not a fit for a London candidate, a "Staff" role is not
a fit for a new grad) and they will miss some fits whose title is unusual.
That makes absolute numbers conservative; comparisons between two runs on the
same corpus are what the judge is for.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

# --- seniority -------------------------------------------------------------

# Levels a title can imply. An unlabeled title ("Software Engineer") is MID.
INTERN, JUNIOR, MID, SENIOR, STAFF, MANAGEMENT = range(6)

PROFILE_LEVEL = {"intern": INTERN, "junior": JUNIOR, "mid": MID, "senior": SENIOR, "staff": STAFF}

# Checked in order; the first match wins.
_LEVEL_PATTERNS: list[tuple[int, re.Pattern[str]]] = [
    (MANAGEMENT, re.compile(
        r"\b(director|head of|vp|vice president|chief|cto|ceo|"
        r"engineering manager|manager,? (software )?engineering|manager of)\b")),
    (INTERN, re.compile(r"\b(intern|internship|co-?op|apprentice)\b")),
    (STAFF, re.compile(r"\b(staff|principal|distinguished|fellow|architect)\b")),
    (SENIOR, re.compile(r"\b(senior|sr\.?|lead|iii|iv)\b")),
    (JUNIOR, re.compile(r"\b(junior|jr\.?|associate|entry[- ]level|new grad(uate)?|early career|i)\b")),
]


def title_level(title: str) -> int:
    # "Member of Technical Staff" is a flat title (OpenAI, Anthropic, xAI and
    # others use it at every level), not a staff-level signal.
    t = re.sub(r"\bmember of (the )?technical staff\b", " ", title.lower())
    for level, pattern in _LEVEL_PATTERNS:
        if pattern.search(t):
            return level
    return MID


def seniority_fit(title: str, seniority: str) -> bool:
    level = title_level(title)
    if level == MANAGEMENT:
        return False
    want = PROFILE_LEVEL[seniority]
    return abs(level - want) <= 1


# --- location --------------------------------------------------------------

# Region aliases for reading free-text job locations. Matched as whole words
# against the lowercased location. "GLOBAL" means the posting names no
# country restriction at all.
REGION_ALIASES: dict[str, list[str]] = {
    "US": [
        "united states", "usa", "u.s.", "us", "u.s.a.", "america", "americas", "north america",
        "san francisco", "sf", "bay area", "new york", "nyc", "brooklyn", "seattle", "bellevue",
        "redmond", "boston", "cambridge, ma", "chicago", "austin", "los angeles", "denver",
        "washington", "dc", "menlo park", "palo alto", "mountain view", "san mateo", "foster city",
        "sunnyvale", "san jose", "oakland", "portland", "atlanta", "miami", "pittsburgh",
        "philadelphia", "salt lake city", "dallas", "houston", "san diego", "raleigh",
        "ca", "ny", "wa", "tx", "ma", "co", "il",
    ],
    "CA": ["canada", "toronto", "vancouver", "montreal", "ottawa", "waterloo", "calgary", "on", "bc", "north america"],
    "UK": ["united kingdom", "uk", "england", "london", "manchester", "edinburgh", "scotland", "emea", "europe"],
    "EU": [
        "europe", "eu", "emea", "germany", "berlin", "munich", "hamburg", "france", "paris",
        "spain", "madrid", "barcelona", "ireland", "dublin", "netherlands", "amsterdam",
        "poland", "warsaw", "portugal", "lisbon", "sweden", "stockholm", "switzerland",
        "zurich", "italy", "milan", "denmark", "copenhagen", "belgium", "austria", "vienna",
        "czech", "prague", "finland", "norway",
    ],
    "EMEA": ["emea"],
    "APAC": [
        "apac", "asia", "singapore", "tokyo", "japan", "india", "bengaluru", "bangalore",
        "australia", "sydney", "melbourne", "seoul", "korea", "hong kong", "taiwan",
    ],
}

_GLOBAL = re.compile(r"\b(global|worldwide|anywhere|distributed)\b")
_REMOTE_WORDS = re.compile(r"\b(remote|fully remote|remote[- ]first|hybrid|flexible|none|n/a)\b")


def _has_word(text: str, word: str) -> bool:
    return re.search(r"(?<![a-z0-9])" + re.escape(word) + r"(?![a-z0-9])", text) is not None


def regions_named(location: str | None) -> set[str]:
    """Every region a free-text location mentions. Empty means none could be read."""
    if not location:
        return set()
    loc = location.lower()
    found = {region for region, aliases in REGION_ALIASES.items() if any(_has_word(loc, a) for a in aliases)}
    # "US-CA-Menlo Park" style codes.
    if re.search(r"(?<![a-z])us-", loc):
        found.add("US")
    return found


def location_fit(job: dict, cities: list[str], remote_regions: list[str]) -> bool:
    loc = (job.get("location") or "").lower()
    if any(_has_word(loc, c) for c in cities):
        return True
    if not job.get("remote") or not remote_regions:
        return False
    if _GLOBAL.search(loc):
        return True
    named = regions_named(loc)
    if not named:
        # "Remote" with no region is open to anyone who accepts remote. A
        # place the alias table doesn't know ("Remote, Israel") is not: an
        # unreadable location counts against the job, never for it.
        leftover = _REMOTE_WORDS.sub(" ", loc)
        return not re.search(r"[a-z]", leftover)
    return bool(named & set(remote_regions))


# --- title -----------------------------------------------------------------


def title_fit(title: str, title_any: list[str], title_none: list[str]) -> bool:
    t = title.lower()
    if any(re.search(p, t) for p in title_none):
        return False
    return any(re.search(p, t) for p in title_any)


# --- verdict ---------------------------------------------------------------


@dataclass(frozen=True)
class Verdict:
    title: bool
    location: bool
    seniority: bool

    @property
    def relevant(self) -> bool:
        return self.title and self.location and self.seniority


def judge(job: dict, golden: dict) -> Verdict:
    rules = golden["judge"]
    profile = golden["profile"]
    return Verdict(
        title=title_fit(job["title"], rules["title_any"], rules.get("title_none", [])),
        location=location_fit(job, rules.get("cities", []), rules.get("remote_regions", [])),
        seniority=seniority_fit(job["title"], profile["seniority"]),
    )
