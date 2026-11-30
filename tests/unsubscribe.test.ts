import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { unsubscribeLinks, unsubscribeToken, verifyUnsubscribeToken } from '@/lib/email/unsubscribe';

// The token is the only thing standing between a URL and pausing someone
// else's emails, so pin that it binds to the user and to the key.
describe('unsubscribe tokens', () => {
  const saved = { u: process.env.UNSUBSCRIBE_SECRET, c: process.env.CRON_SECRET };
  beforeEach(() => {
    process.env.UNSUBSCRIBE_SECRET = 'test-secret';
    delete process.env.CRON_SECRET;
  });
  afterEach(() => {
    if (saved.u === undefined) delete process.env.UNSUBSCRIBE_SECRET;
    else process.env.UNSUBSCRIBE_SECRET = saved.u;
    if (saved.c === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = saved.c;
  });

  it('verifies its own token', () => {
    const t = unsubscribeToken('user_a')!;
    assert.equal(verifyUnsubscribeToken('user_a', t), true);
  });

  it('rejects a token issued for another user', () => {
    const t = unsubscribeToken('user_a')!;
    assert.equal(verifyUnsubscribeToken('user_b', t), false);
  });

  it('rejects tampered, empty and wrong-length tokens', () => {
    const t = unsubscribeToken('user_a')!;
    assert.equal(verifyUnsubscribeToken('user_a', t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A')), false);
    assert.equal(verifyUnsubscribeToken('user_a', ''), false);
    assert.equal(verifyUnsubscribeToken('user_a', 'short'), false);
  });

  it('stops verifying when the key changes', () => {
    const t = unsubscribeToken('user_a')!;
    process.env.UNSUBSCRIBE_SECRET = 'rotated';
    assert.equal(verifyUnsubscribeToken('user_a', t), false);
  });

  it('falls back to CRON_SECRET, and fails closed with no key', () => {
    delete process.env.UNSUBSCRIBE_SECRET;
    process.env.CRON_SECRET = 'cron';
    assert.ok(unsubscribeToken('user_a'));
    delete process.env.CRON_SECRET;
    assert.equal(unsubscribeToken('user_a'), null);
    assert.equal(unsubscribeLinks('user_a'), null);
    assert.equal(verifyUnsubscribeToken('user_a', 'anything'), false);
  });

  it('builds a confirm-page link and a one-click API link', () => {
    const links = unsubscribeLinks('user_a')!;
    assert.match(links.pageUrl, /\/unsubscribe\?u=user_a&t=/);
    assert.match(links.oneClickUrl, /\/api\/unsubscribe\?u=user_a&t=/);
  });
});
