import { describe, expect, it } from 'vitest';
import { REASON_MAX, tagLabel, validateReason } from './manageReviewRules';

describe('manageReviewRules', () => {
  it('wants a visible reason within the bound, measured after trimming', () => {
    expect(validateReason('  ')).toBe('Give a reason.');
    expect(validateReason('\u200B\u2800')).toBe('Give a reason.');
    expect(validateReason(` ${'a'.repeat(REASON_MAX)} `)).toBeNull();
    expect(validateReason('a'.repeat(REASON_MAX + 1))).toBe(
      `Keep the reason under ${REASON_MAX} characters.`,
    );
  });

  it('names tags, unknown ones as sent', () => {
    expect(tagLabel('great_taste')).toBe('Great taste');
    expect(tagLabel('brand_new')).toBe('brand_new');
  });
});
