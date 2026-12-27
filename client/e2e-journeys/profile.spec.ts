// The customer changes their phone number and changes it back. Through the API: in the app a new number is proved by a
// WhatsApp code, which a journey cannot receive, and the name has no edit at all.
import { expect, test } from '@playwright/test';
import { openSession, skipped } from './support';

interface Me {
  user: { phone: string | null; phoneVerified: boolean };
}

const last10 = (phone: string | null) => phone?.replace(/\D/g, '').slice(-10);

test('a changed phone number is saved, and changed back', async ({ browser }) => {
  const { context, api } = await openSession(browser, 'CUSTOMER', []);
  const { user } = await api.get<Me>('/auth/me');
  // A number cannot be cleared, and a change would lose a verified one for good: neither can be put back.
  if (!user.phone || user.phoneVerified) {
    await context.close();
    return skipped('the account has no number, or a verified one');
  }
  const other = last10(user.phone) === '9876543211' ? '9876543212' : '9876543211';
  try {
    await api.patch('/me', { phone: other });
    expect(last10((await api.get<Me>('/auth/me')).user.phone)).toBe(other);
  } finally {
    await api.patch('/me', { phone: user.phone });
    expect((await api.get<Me>('/auth/me')).user.phone).toBe(user.phone);
    await context.close();
  }
});
