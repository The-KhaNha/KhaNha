import { describe, expect, it } from 'vitest';
import { isCostDay, parsePaise, rupeesText, todayIn } from './costRules';

describe('parsePaise', () => {
  it.each([
    ['12', 1200],
    ['12.5', 1250],
    [' 0.05 ', 5],
    ['0', 0],
    ['1.15', 115],
    ['100', 10000],
  ])('reads %s as %i paise', (text, paise) => expect(parsePaise(text, 10000)).toBe(paise));

  it.each(['', '-1', '1.234', '1,200', '.5', '5.', '1e3', 'ten', '100.01'])('refuses %j', (text) =>
    expect(parsePaise(text, 10000)).toBeNull(),
  );

  it('round-trips what an amount field starts with', () => {
    expect(rupeesText(1200)).toBe('12');
    expect(rupeesText(1205)).toBe('12.05');
  });
});

describe('cost days', () => {
  it("takes today in the café's zone, not the device's or UTC", () => {
    // 19:00 UTC is already the next day in India.
    expect(todayIn('Asia/Kolkata', new Date('2026-12-03T19:00:00Z'))).toBe('2026-12-04');
  });

  it('allows any day from 2020 up to today, never a later one', () => {
    expect(isCostDay('2026-12-04', '2026-12-04')).toBe(true);
    expect(isCostDay('2020-01-01', '2026-12-04')).toBe(true);
    expect(isCostDay('2026-12-05', '2026-12-04')).toBe(false);
    expect(isCostDay('2019-12-31', '2026-12-04')).toBe(false);
    expect(isCostDay('', '2026-12-04')).toBe(false);
  });
});
