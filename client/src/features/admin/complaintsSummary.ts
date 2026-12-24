import type { HandledComplaint } from '../../types/api';
import { hoursOld } from '../complaints/complaintRules';

/** A count from a list the server cuts at `max`: a full one may hide more, so it reads "200+". */
export const cappedCount = (n: number, max: number) => (n >= max ? `${max}+` : String(n));

/**
 * The hub's Complaints row, from the open list: how many wait (`cappedCount` of the page, `pageMax`) and how long the
 * oldest has. The list orders by status before age, so the oldest is searched for.
 */
export function complaintsSummary(
  open: HandledComplaint[],
  pageMax: number,
  now: number,
): { count: string; hint: string } | null {
  if (open.length === 0) return null;
  const oldest = Math.min(...open.map((c) => Date.parse(c.createdAt)));
  return {
    count: cappedCount(open.length, pageMax),
    hint: `Oldest waiting ${hoursOld(new Date(oldest).toISOString(), now)} h`,
  };
}
