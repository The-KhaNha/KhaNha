import { describe, expect, it } from 'vitest';
import type { Announcement } from '../../types/api';
import { noticeState, sortNotices } from './noticeRules';

const now = Date.parse('2026-12-24T12:00:00Z');
const notice = (id: string, startsAt: string) => ({ id, startsAt }) as Announcement;

describe('noticeState', () => {
  it('is live from the very moment it starts, scheduled before it', () => {
    expect(noticeState(notice('a', '2026-12-24T12:00:00Z'), now)).toBe('live');
    expect(noticeState(notice('b', '2026-12-24T12:00:00.001Z'), now)).toBe('scheduled');
  });
});

describe('sortNotices', () => {
  it('puts live first, then goes by start, without touching the input', () => {
    const notices = [
      notice('later', '2026-12-26T00:00:00Z'),
      notice('live-new', '2026-12-23T00:00:00Z'),
      notice('soon', '2026-12-25T00:00:00Z'),
      notice('live-old', '2026-12-20T00:00:00Z'),
    ];
    expect(sortNotices(notices, now).map((n) => n.id)).toEqual([
      'live-old',
      'live-new',
      'soon',
      'later',
    ]);
    expect(notices[0]!.id).toBe('later');
  });
});
