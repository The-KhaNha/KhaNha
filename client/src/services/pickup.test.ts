// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ request }));

const { collectOrder, verifyPickup } = await import('./orders');
const { fetchStoreDisplay } = await import('./stores');

describe('pickup services', () => {
  afterEach(() => request.mockReset());

  it('verifyPickup posts the code to the store and returns the matches', async () => {
    request.mockResolvedValue({ orders: [{ id: 'o1' }] });
    await expect(verifyPickup('s 1', 'fp1:o1:123456')).resolves.toEqual([{ id: 'o1' }]);
    expect(request).toHaveBeenCalledWith('/stores/s%201/orders/verify-pickup', {
      method: 'POST',
      body: { code: 'fp1:o1:123456' },
    });
  });

  it('collectOrder posts the method (and the code) to the order and returns it', async () => {
    request.mockResolvedValue({ order: { id: 'o1', status: 'COLLECTED' } });
    await expect(collectOrder('s1', 'o1', { method: 'CODE', code: '123456' })).resolves.toEqual({
      id: 'o1',
      status: 'COLLECTED',
    });
    expect(request).toHaveBeenCalledWith('/stores/s1/orders/o1/collect', {
      method: 'POST',
      body: { method: 'CODE', code: '123456' },
    });
  });

  it('fetchStoreDisplay asks without a token and unwraps the display', async () => {
    const signal = new AbortController().signal;
    request.mockResolvedValue({ display: { storeName: 'Cafe', ready: ['A-001'] } });
    await expect(fetchStoreDisplay('campus-cafe', signal)).resolves.toEqual({
      storeName: 'Cafe',
      ready: ['A-001'],
    });
    expect(request).toHaveBeenCalledWith('/stores/campus-cafe/display', { auth: false, signal });
  });
});
