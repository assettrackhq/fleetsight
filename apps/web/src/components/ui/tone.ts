export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

export const TONE_CHIP: Record<Tone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  info: 'bg-info/12 text-info',
  success: 'bg-success/12 text-success',
  warning: 'bg-warning/15 text-warning',
  danger: 'bg-danger/12 text-danger',
  accent: 'bg-accent/12 text-accent',
};

export const TONE_TILE: Record<Tone, string> = {
  neutral: 'bg-muted text-foreground',
  info: 'bg-info text-card',
  success: 'bg-success text-card',
  warning: 'bg-warning text-card',
  danger: 'bg-danger text-danger-foreground',
  accent: 'bg-accent text-accent-foreground',
};
