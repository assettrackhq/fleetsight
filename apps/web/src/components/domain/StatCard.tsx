// The metric card from the reference design: icon tile, label, big number, delta, optional action.
import type { ReactNode } from 'react';
import { Delta } from '@/components/ui/badge';
import { Card, Tile } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/feedback';
import type { Tone } from '@/components/ui/tone';
import { cn } from '@/lib/cn';

export function StatCard({
  icon,
  tone = 'neutral',
  label,
  value,
  delta,
  deltaSuffix,
  hint,
  action,
  loading,
  className,
}: {
  icon: ReactNode;
  tone?: Tone;
  label: string;
  value: ReactNode;
  delta?: number;
  deltaSuffix?: string;
  hint?: ReactNode;
  action?: ReactNode;
  loading?: boolean;
  className?: string;
}) {
  return (
    <Card className={cn('p-4', className)}>
      <div className="flex items-center gap-2.5">
        <Tile tone={tone}>{icon}</Tile>
        <span className="text-body font-medium text-muted-foreground">{label}</span>
      </div>
      <div className="mt-3 flex items-end justify-between gap-3">
        {loading ? (
          <Skeleton className="h-8 w-28" />
        ) : (
          <span className="text-stat leading-none font-semibold tabular-nums">{value}</span>
        )}
        {action}
      </div>
      <div className="mt-2 flex items-center gap-2 text-label text-muted-foreground">
        {delta !== undefined ? <Delta value={delta} suffix={deltaSuffix} /> : null}
        {hint}
      </div>
    </Card>
  );
}
