import type { ReactNode } from 'react';
import { ChipButton, InfoChip } from '@/components/ui/chip';

/** Shows the place on the card's own map; with none, it is only a label. */
export function PlaceChip({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  return onClick ? (
    <ChipButton title={title} onClick={onClick} className="max-w-full min-w-0">
      {children}
    </ChipButton>
  ) : (
    <InfoChip title={title} className="max-w-full min-w-0">
      {children}
    </InfoChip>
  );
}
