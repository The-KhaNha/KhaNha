// The inbox list reads its store first: a store that is not there is "inbox off", but a failed read is an error the
// staff can retry, never a successful answer that the inbox is off.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as ChatService from '../../src/services/whatsappChat.service';
import type * as Errors from '../../src/utils/errors';

const getStoreById = vi.hoisted(() => vi.fn());
vi.mock('../../src/services/store.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/services/store.service')>()),
  getStoreById,
}));

let listChats: typeof ChatService.listChats;
let notFound: typeof Errors.notFound;
beforeAll(async () => {
  // A fresh copy of the service, so it imports the mocked store service, and the errors it checks with.
  vi.resetModules();
  ({ listChats } = await import('../../src/services/whatsappChat.service.js'));
  ({ notFound } = await import('../../src/utils/errors.js'));
});

const STORE = '00000000-0000-4000-8000-000000000001';

describe('listChats', () => {
  it('answers inbox off for a store that is not there', async () => {
    getStoreById.mockRejectedValueOnce(notFound('Store not found.'));
    await expect(listChats(STORE)).resolves.toEqual({ inbox: false, chats: [], nextCursor: null });
  });

  it('throws when the store could not be read', async () => {
    const failure = new Error('connection reset');
    getStoreById.mockRejectedValueOnce(failure);
    await expect(listChats(STORE)).rejects.toBe(failure);
  });
});
