// The spans a screen keeps by name. No zod in here: the board reads them from its address.

/// The spans a screen may keep by name rather than by date, so "Last 7 days" stays the last seven.
export const SCREEN_RANGES = ['today', 'yesterday', '7d', '30d'] as const;
export type ScreenRange = (typeof SCREEN_RANGES)[number];
