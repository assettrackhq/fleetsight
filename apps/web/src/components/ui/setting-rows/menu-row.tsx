// A settings row that opens a menu: the value is a compact select button at the right, and the
// menu hangs under that button; a row that opens an editor keeps the whole-row trigger.

import * as Popover from '@radix-ui/react-popover';
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useRef,
  useState,
} from 'react';
import { ChevronDown, ChevronRight } from '@/components/icons';
import { POPUP_HEIGHT, useLayer } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';
import { buttonStyles } from '../button';
import { popupKeyDown } from './popup-keys';
import { CONTROL_W, Head, type Icon, useRowClass } from './row';

const POPUP =
  'z-50 min-w-56 overflow-y-auto rounded-md border border-border bg-card p-1 shadow-pop';
const SELECT_POPUP = cn(POPUP, POPUP_HEIGHT, 'max-w-[min(24rem,calc(100vw-1rem))]');
const EDITOR_POPUP = cn(POPUP, POPUP_HEIGHT);

const TRIGGER = '[data-row-trigger]';

/** A row that opens `children`, handed a way to close it. */
export function MenuRow({
  icon,
  label,
  value,
  children,
  disabled,
  className,
  look = 'select',
}: {
  icon: Icon;
  label: string;
  value: ReactNode;
  children: (close: () => void) => ReactNode;
  disabled?: boolean;
  className?: string;
  /** `editor` keeps the whole-row trigger and the right chevron of a row that opens a panel. */
  look?: 'select' | 'editor';
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(false);
  const wasOpen = useRef(false);
  const row = useRowClass(!disabled);
  // Closed for good, not hidden: it must not come back when the row is enabled again.
  if (disabled && open) setOpen(false);
  const opened = (target: EventTarget) =>
    target instanceof Element && target.closest(TRIGGER) !== null;
  const onPointerDown = (e: PointerEvent<HTMLFieldSetElement>) => {
    if (disabled || opened(e.target)) return;
    wasOpen.current = open;
  };
  const onClick = (e: MouseEvent<HTMLFieldSetElement>) => {
    if (disabled || opened(e.target)) return;
    if (wasOpen.current) {
      wasOpen.current = false;
      return;
    }
    setOpen(true);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLFieldSetElement>) => {
    if (disabled || e.target !== e.currentTarget || e.repeat) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    setOpen(true);
  };
  const named =
    typeof value === 'string' || typeof value === 'number' ? `${label}: ${value}` : label;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {look === 'editor' ? (
        <Popover.Trigger
          disabled={disabled}
          className={cn(row, 'data-[state=open]:bg-muted disabled:opacity-50')}
        >
          <Head icon={icon} label={label} />
          <span className={cn(CONTROL_W, 'ml-auto flex items-center justify-end gap-2')}>
            <span className="min-w-0 truncate text-muted-foreground">{value}</span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          </span>
        </Popover.Trigger>
      ) : (
        // The row is a larger pointer target; the select button inside is the popover's trigger.
        <fieldset
          className={cn(
            row,
            'min-w-0 cursor-pointer',
            open && 'bg-muted',
            disabled && 'cursor-not-allowed opacity-50',
          )}
          aria-label={label}
          tabIndex={disabled ? undefined : 0}
          onPointerDown={onPointerDown}
          onClick={onClick}
          onKeyDown={onKeyDown}
        >
          <Head icon={icon} label={label} />
          <Popover.Trigger asChild>
            <button
              type="button"
              data-row-trigger=""
              aria-label={named}
              disabled={disabled}
              className={cn(
                buttonStyles('outline', 'sm'),
                'ml-auto h-control-sm min-w-0 max-w-[min(16rem,60%)] shrink cursor-pointer',
              )}
            >
              <span className="min-w-0 truncate">{value}</span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </Popover.Trigger>
        </fieldset>
      )}
      <Popover.Portal container={layer}>
        {look === 'editor' ? (
          <Popover.Content
            align="start"
            sideOffset={4}
            collisionPadding={8}
            className={cn(EDITOR_POPUP, className)}
          >
            {children(() => setOpen(false))}
          </Popover.Content>
        ) : (
          <Popover.Content
            align="end"
            sideOffset={6}
            collisionPadding={8}
            onKeyDown={popupKeyDown}
            className={cn(SELECT_POPUP, className)}
          >
            {children(() => setOpen(false))}
          </Popover.Content>
        )}
      </Popover.Portal>
    </Popover.Root>
  );
}
