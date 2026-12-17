// Tone-driven chip used for every status in the app; the tone comes from domain/meta.
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { TONE_CHIP, type Tone } from './tone';

export function Badge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-caption font-medium whitespace-nowrap',
        TONE_CHIP[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Dot({ tone = 'neutral', className }: { tone?: Tone; className?: string }) {
  const bg: Record<Tone, string> = {
    neutral: 'bg-muted-foreground',
    info: 'bg-info',
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-danger',
    accent: 'bg-accent',
  };
  return <span className={cn('inline-block size-1.5 rounded-full', bg[tone], className)} />;
}

export function Delta({ value, suffix = '' }: { value: number; suffix?: string }) {
  const way = Math.sign(value);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-label font-medium tabular-nums',
        way > 0 ? 'text-success' : way < 0 ? 'text-danger' : 'text-muted-foreground',
      )}
    >
      {way ? <span aria-hidden>{way > 0 ? '▲' : '▼'}</span> : null}
      {way > 0 ? '+' : ''}
      {value}
      {suffix}
    </span>
  );
}
