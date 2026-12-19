import * as PopoverPrimitive from '@radix-ui/react-popover';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useLayer } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';

/** Opens beside the rail on hover and stays while the pointer is in it. */
function Flyout({
  trigger,
  children,
  width = 'min-w-44',
}: {
  trigger: ReactNode;
  children: ReactNode;
  width?: string;
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const show = () => {
    window.clearTimeout(timer.current);
    setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), 150);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Anchor asChild>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a hover zone around a link or icon that is itself focusable */}
        <div onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
          {trigger}
        </div>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal container={layer}>
        <PopoverPrimitive.Content
          side="right"
          align="start"
          sideOffset={10}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onMouseEnter={show}
          onMouseLeave={hide}
          onFocus={show}
          onBlur={hide}
          className={cn(
            'z-50 rounded-lg border border-border bg-card p-1 shadow-card outline-none',
            width,
          )}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export { Flyout };
