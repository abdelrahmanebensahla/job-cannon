import Link from 'next/link';

import { DIGEST_RETENTION_DAYS } from '@/lib/date';

export const metadata = {
  title: 'Privacy — Job Cannon',
};

function H2({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="font-display text-2xl tracking-tight mt-12 mb-4">{children}</h2>
  );
}

function P({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[0.9375rem] leading-relaxed text-foreground/85 mt-4">{children}</p>
  );
}

function Bullet({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <li className="mt-4 grid gap-1 sm:grid-cols-[10rem_1fr]">
      <span className="text-[0.6875rem] uppercase tracking-wider text-muted-foreground">
        {label}
      </span>
      <span className="text-[0.9375rem] leading-relaxed text-foreground/85">{children}</span>
    </li>
  );
}

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6 sm:py-24">
      <p className="text-[0.6875rem] uppercase tracking-wider text-muted-foreground">
        Last updated · 2026-11-30
      </p>
      <h1 className="mt-3 font-display text-5xl tracking-tight">Privacy.</h1>
      <P>
        Job Cannon (&quot;we&quot;) helps you match your resume against startup job postings. This
        page describes what we collect, what we do with it, and what we don&apos;t.
      </P>

      <H2>What we collect</H2>
      <ul className="border-b border-border">
        <Bullet label="Resume file">
          When you upload a resume, we send the PDF to Anthropic&apos;s Claude API to extract a
          structured profile. If you have an account, we also store that PDF so the resume-review
          feature can read the full document later. We keep the file for your{' '}
          <strong className="font-medium text-foreground">current</strong> resume only — upload a
          new one and the previous file is erased immediately.
        </Bullet>
        <Bullet label="Resume profile">
          The structured profile Claude extracts (name, skills, target roles, seniority, locations,
          summary), stored so we can run daily matches against it.
        </Bullet>
        <Bullet label="Free preview">
          The preview on the home page requires no account. Nothing from it is stored — the PDF is
          held in memory for the length of the request and discarded. We keep a per-visitor count of
          previews run, derived from a one-way hash of your IP address, purely to stop automated
          abuse; the address itself is never written down.
        </Bullet>
        <Bullet label="Match preferences">
          Any locations, remote setting, seniority or excluded terms you set on the Preferences
          page. Kept until you change them or delete your account; replacing your resume
          doesn&apos;t clear them.
        </Bullet>
        <Bullet label="Account info">Email address and a Clerk-issued user id.</Bullet>
        <Bullet label="Billing info">
          Handled entirely by Stripe — we never see your card details. We store your Stripe
          customer id and subscription status.
        </Bullet>
        <Bullet label="Match history">
          The ranked job lists we generate for you, automatically deleted after {DIGEST_RETENTION_DAYS}{' '}
          days.
        </Bullet>
        <Bullet label="Saved and dismissed jobs">
          When you save or dismiss a job, we store that choice with a copy of the job listing, so
          saved jobs stay available after your match history expires and dismissed jobs stay out
          of future digests. Un-saving or undoing a dismissal deletes the record.
        </Bullet>
        <Bullet label="Resume reviews">
          If you run a resume review, the written critique is stored so it&apos;s still there when
          you come back. It stays until you delete your account.
        </Bullet>
        <Bullet label="Answer bank (Pro)">
          If you&apos;re on Pro and fill in your answer bank, we store what you enter: work
          authorization, sponsorship, salary expectation, start date, location, phone, profile
          links, and the stories you write. It is sent to Claude only to draft your own application
          kits and is never shared with employers by us. Edit or clear it any time.
        </Bullet>
        <Bullet label="Application kits (Pro)">
          The drafted answers and cover letter for each job you choose, plus a copy of the job&apos;s
          title, company and link, and whether you marked it applied. Kept until you delete the kit
          or your account. To read a job&apos;s questions we make an anonymous request to the
          company&apos;s public Greenhouse job board; it carries none of your data.
        </Bullet>
      </ul>

      <H2>What we don&apos;t do</H2>
      <ul className="border-b border-border">
        <Bullet label="Resume">
          We don&apos;t sell or share your resume with employers, recruiters, or anyone else.
        </Bullet>
        <Bullet label="Training">We don&apos;t use your resume to train models.</Bullet>
        <Bullet label="Applications">
          We never submit a job application on your behalf. Kits are drafts you review and paste
          into the employer&apos;s own form yourself.
        </Bullet>
        <Bullet label="Ads">We don&apos;t run ads.</Bullet>
        <Bullet label="Tracking">
          No advertising or cross-site tracking cookies. We use Vercel Analytics, which is
          cookie-less and doesn&apos;t build a profile of you.
        </Bullet>
      </ul>

      <H2>Retention</H2>
      <P>
        Match history is deleted automatically {DIGEST_RETENTION_DAYS} days after it&apos;s
        generated. The stored PDF of a resume is erased as soon as you replace it. Everything else —
        your account row, your current resume and its profile, your subscription record, your
        saved and dismissed jobs, any resume reviews, your answer bank and your application kits — is
        kept for as long as your account exists.
      </P>

      <H2>Deletion</H2>
      <P>
        Cancel your subscription via the billing portal and you can request full account deletion
        (resume + match history + saved jobs + reviews + answer bank + application kits + account row) by opening an issue on the GitHub repo
        below. Deleting your account through Clerk removes all of it too: every table that
        references your user id cascades on delete. Account deletion is permanent and irreversible.
      </P>

      <H2>Contact</H2>
      <P>
        Questions? Open an issue at{' '}
        <Link
          href="https://github.com/abdelrahmanebensahla/job-cannon"
          className="text-foreground underline underline-offset-2"
        >
          github.com/abdelrahmanebensahla/job-cannon ↗
        </Link>
        .
      </P>
    </main>
  );
}
