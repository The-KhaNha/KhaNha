import type { Announcement } from '../../types/api';

// Only two states: the read leaves ended notices out.
export const noticeState = (notice: Announcement, now: number): 'live' | 'scheduled' =>
  Date.parse(notice.startsAt) <= now ? 'live' : 'scheduled';

/** Live first, then by start. */
export const sortNotices = (notices: Announcement[], now: number) =>
  [...notices].sort(
    (a, b) =>
      Number(noticeState(a, now) === 'scheduled') - Number(noticeState(b, now) === 'scheduled') ||
      Date.parse(a.startsAt) - Date.parse(b.startsAt),
  );
