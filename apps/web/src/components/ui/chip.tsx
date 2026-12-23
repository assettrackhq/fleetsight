import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

const CHIP =
  'tabular-nums inline-flex h-5 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-1.5 text-caption whitespace-nowrap text-muted-foreground [&_svg]:size-3 [&_svg]:shrink-0 [&>[aria-hidden=true]]:size-3';

/** A small fact with its icon: a day, a length, a size. The words for it are in the tooltip. */
export function InfoChip({
  title,
  tone,
  className,
  children,
}: {
  title: string;
  /** Colours for a chip that flags something: held, shared. */
  tone?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span title={title} className={cn(CHIP, tone, className)}>
      {children}
    </span>
  );
}

/**
 * The same chip as something to press: a state to change, a place to show on the map. On a coarse
 * pointer the chip grows to the 44px a finger hits, as Button does, and the hit area no longer
 * reaches past its box: neighbouring chips stay apart.
 */
export const PRESSABLE_CHIP = cn(
  CHIP,
  "relative after:absolute after:-inset-1 after:content-[''] hover:bg-muted hover:text-foreground pointer-coarse:h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center pointer-coarse:after:inset-0",
);

export function ChipButton({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      {...props}
      // A 20px chip with a 28px hit area around it: WCAG 2.5.8 asks 24px for anything clickable.
      // A finger gets the chip itself at 44px.
      className={cn(PRESSABLE_CHIP, 'disabled:text-muted-foreground', className)}
    />
  );
}
