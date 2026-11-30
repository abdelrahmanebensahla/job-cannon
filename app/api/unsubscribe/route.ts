import { NextResponse } from 'next/server';

import { appUrl } from '@/lib/app-url';
import { setDigestEmailsPaused } from '@/lib/email/preferences';
import { verifyUnsubscribeToken } from '@/lib/email/unsubscribe';

export const runtime = 'nodejs';

/**
 * Login-free pause/resume for digest emails, authorised by the signed token
 * in the link (lib/email/unsubscribe.ts).
 *
 * Two callers:
 *   - Mail clients, via the List-Unsubscribe header. RFC 8058 one-click: a
 *     POST whose form body is `List-Unsubscribe=One-Click`, with u/t in the
 *     query string. Answers 200 with no redirect.
 *   - The /unsubscribe confirm page's form, which posts `action` plus u/t and
 *     gets a 303 back to that page showing the result.
 *
 * POST only, on purpose. Link scanners and mail-client prefetchers issue GETs
 * against every URL in an email; a GET that unsubscribed would pause people
 * who never clicked anything. GET bounces to the confirm page instead.
 */

function field(form: FormData | null, url: URL, name: string): string {
  const v = form?.get(name);
  return typeof v === 'string' ? v : (url.searchParams.get(name) ?? '');
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  let form: FormData | null = null;
  try {
    form = await request.formData();
  } catch {
    // One-click senders always send a form body; tolerate an empty one.
  }

  const userId = field(form, url, 'u');
  const token = field(form, url, 't');
  if (!verifyUnsubscribeToken(userId, token)) {
    return NextResponse.json({ ok: false, error: 'invalid_link' }, { status: 400 });
  }

  const oneClick = form?.get('List-Unsubscribe') === 'One-Click';
  const action = oneClick ? 'pause' : field(form, url, 'action');
  if (action !== 'pause' && action !== 'resume') {
    return NextResponse.json({ ok: false, error: 'invalid_action' }, { status: 400 });
  }

  try {
    await setDigestEmailsPaused(userId, action === 'pause');
  } catch (e) {
    console.error(`[unsubscribe] update failed for user ${userId}:`, e);
    return NextResponse.json({ ok: false, error: 'update_failed' }, { status: 500 });
  }

  if (oneClick) return NextResponse.json({ ok: true });

  const qs = new URLSearchParams({ u: userId, t: token, done: action === 'pause' ? 'paused' : 'resumed' });
  return NextResponse.redirect(appUrl(`/unsubscribe?${qs}`), 303);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  return NextResponse.redirect(appUrl(`/unsubscribe${url.search}`), 303);
}
