// A settings save may carry a person's email and phone (the grievance officer's): its log line names the fields only.
import type { Request, Response } from 'express';
import { expect, it, vi } from 'vitest';

it('logs which settings changed, never their values', async () => {
  // The setup file has loaded the app already: drop it, so the controller picks up the stubs.
  vi.resetModules();
  vi.doMock('../../src/services/settings.service', () => ({ updateSettings: () => ({}) }));
  vi.doMock('../../src/utils/serializers', async (original) => ({
    ...(await original<object>()),
    toSiteSettingsDto: () => ({}),
  }));
  const { updateSettings } = await import('../../src/controllers/admin.controller.js');
  const info = vi.fn();
  const req = {
    id: 'r1',
    user: { id: 'admin-1' },
    log: { info },
    body: {
      grievanceOfficerEmail: 'asha@cafe.test',
      grievanceOfficerPhone: '+91 80 4567 8900',
      supportEmail: 'help@cafe.test',
    },
  } as unknown as Request;
  await updateSettings(req as never, { json: vi.fn() } as unknown as Response, vi.fn());
  expect(info).toHaveBeenCalledExactlyOnceWith(
    {
      changed: ['grievanceOfficerEmail', 'grievanceOfficerPhone', 'supportEmail'],
      by: 'admin-1',
    },
    'Site settings changed',
  );
});
