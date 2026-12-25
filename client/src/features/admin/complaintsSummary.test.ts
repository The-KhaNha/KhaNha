import { describe, expect, it } from 'vitest';
import { handled } from '../complaints/fixtures';
import { complaintsSummary } from './complaintsSummary';

const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const at = (createdAt: string) => handled({ createdAt });

describe('complaintsSummary', () => {
  it('is null when nothing is open', () => {
    expect(complaintsSummary([], 200, NOW)).toBeNull();
  });

  it('counts, and reads the oldest wait by createdAt even when the list is not in age order', () => {
    const open = [
      at('2026-12-20T10:00:00.000Z'),
      at('2026-12-19T04:30:00.000Z'),
      at('2026-12-20T11:00:00.000Z'),
    ];
    expect(complaintsSummary(open, 200, NOW)).toEqual({
      count: '3',
      hint: 'Oldest waiting 31 h',
    });
  });

  it('never reads a negative wait when the clock is behind the complaint', () => {
    expect(complaintsSummary([at('2026-12-20T13:30:00.000Z')], 200, NOW)?.hint).toBe(
      'Oldest waiting 0 h',
    );
  });

  it('says the page is full rather than claiming an exact count', () => {
    const open = Array.from({ length: 3 }, () => at('2026-12-20T11:00:00.000Z'));
    expect(complaintsSummary(open, 3, NOW)?.count).toBe('3+');
    expect(complaintsSummary(Array(200).fill(open[0]), 200, NOW)?.count).toBe('200+');
  });
});
