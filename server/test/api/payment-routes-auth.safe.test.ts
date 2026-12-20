// P5 PRs 08-09: the auth gate on the two customer payment routes, before any order is looked at (no data is touched).
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, it } from 'vitest';
import { api } from '../setup/api';
import { createTestUser, deleteTestUser, expectError } from '../setup/helpers';

let goneToken = '';
beforeAll(async () => {
  const gone = await createTestUser();
  goneToken = gone.token;
  await deleteTestUser(gone);
});

const ROUTES = ['confirm', 'session'] as const;
const headers = (): [string, string | undefined][] => [
  ['no header', undefined],
  ['a wrong scheme', 'Token x'],
  ['Bearer alone', 'Bearer'],
  ['garbage', 'Bearer garbage'],
  ['a token whose user was deleted', `Bearer ${goneToken}`],
];

describe.each(ROUTES)('POST /api/orders/:id/payment/%s', (route) => {
  it.each([0, 1, 2, 3, 4])('is 401 UNAUTHORIZED for bad header case %i', async (i) => {
    const header = headers()[i]?.[1];
    const req = api().post(`/api/orders/${randomUUID()}/payment/${route}`);
    expectError(
      header === undefined ? await req : await req.set('Authorization', header),
      401,
      'UNAUTHORIZED',
    );
  });
});
