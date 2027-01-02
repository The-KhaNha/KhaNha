// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  formatAgo,
  formatDayLabel,
  formatDayTime,
  formatPrepRange,
  formatPrice,
  formatTime,
  initialOf,
} from './format';

describe('format', () => {
  it('formats rupees with Indian grouping and no paise', () => {
    expect(formatPrice(1240)).toBe('₹1,240');
    expect(formatPrice(123456)).toBe('₹1,23,456');
  });

  it('labels today, yesterday, this year and older dates', () => {
    const now = new Date(2026, 8, 26, 20, 0);
    expect(formatDayTime(new Date(2026, 8, 26, 19, 42), now)).toBe('Today, 7:42 PM');
    expect(formatDayTime(new Date(2026, 8, 25, 9, 5), now)).toBe('Yesterday, 9:05 AM');
    expect(formatDayTime(new Date(2026, 0, 3, 12, 0), now)).toBe('3 Jan, 12:00 PM');
    expect(formatDayTime(new Date(2025, 2, 19, 7, 42), now)).toBe('19 Mar 2025, 7:42 AM');
  });

  // TODO 36: a store's moments in the store's zone, whatever the device's: the time, and Today/Yesterday by its days.
  it('formats a time and its day in the given zone', () => {
    const now = new Date('2027-01-02T20:00:00Z'); // 3 Jan 1:30 AM in Kolkata, 2 Jan noon in Los Angeles
    expect(formatTime('2027-01-02T14:00:00Z', 'Asia/Kolkata')).toBe('7:30 PM');
    expect(formatTime('2027-01-02T14:00:00Z', 'America/Los_Angeles')).toBe('6:00 AM');
    const lateNight = '2027-01-02T19:00:00Z';
    expect(formatDayTime(lateNight, now, undefined, 'Asia/Kolkata')).toBe('Today, 12:30 AM');
    expect(formatDayTime(lateNight, now, undefined, 'America/Los_Angeles')).toBe('Today, 11:00 AM');
    const afternoon = '2027-01-02T10:00:00Z';
    expect(formatDayTime(afternoon, now, undefined, 'Asia/Kolkata')).toBe('Yesterday, 3:30 PM');
    expect(formatDayTime(afternoon, now, undefined, 'America/Los_Angeles')).toBe('Today, 2:00 AM');
    expect(formatDayTime('2027-01-05T14:00:00Z', now, undefined, 'Asia/Kolkata')).toBe(
      '5 Jan, 7:30 PM',
    );
    expect(formatDayTime('2026-12-01T14:00:00Z', now, undefined, 'Asia/Kolkata')).toBe(
      '1 Dec 2026, 7:30 PM',
    );
    // Yesterday across a daylight-saving change (Los Angeles, 14 March 2027): by calendar day, not 24 hours.
    const afterChange = new Date('2027-03-14T18:00:00Z');
    expect(
      formatDayTime('2027-03-13T18:00:00Z', afterChange, undefined, 'America/Los_Angeles'),
    ).toBe('Yesterday, 10:00 AM');
  });

  // Some ICU builds changed the en-CA date pattern: the day comparison must not read the formatted string.
  it('labels today and yesterday whatever pattern the locale writes', () => {
    // `format` is a getter on the prototype, which vi.spyOn's types do not allow for.
    const proto = Intl.DateTimeFormat.prototype;
    const original = Object.getOwnPropertyDescriptor(proto, 'format')!;
    Object.defineProperty(proto, 'format', { configurable: true, get: () => () => '01/03/2027' });
    const now = new Date(2027, 0, 3, 20, 0);
    expect(formatDayLabel(new Date(2027, 0, 3, 9, 0), now)).toBe('Today');
    expect(formatDayLabel(new Date(2027, 0, 2, 9, 0), now)).toBe('Yesterday');
    Object.defineProperty(proto, 'format', original);
  });

  it('collapses an equal prep range', () => {
    expect(formatPrepRange(10, 15)).toBe('~10–15 min');
    expect(formatPrepRange(10, 10)).toBe('~10 min');
  });

  it('counts time ago and never goes negative', () => {
    expect(formatAgo(1_000, 3_000)).toBe('Just now');
    expect(formatAgo(0, 12_000)).toBe('12s ago');
    expect(formatAgo(0, 180_000)).toBe('3 min ago');
    expect(formatAgo(10_000, 0)).toBe('Just now');
    // A pre-order can wait days: never "2880 min ago".
    expect(formatAgo(0, 59 * 60_000)).toBe('59 min ago');
    expect(formatAgo(0, 2 * 3_600_000)).toBe('2 h ago');
    expect(formatAgo(0, 2 * 86_400_000)).toBe('2 d ago');
  });

  it('takes the first letter of a name', () => {
    expect(initialOf('  anishka')).toBe('A');
    expect(initialOf('   ')).toBe('?');
  });
});
