import { describe, expect, it } from 'vitest';
import { notRevokedSince } from '../../src/services/auth.service';

// The phone writes refuse a session issued before a reclaim inside the write, with requireAuth's own rule: a token
// whose `iat` second is before sessions_revoked_at's second is revoked; one from the same second is the owner's own.
describe('notRevokedSince', () => {
  it('lets through a token from the reclaim second and later, never an earlier one', () => {
    const iat = Date.parse('2026-12-27T00:00:10Z') / 1000;
    expect(notRevokedSince(iat)).toBe(
      'sessions_revoked_at.is.null,sessions_revoked_at.lt."2026-12-27T00:00:11.000Z"',
    );
  });
});
