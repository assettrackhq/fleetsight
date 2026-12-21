import type { CardStatus } from '@/api';
import { Dot } from '@/components/ui/badge';
import { CARD_META } from '@/domain/meta';
import { cn } from '@/lib/cn';

/** A review state's heading, the same over a lane of the board and a group of the list. */
export function LaneHeading({
  status,
  count,
  id,
  className,
}: {
  status: CardStatus;
  count: number;
  id?: string;
  className?: string;
}) {
  return (
    <h2 id={id} className={cn('flex items-center gap-2 font-semibold text-body', className)}>
      <Dot tone={CARD_META[status].tone} className="size-2.5 rounded-(--radius-inner)" />
      <span>
        {CARD_META[status].label}{' '}
        <span className="tabular-nums ms-1 font-normal text-muted-foreground">{count}</span>
      </span>
    </h2>
  );
}
