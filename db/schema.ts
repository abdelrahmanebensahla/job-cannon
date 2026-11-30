import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import type {
  AnswerFacts,
  AnswerStory,
  ApplicationQuestion,
  JobAction,
  KitAnswer,
  KitJob,
  MatchedJob,
  Profile,
  ResumeReview,
} from '@/lib/types';

export const users = pgTable('users', {
  id: text('id').primaryKey(), // Clerk user id
  email: text('email').notNull().unique(),
  // Set when the user pauses digest emails (one-click unsubscribe or the
  // billing page). Pausing is not cancelling: the subscription, the daily
  // ranking and the dashboard all keep running; only the send is skipped.
  digestEmailsPausedAt: timestamp('digest_emails_paused_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const subscriptions = pgTable('subscriptions', {
  id: text('id').primaryKey(), // Stripe subscription id
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  stripeCustomerId: text('stripe_customer_id').notNull(),
  status: text('status').notNull(), // 'trialing' | 'active' | 'past_due' | 'canceled' | 'incomplete'
  priceId: text('price_id').notNull(),
  currentPeriodEnd: timestamp('current_period_end').notNull(),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const resumes = pgTable('resumes', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  filename: text('filename').notNull(),
  profile: jsonb('profile').$type<Profile>().notNull(),
  // base64 of the uploaded PDF, kept so resume review can read the full
  // document. Null for rows created before this column existed — those resumes
  // must be re-uploaded to enable review (we never backfill).
  fileData: text('file_data'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const dailyDigests = pgTable(
  'daily_digests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    digestDate: date('digest_date').notNull(), // the day this digest is FOR
    jobs: jsonb('jobs').$type<MatchedJob[]>().notNull(),
    sentAt: timestamp('sent_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  table => [uniqueIndex('daily_digest_user_date').on(table.userId, table.digestDate)],
);

export const resumeReviews = pgTable(
  'resume_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(), // source PDF name, for display only (PDF not stored)
    review: jsonb('review').$type<ResumeReview>().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  table => [index('resume_reviews_user').on(table.userId, table.createdAt)],
);

/**
 * User-editable overrides for matching (see lib/preferences.ts). One row per
 * user; a missing row, a null column, or an empty excluded_terms array all
 * mean "use what the resume says". Kept separate from `resumes` so replacing a
 * resume doesn't wipe preferences the user set by hand.
 */
export const matchPreferences = pgTable('match_preferences', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  locations: text('locations').array(), // null = use resume
  remote: text('remote'), // 'only' | 'yes' | 'no' | null
  seniority: text('seniority'), // Profile['seniority'] | null
  excludedTerms: text('excluded_terms').array().notNull().default(sql`'{}'::text[]`),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * Per-user feedback on a job they were sent: saved or dismissed. One row per
 * (user, job) — the two states are mutually exclusive, so toggling is an
 * upsert on that pair and clearing is a delete.
 *
 * `job` is a snapshot of the MatchedJob as it appeared in the digest. Saved
 * jobs must outlive both the 30-day digest prune and the scrape's 14-day
 * drop, so the row can't just point at either. Dismissed rows keep the
 * snapshot too (it's what makes "undo" render), but the cron reads only
 * `job_id` from them.
 *
 * The daily-digest cron excludes every job in this table for the user, with
 * no time window: dismissed means "never again", and a saved job is already
 * on the user's list.
 */
export const jobActions = pgTable(
  'job_actions',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    jobId: text('job_id').notNull(),
    action: text('action').$type<JobAction>().notNull(), // 'saved' | 'dismissed'
    job: jsonb('job').$type<MatchedJob>().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  table => [
    primaryKey({ columns: [table.userId, table.jobId] }),
    index('job_actions_user_action').on(table.userId, table.action, table.createdAt),
  ],
);

/**
 * Fixed-window counters for the unauthenticated /api/match endpoint.
 *
 * Not user data: the key is `match:ip:<salted sha256>:<ET date>` or
 * `match:global:<ET date>`, so no IP address is ever written to the database.
 * The window is baked into the key, which is why there's no reset logic —
 * a new day is simply a new row. `expiresAt` exists only so the daily cron
 * can sweep old rows.
 *
 * Deliberately its own tiny table with a text primary key: one upsert
 * statement can increment both the per-IP and the global counter and return
 * both values, which is the only way to do this atomically over Neon's HTTP
 * driver (no multi-statement transactions).
 */
export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull().default(0),
  expiresAt: timestamp('expires_at').notNull(),
});

/**
 * Pro: the user's reusable application answers. One row per user. Holds
 * sensitive data (work authorization, salary) — it is only ever read by its
 * owner's own requests and cascades away with the account.
 */
export const answerBanks = pgTable('answer_banks', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  facts: jsonb('facts').$type<AnswerFacts>().notNull(),
  stories: jsonb('stories').$type<AnswerStory[]>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * Pro: one application kit per (user, job). The unique index is the cost
 * guard — reopening a kit returns the stored draft instead of paying Claude
 * again. `job` is a snapshot because the job itself leaves `jobs.json` after
 * 14 days unseen and its digest row is pruned after 30.
 */
export const applications = pgTable(
  'applications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    jobId: text('job_id').notNull(),
    job: jsonb('job').$type<KitJob>().notNull(),
    questions: jsonb('questions').$type<ApplicationQuestion[]>().notNull(),
    answers: jsonb('answers').$type<KitAnswer[]>().notNull(),
    coverLetter: text('cover_letter').notNull().default(''),
    // 'greenhouse' = the job's real form questions; 'generic' = our fallback set.
    questionSource: text('question_source').notNull(),
    status: text('status').notNull().default('draft'), // 'draft' | 'applied' | 'skipped'
    appliedAt: timestamp('applied_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  table => [
    uniqueIndex('applications_user_job').on(table.userId, table.jobId),
    index('applications_user_created').on(table.userId, table.createdAt),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
export type Resume = typeof resumes.$inferSelect;
export type NewResume = typeof resumes.$inferInsert;
export type DailyDigest = typeof dailyDigests.$inferSelect;
export type NewDailyDigest = typeof dailyDigests.$inferInsert;
export type ResumeReviewRow = typeof resumeReviews.$inferSelect;
export type NewResumeReviewRow = typeof resumeReviews.$inferInsert;
export type MatchPreferencesRow = typeof matchPreferences.$inferSelect;
export type RateLimitRow = typeof rateLimits.$inferSelect;
export type AnswerBankRow = typeof answerBanks.$inferSelect;
export type ApplicationRow = typeof applications.$inferSelect;
export type JobActionRow = typeof jobActions.$inferSelect;

export const ACTIVE_SUB_STATUSES = ['trialing', 'active'] as const;

/**
 * Has the user paid for a period that is still ongoing?
 *
 * Trialing + active obviously qualify. A canceled subscription whose
 * current_period_end is in the future also qualifies — the user paid for
 * (or is trialing) a window that hasn't elapsed yet, and standard billing
 * convention is to honor that window. Stripe's `subscriptions.cancel(id)`
 * marks status='canceled' immediately but leaves current_period_end at its
 * original value, so we use the date comparison as the source of truth.
 *
 * Once current_period_end is in the past, a canceled sub stops granting
 * access. past_due / incomplete fall through to false; we don't grant a
 * dunning grace period in v1.
 */
export function hasActiveSubscription(sub: Subscription | null | undefined): boolean {
  if (!sub) return false;
  if ((ACTIVE_SUB_STATUSES as readonly string[]).includes(sub.status)) return true;
  if (sub.status === 'canceled' && sub.currentPeriodEnd > new Date()) return true;
  return false;
}
