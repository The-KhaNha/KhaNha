import { describe, expect, it } from 'vitest';
import { joinPhone, normalizePhone, splitPhone } from './phoneRules';

// P15: every number is stored with its country code; a bare 10-digit one is Indian, as the server reads it.
describe('joinPhone', () => {
  it("joins the picked code and the number's digits, or nothing while no digit is typed", () => {
    expect(joinPhone('+91', '98765 43210')).toBe('+919876543210');
    expect(joinPhone('+44', '(7700) 900-123')).toBe('+447700900123');
    expect(joinPhone('+91', '  ')).toBe('');
  });

  it('keeps a number typed with its own + (a country not listed) as typed', () => {
    expect(joinPhone('+91', '+855 12 345 678')).toBe('+85512345678');
  });
});

describe('splitPhone', () => {
  it('reads a stored number back into its listed code and the rest', () => {
    expect(splitPhone('+919876543210')).toEqual({ code: '+91', national: '9876543210' });
    expect(splitPhone('+447700900123')).toEqual({ code: '+44', national: '7700900123' });
  });

  it('takes the longest listed code, so +977 (Nepal) is never read as another', () => {
    expect(splitPhone('+9779812345678')).toEqual({ code: '+977', national: '9812345678' });
    expect(splitPhone('+97150123456')).toEqual({ code: '+971', national: '50123456' });
  });

  it("reads a bare number as India's, and leaves a code not listed in the number box", () => {
    expect(splitPhone('98765 43210')).toEqual({ code: '+91', national: '9876543210' });
    expect(splitPhone(null)).toEqual({ code: '+91', national: '' });
    expect(splitPhone('+85512345678')).toEqual({ code: '+91', national: '+85512345678' });
  });

  it('reads a whole number saved without its + (an older draft) as international, not as 12 Indian digits', () => {
    expect(splitPhone('919876543210')).toEqual({ code: '+91', national: '9876543210' });
    expect(splitPhone('447700900123')).toEqual({ code: '+44', national: '7700900123' });
    // A country not listed keeps its whole number, + included, in the box: never read as +91 and 11 digits.
    expect(splitPhone('85512345678')).toEqual({ code: '+91', national: '+85512345678' });
    expect(normalizePhone('85512345678')).toBe('+85512345678');
    expect(normalizePhone('98765 43210')).toBe('+919876543210');
    expect(normalizePhone('09876543210')).toBe('+919876543210');
  });

  it('round-trips with joinPhone', () => {
    for (const stored of ['+919876543210', '+9779812345678', '+85512345678']) {
      const { code, national } = splitPhone(stored);
      expect(joinPhone(code, national)).toBe(stored);
    }
  });
});
