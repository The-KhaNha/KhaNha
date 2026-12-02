import { describe, expect, it } from 'vitest';
import {
  cleanCodeInput,
  codeFromScan,
  codeInPairs,
  isCompleteCode,
  orderNumberRef,
  orderTitle,
  pickupHeadline,
} from './pickupRules';

const withToken = { orderNumber: 17, pickup: { token: 'A-017', code: null, qrPayload: null } };
const old = { orderNumber: 17, pickup: null };

describe('pickupRules', () => {
  it('headlines the token, and keeps the order number for an order placed before tokens', () => {
    expect(pickupHeadline(withToken)).toBe('A-017');
    expect(orderNumberRef(withToken)).toBe('Order #17');
    expect(orderTitle(withToken)).toBe('A-017');
    expect(pickupHeadline(old)).toBe('#17');
    expect(orderNumberRef(old)).toBeNull();
    expect(orderTitle(old)).toBe('Order #17');
  });

  it('spaces the code in pairs', () => {
    expect(codeInPairs('123456')).toBe('12 34 56');
  });

  it('accepts six digits with or without spaces and nothing else', () => {
    expect(isCompleteCode('123456')).toBe(true);
    expect(isCompleteCode('12 34 56')).toBe(true);
    expect(isCompleteCode('12345')).toBe(false);
    expect(isCompleteCode('12345a')).toBe(false);
    expect(cleanCodeInput('12 34-56 78')).toBe('123456');
  });

  it('reads the code out of our QR and ignores any other', () => {
    expect(codeFromScan('fp1:3f2a-9b:123456')).toEqual({
      payload: 'fp1:3f2a-9b:123456',
      code: '123456',
    });
    expect(codeFromScan('https://example.com')).toBeNull();
    expect(codeFromScan('fp1:abc:12345')).toBeNull();
  });
});
