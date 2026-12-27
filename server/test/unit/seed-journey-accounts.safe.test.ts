import { describe, expect, it } from 'vitest';
import { DEMO_ACCOUNTS, isJourneyAccount } from '../../scripts/seed-data';

// A re-seed removes every account that is not a demo one, except the staging journeys' (docs/TESTING.md): their
// passwords exist only as GitHub secrets, so a deleted one would fail every nightly run until someone remade it.
describe('the seed keeps the staging journeys accounts', () => {
  it('keeps the reserved domain only', () => {
    expect(isJourneyAccount('journey-staff@journeys.khanha.test')).toBe(true);
    expect(isJourneyAccount('journey-manager@journeys.khanha.test')).toBe(true);
    expect(isJourneyAccount('someone@journeys.khanha.test.evil.com')).toBe(false);
    expect(isJourneyAccount('journeys.khanha.test@gmail.com')).toBe(false);
    expect(isJourneyAccount(null)).toBe(false);
  });

  it('no demo account is on that domain', () => {
    expect(DEMO_ACCOUNTS.filter((a) => isJourneyAccount(a.email))).toEqual([]);
  });
});
