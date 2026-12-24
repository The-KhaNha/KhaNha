import type { HandledComplaint } from '../../types/api';

const MS_PER_HOUR = 60 * 60 * 1000;

/**
 * The hub's Complaints row, from the open list: how many wait and how long the oldest has. A full page (`pageMax`) may
 * hide more, so it reads "200+". The list orders by status before age, so the oldest is searched for.
 */
export function complaintsSummary(
  open: HandledComplaint[],
  pageMax: number,
  now: number,
): { count: string; hint: string } | null {
  if (open.length === 0) return null;
  const oldest = Math.min(...open.map((c) => Date.parse(c.createdAt)));
  return {
    count: open.length >= pageMax ? `${pageMax}+` : String(open.length),
    hint: `Oldest waiting ${Math.floor((now - oldest) / MS_PER_HOUR)} h`,
  };
}
