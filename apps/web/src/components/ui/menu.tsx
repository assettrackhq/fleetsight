// The "more" button: actions a pane needs now and then, kept out of its main row.
import * as Popover from '@radix-ui/react-popover';
import { type ComponentProps, Fragment, type ReactNode, useState } from 'react';
import { Copy, Ellipsis, Sliders, Trash2 } from '@/components/icons';
import { POPUP, POPUP_HEIGHT, useLayer } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Button } from './button';
import { Check } from './field';

/** One row of a menu, for a popover that lists more than MoreMenu's items can carry. */
export const MENU_ROW =
  'flex min-h-row w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-body hover:bg-muted disabled:text-muted-foreground [&_svg]:size-4';

/** A menu row that turns something on or off: the whole row is the checkbox's label. */
export function MenuCheck(props: ComponentProps<typeof Check>) {
  return (
    <div
      className={cn(
        MENU_ROW,
        'p-0 [&>label]:flex-1 [&>label]:gap-2.5 [&>label]:px-2.5 [&>label]:py-2',
      )}
    >
      <Check {...props} />
    </div>
  );
}

export type MenuItem = {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Captions a run of rows, as `Options` does: Types over the types, Presets over the presets. */
  group?: string;
};

export const duplicateItem = (onSelect: () => void): MenuItem => ({
  label: m.common_button_duplicate(),
  icon: <Copy />,
  onSelect,
});

/** Delete or Remove: the row that drops the thing the menu belongs to. */
export const deleteItem = (onSelect: () => void, label = m.common_button_delete()): MenuItem => ({
  label,
  icon: <Trash2 />,
  onSelect,
  danger: true,
});

export type MenuCheckRow = {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
};

export function MoreMenu({
  items,
  checks,
  label = m.kit_tip_more(),
  trigger,
  defaultOpen = false,
}: {
  items: MenuItem[];
  /** Rows that turn something on or off; they keep the menu open as they change. */
  checks?: MenuCheckRow[];
  label?: string;
  /** A button of its own in place of the ⋯, such as "New dashboard". */
  trigger?: ReactNode;
  /** Open once on mount, for a menu that is the next step of the action that made it. */
  defaultOpen?: boolean;
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(defaultOpen);
  if (items.length === 0 && !checks?.length) return null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        {trigger ?? (
          <Button variant="ghost" size="icon" aria-label={label} title={label}>
            <Ellipsis className="size-4" />
          </Button>
        )}
      </Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          align="start"
          aria-label={label}
          sideOffset={4}
          collisionPadding={8}
          className={cn(POPUP, POPUP_HEIGHT, 'w-48 overflow-y-auto p-1')}
        >
          <MenuRows items={items} onPicked={() => setOpen(false)} />
          {checks?.length ? (
            <div className={cn('mt-1 pt-1', items.length > 0 && 'border-t border-border')}>
              {checks.map((one) => (
                <MenuCheck
                  key={one.label}
                  checked={one.checked}
                  onChange={one.onChange}
                  label={one.label}
                />
              ))}
            </div>
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The rows of a menu: a pick closes it, then does what the row says. */
function MenuRows({ items, onPicked }: { items: MenuItem[]; onPicked: () => void }) {
  return items.map((item, i) => (
    <Fragment key={item.label}>
      {item.group && item.group !== items[i - 1]?.group ? (
        <h3 className="px-2.5 pt-2 pb-1 text-label text-muted-foreground">{item.group}</h3>
      ) : null}
      <button
        type="button"
        disabled={item.disabled}
        onClick={() => {
          onPicked();
          item.onSelect();
        }}
        className={cn(MENU_ROW, item.danger ? 'text-danger' : '[&_svg]:text-muted-foreground')}
      >
        {item.icon}
        {item.label}
      </button>
    </Fragment>
  ));
}

/** The ⚙ at the end of a page's toolbar: making another of what the page shows, and what to do with the open one. */
export function GearMenu({ items }: { items: MenuItem[] }) {
  return (
    <MoreMenu
      items={items}
      label={m.common_term_settings()}
      trigger={
        <Button
          variant="outline"
          size="icon"
          aria-label={m.common_term_settings()}
          title={m.common_term_settings()}
        >
          <Sliders className="size-4" />
        </Button>
      }
    />
  );
}
