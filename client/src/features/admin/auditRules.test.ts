import { afterEach, describe, expect, it, vi } from 'vitest';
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
  afterEach(() => vi.unstubAllEnvs());

  // Pinned off UTC: there (as on CI) local midnight and UTC midnight are the same instant.
  it('turns a day into local midnight, or the midnight after it', () => {
    vi.stubEnv('TZ', 'Asia/Kolkata');
    expect(auditDayIso('2026-12-24')).toBe('2026-12-23T18:30:00.000Z');
    expect(auditDayIso('2026-12-31', 1)).toBe('2026-12-31T18:30:00.000Z');
  });

  it('passes anything else on for the server to refuse', () => {
    expect(auditDayIso('yesterday')).toBe('yesterday');
  });
});
