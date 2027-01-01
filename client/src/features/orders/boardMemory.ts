/**
 * What this tab has already shown and rung for, per store, kept while it moves between the board and the chats page:
 * without it a remounted board reads the orders that arrived meanwhile as old. Order ids only.
 */
/** The ids the new-order alert's last poll held. */
export const alertKnown = new Map<string, ReadonlySet<string>>();
/** The ids the board has shown: the next one it has not flashes. */
export const boardSeen = new Map<string, ReadonlySet<string>>();
