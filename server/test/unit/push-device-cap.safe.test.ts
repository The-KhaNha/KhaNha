import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as PushService from '../../src/services/push.service';

// Security scan 27 December 2026, F8: the devices past MAX_PUSH_DEVICES are deleted. Revoking them left every row for
// good, so an account posting made-up endpoints grew the table without end.
const calls = vi.hoisted(() => [] as string[]);
vi.mock('../../src/utils/supabase', () => {
  const results = [{ data: { id: 'new' } }, { data: [{ id: 'oldest' }] }, { data: null }];
  const chain: object = new Proxy(
    {},
    {
      get: (_t, prop: string) =>
        prop === 'throwOnError'
          ? async () => results.shift()
          : () => {
              calls.push(prop);
              return chain;
            },
    },
  );
  return { supabaseAdmin: chain, raisedByDatabase: () => null };
});
vi.mock('../../src/integrations/push', () => ({ pushSender: () => null }));

let savePushSubscription: typeof PushService.savePushSubscription;
beforeAll(async () => {
  vi.resetModules();
  ({ savePushSubscription } = await import('../../src/services/push.service.js'));
});

describe('savePushSubscription past the device cap', () => {
  it('deletes the overflow devices instead of revoking them', async () => {
    await savePushSubscription(
      'u1',
      { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'p', auth: 'a' } },
      undefined,
    );
    expect(calls).toContain('delete');
    expect(calls).not.toContain('update');
  });
});
