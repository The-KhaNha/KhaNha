import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('./api', () => api);

const { fetchAdminAudit, setFeatureFlag, setFeatureFlagRules } = await import('./admin');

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

describe('flag changes', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.request.mockResolvedValue({ flag: {} });
  });

  it('sends the switch alone, or the rules alone', async () => {
    await setFeatureFlag('a b', false);
    await setFeatureFlagRules('reviews', { percent: 5 });
    expect(api.request.mock.calls).toEqual([
      ['/admin/flags/a%20b', { method: 'PATCH', body: { enabled: false } }],
      ['/admin/flags/reviews', { method: 'PATCH', body: { rules: { percent: 5 } } }],
    ]);
  });
});
