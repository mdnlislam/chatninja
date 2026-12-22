/** How a conversation's state reads to the team. */
export const STATE_LABEL = { open: 'Open', handoff: 'With your team', closed: 'Closed' } as const;
export const STATE_TONE = { open: 'neutral', handoff: 'warning', closed: 'success' } as const;
