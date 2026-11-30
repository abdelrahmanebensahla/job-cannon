import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { JobActionRequestSchema } from '@/lib/types';

describe('JobActionRequestSchema', () => {
  it('accepts save, dismiss, and clear (null)', () => {
    for (const action of ['saved', 'dismissed', null] as const) {
      assert.equal(JobActionRequestSchema.safeParse({ jobId: 'ashby:abc', action }).success, true);
    }
  });

  it('rejects unknown actions and empty or oversized ids', () => {
    assert.equal(JobActionRequestSchema.safeParse({ jobId: 'x', action: 'applied' }).success, false);
    assert.equal(JobActionRequestSchema.safeParse({ jobId: '', action: 'saved' }).success, false);
    assert.equal(
      JobActionRequestSchema.safeParse({ jobId: 'x'.repeat(257), action: 'saved' }).success,
      false,
    );
  });

  it('requires action, so an omitted field never silently means "clear"', () => {
    assert.equal(JobActionRequestSchema.safeParse({ jobId: 'x' }).success, false);
  });
});
