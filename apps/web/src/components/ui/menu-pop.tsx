// A menu that opens from its button and may step through levels: a popup beside the button, and on
// a phone a sheet along the bottom edge. Both hold the same rows and the same way back.
import * as Popover from '@radix-ui/react-popover';
import { type ReactNode, type RefObject, useEffect, useRef } from 'react';
import { ArrowLeft } from '@/components/icons';
import { POPUP, POPUP_HEIGHT, useLayer } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';
import { usePhone } from '@/lib/usePhone';
import { m } from '@/paraglide/messages.js';
import { Button } from './button';
import { Modal } from './modal';

export function MenuPop({
  open,
  onOpen,
  title,
  onBack,
  trigger,
  triggerRef,
  children,
}: {
  open: boolean;
  onOpen: (open: boolean) => void;
  /** What the level on show is called; a popup prints it only beside its way back. */
  title: string;
  /** Up one level; absent on the first. */
  onBack?: () => void;
  /** The button that opens it. */
  trigger: ReactNode;
  /** The button again, for what gives focus back to it. */
  triggerRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  const layer = useLayer();
  const phone = usePhone();
  const body = useRef<HTMLDivElement>(null);
  const level = useRef(title);
  // Another level replaces the row that was pressed, and focus with it: it goes to the new rows.
  useEffect(() => {
    if (open && level.current !== title) body.current?.focus();
    level.current = title;
  }, [open, title]);
  const rows = (
    // biome-ignore lint/a11y/useSemanticElements: a level of a menu is not a set of form fields
    <div
      ref={body}
      role="group"
      aria-label={title}
      tabIndex={-1}
      className="outline-none pointer-coarse:[&_:is(a,button,label)]:min-h-11"
    >
      {children}
    </div>
  );
  return (
    <Popover.Root open={open && !phone} onOpenChange={onOpen}>
      <Popover.Trigger asChild ref={triggerRef}>
        {trigger}
      </Popover.Trigger>
      {phone ? (
        <Modal
          sheet
          open={open}
          title={title}
          onBack={onBack}
          onClose={() => {
            onOpen(false);
            // After the dialog has left, since the page behind it takes no focus until then.
            requestAnimationFrame(() => triggerRef.current?.focus());
          }}
        >
          {rows}
        </Modal>
      ) : (
        <Popover.Portal container={layer}>
          <Popover.Content
            align="end"
            sideOffset={4}
            collisionPadding={8}
            aria-label={title}
            // Escape closes the menu alone, not the pane under it.
            onEscapeKeyDown={(e) => e.stopPropagation()}
            className={cn(POPUP, POPUP_HEIGHT, 'flex w-64 flex-col')}
          >
            {onBack ? (
              <div className="flex shrink-0 items-center gap-1 border-b border-border p-1">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={onBack}
                  aria-label={m.common_button_back()}
                  title={m.common_button_back()}
                >
                  <ArrowLeft className="size-4" />
                </Button>
                <span className="truncate text-body font-medium">{title}</span>
              </div>
            ) : null}
            <div className="min-h-0 overflow-y-auto p-1">{rows}</div>
          </Popover.Content>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}
