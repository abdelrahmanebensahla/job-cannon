import DailyDigestEmail from '@/emails/daily-digest';
import { appUrl } from '@/lib/app-url';
import { firstNameFromEmail } from './greeting';
import { getFromAddress, getResend } from './client';
import { unsubscribeLinks } from './unsubscribe';
import { formatLongDate } from '@/lib/date';
import type { MatchedJob } from '@/lib/types';

type SendDigestArgs = {
  userId: string; // signs the unsubscribe link; never rendered
  to: string;
  digestDate: string; // YYYY-MM-DD
  jobs: MatchedJob[];
};

export async function sendDigestEmail({ userId, to, digestDate, jobs }: SendDigestArgs) {
  const firstName = firstNameFromEmail(to);
  const billingUrl = appUrl('/dashboard/billing');
  const links = unsubscribeLinks(userId);
  const dateLabel = formatLongDate(digestDate);
  const subject = `Your ${jobs.length} startup jobs — ${dateLabel}`;
  // Resend v6 returns { data, error } — it does NOT throw on API errors.
  // Promote `error` to a thrown exception so callers' try/catch works.
  const { data, error } = await getResend().emails.send({
    from: getFromAddress(),
    to: [to],
    subject,
    // RFC 2369 + RFC 8058. Gmail and Yahoo require one-click unsubscribe for
    // bulk senders; without it the digest is more likely to land in spam, and
    // the "Unsubscribe" button in the mail client has nothing to call.
    // Omitted only when no signing key is configured (local dev).
    headers: links
      ? {
          'List-Unsubscribe': `<${links.oneClickUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        }
      : undefined,
    react: DailyDigestEmail({
      firstName,
      dateLabel,
      jobs,
      dashboardUrl: appUrl('/dashboard'),
      billingUrl,
      unsubscribeUrl: links?.pageUrl ?? billingUrl,
    }),
  });
  if (error) {
    const detail = typeof error === 'object' && error !== null
      ? JSON.stringify(error)
      : String(error);
    throw new Error(`resend_send_failed: ${detail}`);
  }
  return data;
}
