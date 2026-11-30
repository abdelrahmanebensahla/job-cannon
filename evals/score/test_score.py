"""Tests for the golden-set judge and scorer.  python3 -m unittest discover evals/score"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from judge import (  # noqa: E402
    MANAGEMENT, MID, SENIOR, STAFF, INTERN, JUNIOR,
    judge, location_fit, regions_named, seniority_fit, title_level,
)
from score import GOLDEN, ndcg, score  # noqa: E402


def job(**kw) -> dict:
    base = {"id": "j", "title": "Software Engineer", "location": "Remote", "remote": True}
    return {**base, **kw}


class TitleLevel(unittest.TestCase):
    def test_levels(self):
        cases = {
            "Software Engineer": MID,
            "Senior Software Engineer": SENIOR,
            "Sr. Backend Engineer": SENIOR,
            "Staff Engineer, Storage": STAFF,
            "Principal ML Scientist": STAFF,
            "Software Engineering Intern": INTERN,
            "Associate Product Manager": JUNIOR,
            "Software Engineer I": JUNIOR,
            "Director of Engineering": MANAGEMENT,
            "Engineering Manager, Payments": MANAGEMENT,
            "Regional Vice President, Sales DACH": MANAGEMENT,
        }
        for title, level in cases.items():
            with self.subTest(title=title):
                self.assertEqual(title_level(title), level)

    def test_member_of_technical_staff_is_not_staff_level(self):
        self.assertEqual(title_level("Member of Technical Staff (Applied AI Engineer)"), MID)

    def test_one_step_tolerance(self):
        self.assertTrue(seniority_fit("Senior Software Engineer", "mid"))
        self.assertFalse(seniority_fit("Staff Software Engineer", "junior"))
        self.assertFalse(seniority_fit("Director of Product", "staff"))


class Location(unittest.TestCase):
    US = ["US", "GLOBAL"]

    def test_city_match_wins_even_when_onsite(self):
        self.assertTrue(location_fit(job(location="London, UK", remote=False), ["london"], []))

    def test_onsite_elsewhere_is_not_a_fit(self):
        self.assertFalse(location_fit(job(location="Bengaluru, India", remote=False), ["new york"], self.US))

    def test_remote_needs_a_matching_region(self):
        self.assertTrue(location_fit(job(location="Remote - US"), [], self.US))
        self.assertFalse(location_fit(job(location="Remote - US"), ["london"], ["UK", "EU"]))

    def test_remote_pinned_to_a_us_city_is_us(self):
        self.assertEqual(regions_named("San Francisco, CA"), {"US"})
        self.assertFalse(location_fit(job(location="San Francisco"), ["berlin"], ["EU", "GLOBAL"]))

    def test_bare_remote_and_global_are_open(self):
        self.assertTrue(location_fit(job(location="Remote"), [], ["CA"]))
        self.assertTrue(location_fit(job(location="Remote, Global"), [], ["CA"]))

    def test_unknown_country_counts_against(self):
        self.assertFalse(location_fit(job(location="Remote, Israel"), [], self.US))

    def test_no_remote_when_profile_refuses_it(self):
        self.assertFalse(location_fit(job(location="Remote"), ["london"], []))

    def test_city_needs_a_whole_word(self):
        # "sf" must not match inside another word.
        self.assertFalse(location_fit(job(location="Sfax, Tunisia", remote=False), ["sf"], []))


class Judge(unittest.TestCase):
    def test_relevant_needs_all_three(self):
        golden = {
            "profile": {"seniority": "mid"},
            "judge": {"title_any": [r"\bsoftware engineer\b"], "cities": ["new york"], "remote_regions": ["US"]},
        }
        self.assertTrue(judge(job(location="New York, NY", remote=False), golden).relevant)
        self.assertFalse(judge(job(title="Staff Software Engineer", location="New York, NY"), golden).relevant)
        self.assertFalse(judge(job(title="Account Executive", location="New York, NY"), golden).relevant)
        self.assertFalse(judge(job(location="Paris, France", remote=False), golden).relevant)

    def test_title_none_vetoes(self):
        golden = {
            "profile": {"seniority": "mid"},
            "judge": {"title_any": [r"\bdesigner\b"], "title_none": [r"\bengineer\b"], "cities": [], "remote_regions": ["US"]},
        }
        self.assertFalse(judge(job(title="Design Engineer, Designer Tools"), golden).title)


class GoldenFile(unittest.TestCase):
    def test_every_line_is_complete(self):
        lines = [json.loads(l) for l in GOLDEN.read_text().splitlines() if l.strip()]
        self.assertGreaterEqual(len(lines), 10)
        self.assertEqual(len({g["profile_id"] for g in lines}), len(lines), "duplicate profile_id")
        for g in lines:
            with self.subTest(profile=g["profile_id"]):
                self.assertTrue(g["judge"]["title_any"])
                self.assertIn(g["profile"]["seniority"], {"intern", "junior", "mid", "senior", "staff"})
                if not g["profile"]["remote_ok"]:
                    self.assertEqual(g["judge"]["remote_regions"], [], "remote regions on a no-remote profile")
                if g["profile"]["remote_ok"]:
                    self.assertTrue(g["judge"]["remote_regions"], "remote_ok profile needs remote_regions")


class Scoring(unittest.TestCase):
    def test_ndcg(self):
        self.assertEqual(ndcg([True, True, False], 10), 1.0)
        self.assertEqual(ndcg([False, False], 10), 0.0)
        self.assertLess(ndcg([False, True], 10), 1.0)
        self.assertIsNone(ndcg([], 10))

    def test_pool_and_top_are_scored_separately(self):
        golden = {
            "p": {
                "profile_id": "p",
                "profile": {"seniority": "mid"},
                "judge": {"title_any": [r"\bsoftware engineer\b"], "cities": [], "remote_regions": ["US"]},
            }
        }
        corpus = {
            "good": job(id="good"),
            "bad": job(id="bad", title="Account Executive"),
        }
        dry = score([{"profile_id": "p", "candidate_ids": ["good", "bad"]}], golden, corpus)
        self.assertEqual(dry["means"]["pool_precision"], 0.5)
        self.assertNotIn("top_precision", dry["means"], "a dry run has no top-10")

        paid = score([{"profile_id": "p", "candidate_ids": ["good", "bad"], "top_ids": ["bad", "good"]}], golden, corpus)
        self.assertEqual(paid["means"]["top_precision"], 0.5)
        self.assertLess(paid["means"]["top_ndcg"], 1.0, "the fit ranked second, not first")
        self.assertEqual(paid["profiles"]["p"]["available"], 1)

    def test_repeats_are_averaged(self):
        golden = {"p": {"profile_id": "p", "profile": {"seniority": "mid"},
                        "judge": {"title_any": [r"\bsoftware engineer\b"], "cities": [], "remote_regions": ["US"]}}}
        corpus = {"good": job(id="good"), "bad": job(id="bad", title="Account Executive")}
        recs = [
            {"profile_id": "p", "candidate_ids": ["good"], "top_ids": ["good"]},
            {"profile_id": "p", "candidate_ids": ["good"], "top_ids": ["bad"]},
        ]
        self.assertEqual(score(recs, golden, corpus)["means"]["top_precision"], 0.5)


if __name__ == "__main__":
    unittest.main()
