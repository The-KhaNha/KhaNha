import { describe, expect, it } from 'vitest';
import { auditDayIso, changeLines, formatAuditValue } from './auditRules';

describe('formatAuditValue', () => {
  it('says "empty" for null, and keeps strings, numbers and booleans as text', () => {
    expect(formatAuditValue(null)).toBe('empty');
    expect(formatAuditValue('PLACED')).toBe('PLACED');
    expect(formatAuditValue(12)).toBe('12');
    expect(formatAuditValue(false)).toBe('false');
  });

  it('writes objects and arrays as compact JSON', () => {
    expect(formatAuditValue({ percent: 10 })).toBe('{"percent":10}');
    expect(formatAuditValue(['a', 1])).toBe('["a",1]');
  });

  it('cuts anything over 120 characters', () => {
    expect(formatAuditValue('x'.repeat(120))).toBe('x'.repeat(120));
    expect(formatAuditValue('x'.repeat(200))).toBe(`${'x'.repeat(120)}…`);
  });
});

describe('changeLines', () => {
  it('is empty for null changes', () => {
    expect(changeLines(null)).toEqual([]);
  });

  it('holds each field with its full values, uncut', () => {
    expect(changeLines({ note: [null, 'x'.repeat(200)] })).toEqual([
      { field: 'note', from: 'empty', to: 'x'.repeat(200) },
    ]);
  });
});

describe('auditDayIso', () => {
  // Expected values come from the local clock, so the test holds in any zone: in IST (where the admins and this
  // machine are) a UTC-midnight version fails it. A stubbed TZ does not work here: the suite runs in worker threads,
  // where changing process.env.TZ does not move the zone Node uses (CI runs in UTC, so local and UTC midnight match).
  it('turns a day into local midnight, or the midnight after it', () => {
    expect(auditDayIso('2026-12-24')).toBe(new Date(2026, 11, 24).toISOString());
    expect(auditDayIso('2026-12-31', 1)).toBe(new Date(2027, 0, 1).toISOString());
  });

  it('passes anything else on for the server to refuse', () => {
    expect(auditDayIso('yesterday')).toBe('yesterday');
    expect(auditDayIso('2026-02-30')).toBe('2026-02-30');
    expect(auditDayIso('2026-02-29', 1)).toBe('2026-02-29');
  });
});
