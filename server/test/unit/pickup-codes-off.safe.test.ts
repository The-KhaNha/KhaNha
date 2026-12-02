import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as EnvModule from '../../src/utils/env';

// An environment without PICKUP_CODE_SECRET (staging before the secret is set): every code check says codes are off,
// before any database read, so staff are sent to the manual hand-over instead of retyping a code that cannot match.
vi.mock('../../src/utils/env', async (importOriginal) => {
  const { env } = await importOriginal<typeof EnvModule>();
  return { env: { ...env, PICKUP_CODE_SECRET: undefined } };
});

let pickup: typeof import('../../src/services/pickup.service.js');
let codes: typeof import('../../src/utils/pickupCode.js');
const ORDER = '7a1c9f6e-1b2d-4c3e-8f40-5a6b7c8d9e0f';

beforeAll(async () => {
  // The setup file has already loaded the real modules; start this file's graph again under the mock.
  vi.resetModules();
  pickup = await import('../../src/services/pickup.service.js');
  codes = await import('../../src/utils/pickupCode.js');
});

describe('pickup codes off', () => {
  it('has no code for any order', () => {
    expect(codes.pickupCodesOn()).toBe(false);
    expect(codes.pickupCode(ORDER)).toBeNull();
  });

  it('answers a check with PICKUP_CODES_OFF, not a wrong code', async () => {
    await expect(
      pickup.verifyPickup(ORDER, '123456', {
        actor: { type: 'USER', id: ORDER, role: 'CUSTOMER' },
        requestId: 'codes-off',
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'PICKUP_CODES_OFF',
    });
  });
});
