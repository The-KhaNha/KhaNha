import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('./api', () => api);

const { fetchAdminAudit } = await import('./admin');

describe('fetchAdminAudit', () => {
  beforeEach(() => vi.resetAllMocks());

  it('asks with no query string when nothing is set', () => {
    void fetchAdminAudit({ entityType: undefined, before: undefined });
    expect(api.request).toHaveBeenCalledWith('/admin/audit');
  });

  it('sends only the set values, encoded, keeping a cursor of 0', () => {
    void fetchAdminAudit({
      entityType: 'feature_flag',
      entityId: 'a b&c=d',
      actorId: undefined,
      from: '2026-12-23T18:30:00.000Z',
      before: 0,
    });
    expect(api.request).toHaveBeenCalledWith(
      '/admin/audit?entityType=feature_flag&entityId=a+b%26c%3Dd&from=2026-12-23T18%3A30%3A00.000Z&before=0',
    );
  });
});
