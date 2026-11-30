# Job Cannon

**Live demo:** [jobcannon.app](https://jobcannon.app/)

Drop a resume PDF and get a ranked list of best-fit startup jobs with reasoning for each match. **Free preview** is public - no account, no email gating. **Paid plan** ($8/mo or $60/yr, 7-day free trial) delivers the top 10 to your inbox every weekday at 8am ET, with a 30-day match history dashboard. **Pro** ($19/mo) adds application kits: AI-drafted answers to each job's real application questions, which you review and submit yourself.

> Recruiters: skip the README - the live demo above takes 30 seconds to try.

_(Screenshot will land here after the first production launch.)_

## How it works

Two layers. The MVP shipped first; the SaaS layer wraps it without changing the free path.

```mermaid
graph LR
  subgraph FREE [Free preview · /]
    A[PDF upload] --> B[Claude: extract profile]
    B --> C[Pre-filter: location/remote, seniority, top 5 skills]
    C --> D[Top 50 most-recent candidates]
    D --> E[Claude: rank top 20 + reasoning]
    E --> F[Results UI]
  end

  subgraph SAAS [Paid tier]
    G[Sign up · Clerk] --> H[Upload resume · /onboarding]
    H --> I[Stripe Checkout · 7-day trial]
    I --> J[Dashboard]
    K[Vercel Cron · 13:00 UTC weekdays] --> L[Daily digest job]
    L --> M[Claude: re-rank top 10 per user]
    M --> N[Insert daily_digests row]
    N --> O[Resend: email top 10]
    J -.reads.-> N
  end

  P[GitHub Actions nightly] --> Q[Scrape Greenhouse + Ashby + Lever + RemoteOK]
  Q --> R[Commit data/jobs.json]
  R --> S[Vercel auto-redeploys]
  D -.same source.-> R
  L -.same source.-> R
```

### Why keyword pre-filter + LLM re-rank, not embeddings

This is the design-choice section to flag for engineering interviewers.

At this scale (~10K jobs across 345 companies) with a structured domain (tech jobs always list skills explicitly), **keyword pre-filtering has better precision than vector embeddings** and requires zero embedding infrastructure. Two Claude calls - one for extraction, one for ranking - cover the entire pipeline. No vector store, no second AI vendor, no embedding-drift gotchas.

The pre-filter runs against the **full** stored description, because skills turn out not to be front-loaded - truncating job text to 2,000 characters costs ~47% of skill matches (measured). The ranking prompt truncates to 1,200 characters instead, since by then the candidates have already matched and Claude only needs enough to judge fit. That split is where most of the per-call cost went.

The full flow inside `POST /api/match`:

1. Parse the multipart PDF (size + magic-byte check).
2. Call Claude with the PDF as a `document` content block, forcing a `submit_profile` tool call. Zod-validate the tool input; retry once with the validation error replayed.
3. Load `data/jobs.json` (lazily cached in-process).
4. Pre-filter (`lib/jobs.ts` + `lib/job-filters.ts`): bucket every job by whether it fits the candidate's location/remote setup and seniority, and whether its `title + description` mentions one of the top-5 skills on a word boundary ("Go" no longer matches "good"). Fill 50 slots tier by tier (fit + skill, fit only, skill only, rest), newest first within each tier. A London onsite profile used to get zero London jobs; now location fit wins over a stack match elsewhere.
5. Send those 50 + the profile back to Claude, forcing a `submit_rankings` tool call. Validate ids belong to the candidate set; retry once on mismatch.
6. Return `{ ok: true, profile, results }`.

### How the daily digest works (paid tier)

`POST/GET /api/cron/daily-digest` (Bearer-auth via `CRON_SECRET`, fired by Vercel Cron at 13:00 UTC Mon–Fri):

1. Join `users + subscriptions(trialing|active) + resumes(isActive=true)` to get eligible subscribers.
2. Load `data/jobs.json` once.
3. For each subscriber, with concurrency 5:
   - Idempotency check on `(userId, digestDate)` - skip if today's row exists.
   - Pre-filter the 30 most-relevant candidates (smaller pool than MVP's 50 - per-user cost matters).
   - Claude ranks the top 10 with reasoning.
   - Insert the `daily_digests` row.
   - Render a React Email template and ship via Resend; on success, stamp `sent_at`.
4. Return `{ processed, sent, errors, skipped, details[] }`.

Idempotency is upsert-based on the unique `(user_id, digest_date)` index, so the cron is safe to retry. Persist-then-send means a failed email leaves the digest visible in the user's dashboard (with `sent_at: null`) instead of dropping the work.

### Application kits (Pro)

Job Cannon **does not submit applications**, and that is deliberate. Greenhouse, Ashby and Lever (96% of the corpus) only accept submissions authenticated with the *employer's* secret API key, and the alternative - a headless browser filling forms under the user's name - means CAPTCHAs, bot blocking, ATS terms-of-service exposure, and users getting flagged by companies they want to work for. Instead:

1. The user fills an **answer bank** once (`/dashboard/applications/answers`): facts (work authorization, sponsorship, salary, start date, links...) and free-text stories.
2. On any matched job, **Prepare application** (`POST /api/applications`) reads the job's real form questions where the ATS allows it publicly (Greenhouse `?questions=true`; others fall back to a generic startup question set), then `draftApplication` drafts answers and a cover letter.
3. `enforceFactRules` (`lib/applications.ts`) overrides the draft: fact questions are copied verbatim from the bank or left blank and flagged; EEOC / demographic / criminal-history questions are always left blank. The model only ever sees open questions.
4. The user reviews and edits every answer at `/dashboard/applications/[id]`, opens the real apply page, pastes, and submits. "I applied" / "Skip" feed back into the digest, which never re-serves a job that has a kit.

One kit per `(user, job)`: reopening returns the stored draft, so a kit is paid for once. Kits are capped at `KIT_DAILY_LIMIT_PER_USER` (default 10) per user per ET day; at ~6K input + ~1.5K output tokens that is roughly $0.03 a kit on Sonnet 5 pricing.

## Pricing

| Plan        | Price | Trial          | What you get                                                  |
| ----------- | ----- | -------------- | ------------------------------------------------------------- |
| **Monthly** | $8/mo | 7-day free     | Daily top-10 email · 30-day history · resume re-upload · cancel anytime |
| **Annual**  | $60/yr | 7-day free     | Same, save $36/yr - four months free                          |
| **Pro**     | $19/mo | 7-day free     | Monthly + application kits (up to 10/day) and an answer bank  |

Basic subscribers upgrade in place from the Pro card on `/pricing` or the upsell on `/dashboard/applications`: `POST /api/upgrade` swaps the price on the existing Stripe subscription (prorated), so there is no second subscription and no Customer Portal configuration needed.

Billing is Stripe-hosted (Checkout + Customer Portal); no card details ever touch our server. Cancellation lives in the Stripe portal, accessible from `/dashboard/billing`.

## Tech stack

| Layer       | Choice                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------- |
| Framework   | Next.js 16 (App Router) + TypeScript strict                                                  |
| UI          | Tailwind v4 + shadcn/ui (base-ui flavor)                                                     |
| Auth        | Clerk (`@clerk/nextjs`)                                                                      |
| Database    | Neon Postgres + Drizzle ORM                                                                  |
| Payments    | Stripe (Checkout + Customer Portal + webhook)                                                |
| Email       | Resend + React Email (server-rendered templates)                                             |
| AI          | Anthropic Claude - `claude-sonnet-5`, native PDF document support, tool use for structured output |
| Validation  | Zod 4 (with `z.toJSONSchema` for tool input schemas)                                         |
| Data store  | `data/jobs.json` committed to the repo, refreshed nightly (plus a small `jobs-meta.json` sidecar) |
| Scraping    | Native `fetch` against public JSON APIs (Greenhouse boards-api, Ashby posting-api, Lever postings, RemoteOK) |
| Hosting     | Vercel (web + cron) + GitHub Actions (nightly scrape commits back to repo)                   |
| Analytics   | Vercel Analytics                                                                             |
| Package mgr | npm (`package-lock.json`)                                                                    |

## Local setup

```bash
npm install
cp .env.local.example .env.local
# fill in env vars per the table below
npm run dev
```

Run the checks (all three are what CI runs):

```bash
npm run lint
npm test
npm run build
```

To refresh the job set locally:

```bash
npm run scrape
```

The scrape exits non-zero if any source drops below its health floor, if the
corpus shrinks by more than half, or if it exceeds the size ceiling - board
slugs die constantly and a silently thinning `jobs.json` used to look like a
successful run.

### Database

During development the schema is applied via Drizzle's `db:push` (no migration files):

```bash
npm run db:push
```

For production, the workflow switches to generated migrations:

```bash
npm run db:generate            # diffs schema → emits SQL in db/migrations/
git commit db/migrations/...   # check the migration into the repo
npm run db:migrate             # apply to the production DB
```

### Stripe webhooks during local development

```bash
stripe login                                                # one-time
stripe listen --forward-to localhost:3000/api/webhooks/stripe
# copy the printed "whsec_..." into STRIPE_WEBHOOK_SECRET in .env.local
npm run dev                                                    # in another terminal
# /pricing → Start free trial → test card 4242 4242 4242 4242 → any future date, any CVC.
```

The production Stripe webhook is a separate endpoint in Stripe's dashboard pointing at `https://<your-domain>/api/webhooks/stripe`, with its own signing secret stored in Vercel.

### Testing the cron locally

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" \
  http://localhost:3000/api/cron/daily-digest
```

Returns a `{ ok, processed, sent, errors, skipped, details[] }` summary including per-user outcomes.

## Environment variables

| Name                                  | Required        | Used in                                | Purpose                                       |
| ------------------------------------- | --------------- | -------------------------------------- | --------------------------------------------- |
| `ANTHROPIC_API_KEY`                   | yes             | `/api/match`, `/api/resume`, cron      | Claude extraction + ranking.                  |
| `DATABASE_URL`                        | SaaS            | Drizzle / Neon HTTP client             | Postgres connection.                          |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`   | SaaS            | client                                 | Clerk frontend.                               |
| `CLERK_SECRET_KEY`                    | SaaS            | server                                 | Clerk backend.                                |
| `CLERK_WEBHOOK_SECRET`                | SaaS            | `/api/webhooks/clerk`                  | Svix signature verification.                  |
| `STRIPE_SECRET_KEY`                   | SaaS            | server                                 | Stripe REST calls.                            |
| `STRIPE_WEBHOOK_SECRET`               | SaaS            | `/api/webhooks/stripe`                 | Stripe webhook signature verification.        |
| `NEXT_PUBLIC_STRIPE_PRICE_MONTHLY`    | SaaS            | `/api/checkout` (resolved server-side) | Stripe Price id for the $8/month plan.        |
| `NEXT_PUBLIC_STRIPE_PRICE_YEARLY`     | SaaS            | `/api/checkout` (resolved server-side) | Stripe Price id for the $60/year plan.        |
| `NEXT_PUBLIC_STRIPE_PRICE_PRO_MONTHLY` | SaaS           | `/api/checkout`, `/api/upgrade`, `lib/plan.ts` | Stripe Price id for the $19/month Pro plan. Unset = Pro switched off (fails closed to Basic). |
| `RESEND_API_KEY`                      | SaaS            | cron handler                           | Daily email digest delivery.                  |
| `DIGEST_FROM_EMAIL` (optional)        | SaaS            | cron handler                           | Override the sender once a Resend domain is verified. Defaults to `Job Cannon <onboarding@resend.dev>`. |
| `CRON_SECRET`                         | SaaS            | `/api/cron/daily-digest`               | Bearer auth for Vercel Cron.                  |
| `NEXT_PUBLIC_APP_URL`                 | SaaS (prod)     | Stripe redirects, email links          | Required in production with a custom domain (Vercel's auto-detect resolves to the `.vercel.app` URL). E.g. `https://jobcannon.app`. |
| `MATCH_DAILY_LIMIT_PER_IP` (optional) | MVP             | `/api/match`                           | Free previews allowed per visitor per day. Default `5`. |
| `MATCH_DAILY_LIMIT_GLOBAL` (optional) | MVP             | `/api/match`                           | Free previews allowed across all visitors per day - a circuit breaker on Claude spend. Default `100`. |
| `KIT_DAILY_LIMIT_PER_USER` (optional) | SaaS            | `/api/applications`                    | Application kits a Pro user may draft per ET day. Default `10`. |
| `UNSUBSCRIBE_SECRET` (optional)       | SaaS            | digest email, `/api/unsubscribe`       | HMAC key for the signed unsubscribe links. Falls back to `CRON_SECRET`; set explicitly before rotating that, or every link already sent stops working. |
| `RATE_LIMIT_SALT` (optional)          | MVP             | `/api/match`                           | Salt for the one-way IP hash the limiter counts against. Falls back to `CRON_SECRET`; set explicitly if you rotate that. |

The nightly GitHub Actions scrape needs **no secrets** - it only hits public JSON endpoints.

### Free-preview spend guard

`/api/match` takes no auth by design, and each call costs two Claude requests.
Two fixed daily windows bound that: one per visitor, one global. Counters live
in a `rate_limits` table keyed by a **salted hash** of the caller's IP - the
address itself is never stored - and the window is encoded in the key, so there
is no reset job to run. Exceeding either returns `429` with a `retry-after`
header. If the counter write fails the request is allowed through: the limiter
is a guard, not the product.

## Project layout

```
app/
  page.tsx                        Landing (hero · MatchClient · how-it-works · pricing teaser)
  api/match/route.ts              MVP free preview: PDF in, ranked matches out
  api/resume/route.ts             Authed resume upload + persist
  api/checkout/route.ts           Stripe Checkout session creator
  api/portal/route.ts             Stripe Customer Portal session creator
  api/cron/daily-digest/route.ts  Bearer-auth cron handler (Vercel Cron)
  api/webhooks/{clerk,stripe}     Signature-verified event handlers
  sign-in/, sign-up/              Clerk catch-all routes
  onboarding/                     Authed first-resume flow
  dashboard/                      layout + today's digest + history + resume + billing
  pricing/, privacy/, terms/      Marketing + legal pages
components/                       UI islands (MatchClient, JobCard, ProfileSummary,
                                  DashboardNav, NextDigestCountdown, PdfDropzone, etc.)
db/                               Drizzle schema + client (db/migrations/ post-Phase 6)
emails/daily-digest.tsx           React Email template for the daily digest
lib/ai/                           Anthropic client + extract.ts + rank.ts
lib/auth/ensure-user.ts           First-write Clerk-to-Neon mirror helper
lib/email/                        Resend client + greeting + send wrapper
lib/jobs.ts                       Lazy-cached jobs + preFilter
lib/scrapers/                     One file per source + html stripper
lib/stripe/                       Stripe client + sub helpers
lib/types.ts                      Shared Zod schemas + types
proxy.ts                          Clerk middleware (Next 16 file convention)
scripts/scrape.ts                 Orchestrator for `npm run scrape`
data/jobs.json                    Committed job index, refreshed nightly
data/jobs-meta.json               Corpus stats sidecar, so pages needing only the count skip the 44 MB read
tests/                            node:test suites over the pure logic (npm test)
vercel.json                       Vercel Cron config (13:00 UTC Mon-Fri)
.github/workflows/scrape.yml      Nightly job-source scrape + commit
```

## License

MIT - see [LICENSE](./LICENSE).
