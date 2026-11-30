"""Score an eval run against the golden profiles.

    python3 evals/score/score.py <run.jsonl>
    python3 evals/score/score.py <run.jsonl> --write-baseline evals/golden/baseline.json
    python3 evals/score/score.py <run.jsonl> --baseline evals/golden/baseline.json

Reads the runner's JSONL (dry-run or paid), the golden profiles and the locked
corpus, judges every job the pipeline surfaced, and prints a per-profile table
plus the means. Stdlib only.

Two stages are scored, because they fail differently:

  pool     the jobs preFilter hands the ranker (`candidate_ids`, 30). The
           ranker cannot surface a fit that is not in here, so pool precision
           is the ceiling on everything after it. Free: a dry run has it.
  top      the 10 a subscriber is emailed (`top_ids`). Paid runs only.

With --baseline, exits 1 if any gated metric's mean falls more than
--max-drop below the baseline. Metrics the run does not have (top-10 on a dry
run) are skipped, not failed.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from judge import judge  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
LOCK = ROOT / "evals" / "golden" / "corpus.lock.json"
GOLDEN = ROOT / "evals" / "golden" / "profiles.jsonl"
CACHE = ROOT / "evals" / ".cache"

# The means a regression check looks at. Fit rates are reported but not gated:
# they explain a precision move, they are not a target of their own.
GATED = ["pool_precision", "top_precision", "top_ndcg"]


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def load_corpus() -> dict[str, dict]:
    """The locked corpus, verified by hash. Same contract as evals/runner/snapshot.ts."""
    lock = json.loads(LOCK.read_text())
    cached = CACHE / f"jobs-{lock['sha256'][:16]}.json"
    if cached.exists():
        raw = cached.read_bytes()
    else:
        spec = f"{lock['commit']}:{lock['path']}"
        if subprocess.run(["git", "cat-file", "-e", spec], cwd=ROOT, capture_output=True).returncode:
            subprocess.run(["git", "fetch", "--depth=1", "origin", lock["commit"]], cwd=ROOT, check=True)
        raw = subprocess.run(["git", "show", spec], cwd=ROOT, check=True, capture_output=True).stdout
        CACHE.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(raw)
    actual = hashlib.sha256(raw).hexdigest()
    if actual != lock["sha256"]:
        sys.exit(f"corpus hash mismatch: lock says {lock['sha256']}, got {actual}")
    return {j["id"]: j for j in json.loads(raw)}


def ndcg(rels: list[bool], k: int) -> float | None:
    """Binary-relevance nDCG@k against the ideal ordering of the same list."""
    rels = rels[:k]
    if not rels:
        return None
    dcg = sum(1 / math.log2(i + 2) for i, r in enumerate(rels) if r)
    ideal = sum(1 / math.log2(i + 2) for i in range(sum(rels)))
    return dcg / ideal if ideal else 0.0


def stage(ids: list[str], corpus: dict[str, dict], golden: dict) -> dict:
    verdicts = [judge(corpus[i], golden) for i in ids if i in corpus]
    n = len(verdicts)
    if n == 0:
        return {}
    return {
        "n": n,
        "precision": sum(v.relevant for v in verdicts) / n,
        "title_fit": sum(v.title for v in verdicts) / n,
        "location_fit": sum(v.location for v in verdicts) / n,
        "seniority_fit": sum(v.seniority for v in verdicts) / n,
        "_rels": [v.relevant for v in verdicts],
    }


def score(records: list[dict], goldens: dict[str, dict], corpus: dict[str, dict]) -> dict:
    per_profile: dict[str, dict] = {}
    for rec in records:
        pid = rec["profile_id"]
        golden = goldens.get(pid)
        if golden is None:
            sys.exit(f"run has profile {pid!r}, which is not in the golden set")
        row: dict = {}
        pool = stage(rec.get("candidate_ids", []), corpus, golden)
        if pool:
            row.update({f"pool_{k}": v for k, v in pool.items() if not k.startswith("_")})
        if rec.get("top_ids"):
            top = stage(rec["top_ids"], corpus, golden)
            row.update({f"top_{k}": v for k, v in top.items() if not k.startswith("_")})
            row["top_ndcg"] = ndcg(top["_rels"], 10)
        if rec.get("error"):
            row["error"] = rec["error"]
        # Repeats of one profile are averaged into a single row.
        per_profile.setdefault(pid, []).append(row)

    rows: dict[str, dict] = {}
    for pid, reps in per_profile.items():
        keys = {k for r in reps for k in r if k != "error"}
        rows[pid] = {k: _mean([r.get(k) for r in reps]) for k in sorted(keys)}
        rows[pid]["available"] = sum(judge(j, goldens[pid]).relevant for j in corpus.values())
        errors = [r["error"] for r in reps if "error" in r]
        if errors:
            rows[pid]["errors"] = len(errors)

    metric_keys = sorted({k for r in rows.values() for k in r if k not in ("available", "errors")})
    means = {k: _mean([r.get(k) for r in rows.values()]) for k in metric_keys}
    return {"profiles": rows, "means": means}


def _mean(values: list) -> float | None:
    vals = [v for v in values if isinstance(v, (int, float))]
    return sum(vals) / len(vals) if vals else None


def fmt(v) -> str:
    if v is None:
        return "-"
    if isinstance(v, float):
        return f"{v:.2f}"
    return str(v)


def print_table(result: dict) -> None:
    cols = ["available", "pool_precision", "pool_title_fit", "pool_location_fit", "pool_seniority_fit",
            "top_precision", "top_ndcg"]
    cols = [c for c in cols if any(c in r for r in result["profiles"].values())]
    print("| profile | " + " | ".join(cols) + " |")
    print("|---|" + "---|" * len(cols))
    for pid, r in sorted(result["profiles"].items()):
        print(f"| {pid} | " + " | ".join(fmt(r.get(c)) for c in cols) + " |")
    print("| **mean** | " + " | ".join(fmt(result["means"].get(c)) if c != "available" else "" for c in cols) + " |")


def compare(result: dict, baseline: dict, max_drop: float) -> list[str]:
    failures = []
    for key in GATED:
        now, then = result["means"].get(key), baseline["means"].get(key)
        if now is None or then is None:
            continue
        delta = now - then
        print(f"{key}: {then:.3f} -> {now:.3f} ({delta:+.3f})")
        if delta < -max_drop:
            failures.append(f"{key} fell {-delta:.3f}, more than the allowed {max_drop:.3f}")
    return failures


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("run", type=Path, help="runner output, evals/runs/<run_id>.jsonl")
    ap.add_argument("--golden", type=Path, default=GOLDEN)
    ap.add_argument("--json", type=Path, help="also write the full result here")
    ap.add_argument("--write-baseline", type=Path, help="save this result as the baseline")
    ap.add_argument("--baseline", type=Path, help="compare against this baseline and gate on it")
    ap.add_argument("--max-drop", type=float, default=0.05, help="allowed absolute drop in a gated mean")
    args = ap.parse_args()

    goldens = {g["profile_id"]: g for g in read_jsonl(args.golden)}
    records = read_jsonl(args.run)
    result = score(records, goldens, load_corpus())

    meta_path = args.run.with_suffix(".meta.json")
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    result["run"] = {k: meta.get(k) for k in ("run_id", "commit", "dirty", "model", "dry_run", "config")}
    result["run"]["corpus"] = json.loads(LOCK.read_text())["tag"]

    print_table(result)

    if args.json:
        args.json.write_text(json.dumps(result, indent=2) + "\n")
    if args.write_baseline:
        args.write_baseline.write_text(json.dumps(result, indent=2) + "\n")
        print(f"\nbaseline written to {args.write_baseline}")
    if args.baseline:
        print()
        failures = compare(result, json.loads(args.baseline.read_text()), args.max_drop)
        if failures:
            print("\nREGRESSION:\n  " + "\n  ".join(failures))
            sys.exit(1)
        print("no regression")


if __name__ == "__main__":
    main()
