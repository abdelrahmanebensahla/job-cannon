# Evals

Offline evaluation for the ranking pipeline. A TypeScript runner calls the production functions (`preFilter` and `rankJobs`, no copied prompts) over frozen profiles and a frozen corpus, and writes JSONL. Python scores it.

Status: runner, golden set, rule-based judge, scorer, pre-filter baseline and a free CI gate on the pre-filter. The ranking (top-10) baseline still needs a paid run.

## Baseline

Measured 2026-11-30 on corpus `evals-corpus-2026-11-15` (12,178 jobs), main at `268cdad`, dry run. Full result: [golden/baseline.json](golden/baseline.json).

| stage | metric | mean over 14 profiles |
|---|---|---|
| pool (30 jobs to the ranker) | precision (judged relevant) | **0.02** |
| | title fit | 0.19 |
| | location fit | 0.27 |
| | seniority fit | 0.66 |
| top 10 (emailed) | precision, nDCG@10 | not measured yet (needs a paid run) |

Read it as: of the 30 jobs `preFilter` hands the ranker, on average fewer than one fits the profile's role, location and level together. The ranker can only reorder that pool, so top-10 precision cannot exceed what is in it. Two causes are visible in the per-profile rows. Skills match as substrings ("Go" hits most of the corpus), and location and seniority are not used at all, so 10 of 14 profiles get **zero** relevant jobs in their pool even though the corpus holds between 5 and 534 relevant jobs for each.

A rough location- and word-boundary-aware pre-filter (not committed, scored only to check the metric moves) reached 0.39. That number is inflated because it borrowed the judge's location rule, but title fit (0.19 → 0.46) and seniority fit (0.66 → 0.84) rose without any help from the judge.

## The golden set

[golden/profiles.jsonl](golden/profiles.jsonl) holds 14 synthetic profiles chosen to cover where the pre-filter is weakest: non-US candidates (London onsite, Berlin, Toronto), no-remote profiles, non-engineering roles (designer, PM, account executive), a new grad and a staff engineer, and a Go profile whose skill name substring-matches most of the corpus. Each line is a runner profile plus a `judge` block. The runner ignores `judge`.

## How jobs are judged

[score/judge.py](score/judge.py) calls a job relevant when three checks pass. The title names the profile's role family. The location is one of the profile's cities, or the job is remote in a region the profile can work from. The level the title implies is within one step of the profile's seniority, and it is not a management title.

The judge never looks at skills, because the pre-filter selects on skills and a skill-based judge would grade it against itself. These are silver labels: strict on purpose ("Remote - US" does not fit a London candidate, an unreadable location counts against the job), and they miss fits with unusual titles. Absolute numbers are conservative. Comparisons between runs on the same corpus are what they are for.

`available` in the score table counts the relevant jobs in the whole locked corpus, so a pool can be judged against what it could have found.

## Score it

```bash
npm run eval:run -- --profiles evals/golden/profiles.jsonl --dry-run --out evals/runs/pool.jsonl
npm run eval:score -- evals/runs/pool.jsonl --baseline evals/golden/baseline.json
```

The scorer is stdlib Python 3. It reports pool metrics for any run and adds top-10 precision and nDCG@10 for a paid run. With `--baseline` it exits 1 when a gated mean (`pool_precision`, `top_precision`, `top_ndcg`) falls more than `--max-drop` (default 0.05) below the baseline; metrics the run lacks are skipped. `--write-baseline <file>` saves a new one. Re-baseline in the same PR that intends to move a number, and say why in the PR.

`.github/workflows/evals-prefilter.yml` runs the dry run and the gate on PRs that touch `lib/jobs.ts`, the digest route or `evals/`. It needs no secret and spends nothing. Scorer tests: `python3 -m unittest discover -s evals/score`.

## Run it

```bash
# Build candidate pools only. No API calls, no cost.
npm run eval:run -- --profiles evals/runner/fixtures/smoke-profiles.jsonl --dry-run

# Paid run. The budget is required and is a hard cap.
ANTHROPIC_API_KEY=... npm run eval:run -- \
  --profiles evals/runner/fixtures/smoke-profiles.jsonl --budget-usd 0.50
```

Output goes to `evals/runs/<run_id>.jsonl` plus a `<run_id>.meta.json` with the commit, model, corpus lock and spend. Both are gitignored.

## What a record holds

One line per profile per repeat:

- `candidate_ids`: the 30 jobs the pre-filter handed the ranker
- `ranked`, `top_ids`: what `rankJobs` returned, and the top 10 a subscriber would get
- `attempts`: one entry per API request, with tokens, cost, latency, whether the tool input passed the schema, and any invented or repeated job ids
- `retried`, `dropped_invalid_ids`, `error`
- `input_tokens`, `output_tokens`, `cost_usd`, `latency_ms`

## How it stays honest

- **Same code as production.** The runner wraps the Anthropic client that `lib/ai` already uses, so it sees every request without editing a prompt or a schema. No production file changes for the harness.
- **Same config as the digest.** Pool of 30, top 10. Those numbers live inside the cron route, so they are mirrored in `runner/config.ts` and a test fails if the route changes.
- **Frozen corpus.** `data/jobs.json` changes every night. `golden/corpus.lock.json` pins one commit and its sha256, and the runner refuses to start on a mismatch. To re-lock: `npm run eval:lock -- <commit> <tag>`. Re-locking invalidates existing labels and baselines.
- **Hard budget.** Before each request the runner assumes the worst case (inflated input estimate, full `max_tokens` of output) and stops if that would cross the cap. A stopped run exits with code 3.

## Known limits

- The judge is rule-based. It has not been checked against human labels, so treat a few points of movement as noise until it is.
- Evaluates the first-day digest. The 14-day "already sent" exclusion is not simulated.
- The free preview config (50 candidates, top 20) is not evaluated.
- SDK-level network retries are invisible to the runner. They show up only as latency.
