import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from './logger';
import { clearSessionDraft, saveSessionDraft, useSessionDraft } from './sessionDraft';

const INITIAL = { name: '', email: '' };

describe('useSessionDraft', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('keeps what was typed across a remount (a refresh) in sessionStorage only', () => {
    const first = renderHook(() => useSessionDraft('khanha_test', INITIAL));
    act(() => first.result.current[1]({ name: 'Ravi' }));
    first.unmount();

    const second = renderHook(() => useSessionDraft('khanha_test', INITIAL));
    expect(second.result.current[0]).toEqual({ name: 'Ravi', email: '' });
    expect(localStorage.getItem('khanha_test')).toBeNull();
  });

  it('clear() and clearSessionDraft() both drop it', () => {
    const { result } = renderHook(() => useSessionDraft('khanha_test', INITIAL));
    act(() => result.current[1]({ email: 'a@example.com' }));
    act(() => result.current[2]());
    expect(result.current[0]).toEqual(INITIAL);
    expect(sessionStorage.getItem('khanha_test')).toBeNull();

    sessionStorage.setItem('khanha_test', JSON.stringify({ name: 'x' }));
    clearSessionDraft('khanha_test');
    expect(sessionStorage.getItem('khanha_test')).toBeNull();
  });

  it('ignores a corrupted or non-string saved value', () => {
    sessionStorage.setItem('khanha_test', '{not json');
    expect(renderHook(() => useSessionDraft('khanha_test', INITIAL)).result.current[0]).toEqual(
      INITIAL,
    );
    sessionStorage.setItem('khanha_test', JSON.stringify({ name: 42, email: 'b@example.com' }));
    expect(renderHook(() => useSessionDraft('khanha_test', INITIAL)).result.current[0]).toEqual({
      name: '',
      email: 'b@example.com',
    });
  });

  it('starts from the initial values when nothing is saved or the saved value is not an object', () => {
    expect(renderHook(() => useSessionDraft('khanha_test', INITIAL)).result.current[0]).toEqual(
      INITIAL,
    );
    for (const saved of ['null', '"text"', '7', 'true']) {
      sessionStorage.setItem('khanha_test', saved);
      expect(renderHook(() => useSessionDraft('khanha_test', INITIAL)).result.current[0]).toEqual(
        INITIAL,
      );
    }
  });

  it('keeps the form working and logs when storage refuses a write', () => {
    const debug = vi.spyOn(logger, 'debug');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const { result } = renderHook(() => useSessionDraft('khanha_test', INITIAL));
    act(() => result.current[1]({ name: 'Ravi' }));
    expect(result.current[0].name).toBe('Ravi');
    expect(debug).toHaveBeenCalledWith('Session draft storage unavailable', {
      key: 'khanha_test',
      err: expect.any(DOMException),
    });
  });

  it('clearSessionDraft logs instead of throwing when storage is blocked', () => {
    const debug = vi.spyOn(logger, 'debug');
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(() => clearSessionDraft('khanha_test')).not.toThrow();
    expect(debug).toHaveBeenCalledWith('Session draft storage unavailable', {
      key: 'khanha_test',
      err: expect.any(DOMException),
    });
  });

  it('saveSessionDraft() writes at once and keeps the fields already typed', () => {
    sessionStorage.setItem(
      'khanha_test',
      JSON.stringify({ name: 'Asha', email: 'old@example.com' }),
    );
    saveSessionDraft('khanha_test', { email: 'new@example.com' });
    // Read synchronously, with no render in between: a caller that navigates away in the same tap relies on it.
    expect(JSON.parse(sessionStorage.getItem('khanha_test') ?? '{}')).toEqual({
      name: 'Asha',
      email: 'new@example.com',
    });
  });
});
