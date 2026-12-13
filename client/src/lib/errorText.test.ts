import { describe, expect, it } from 'vitest';
import { ApiError } from '../services/api';
import { errorText } from './errorText';

describe('errorText', () => {
  it("is the server's own sentence for an API error, untranslated", () => {
    expect(errorText(new ApiError(404, 'NOT_FOUND', 'Store not found.'))).toBe('Store not found.');
  });

  it('is the generic sentence for anything else, or the fallback given', () => {
    expect(errorText(new Error('boom'))).toBe('Something went wrong. Please try again.');
    expect(errorText('x', 'Something went wrong.')).toBe('Something went wrong.');
  });
});
