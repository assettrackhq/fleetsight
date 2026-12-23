// What an event's card shows under its chips, and in what order: the person's choice, the same for
// every event, kept in this browser and changed from the card's ⋯.

import * as Popover from '@radix-ui/react-popover';
import { type ReactNode, useState } from 'react';
import { moveTo } from '@/components/domain/arrange';
import { ArrowDown, ArrowUp, Ellipsis } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useLayer } from '@/components/ui/field/shared';
import { MENU_ROW, MenuCheck, type MenuItem } from '@/components/ui/menu';
import { cn } from '@/lib/cn';
import { type Shown as ShownOf, shownCodec, usePersisted } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';

const SECTIONS = ['video', 'sensors', 'activity'] as const;
type Section = (typeof SECTIONS)[number];
export type Shown = ShownOf<Section>;

export const sectionsCodec = shownCodec(SECTIONS);

export const useEventSections = () => usePersisted('fs.event.sections', '', sectionsCodec);

const NAME: Record<Section, string> = {
  video: m.common_term_video(),
  sensors: m.common_term_sensors(),
  activity: m.common_term_activity(),
};

/** The card's ⋯: its own actions first, then every section with a check and a move up or down. */
export function SectionsMenu({
  sections,
  onChange,
  items = [],
}: {
  sections: Shown;
  onChange: (next: Shown) => void;
  items?: MenuItem[];
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(false);
  // A ghost button looks the same disabled, so an arrow with nowhere to go is not drawn at all.
  const arrow = 'size-control-sm pointer-coarse:size-11 disabled:invisible';
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label={m.kit_tip_more()} title={m.kit_tip_more()}>
          <Ellipsis className="size-4" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 w-56 rounded-md border border-border bg-card p-1 shadow-pop"
        >
          {items.map((item) => (
            <button
              type="button"
              key={item.label}
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={cn(MENU_ROW, '[&_svg]:text-muted-foreground')}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
          {items.length > 0 ? <div className="-mx-1 my-1 h-px bg-border" /> : null}
          <p className="px-2.5 pt-1.5 pb-1 text-label text-muted-foreground">
            {m.events_menu_sections()}
          </p>
          {sections.map((s, i) => (
            <div key={s.key} className="flex items-center gap-0.5 pr-0.5">
              <div className="min-w-0 flex-1">
                <MenuCheck
                  label={NAME[s.key]}
                  checked={s.on}
                  onChange={(on) =>
                    onChange(sections.map((one) => (one === s ? { ...s, on } : one)))
                  }
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                className={arrow}
                disabled={i === 0}
                aria-label={m.common_tip_move_up({ name: NAME[s.key] })}
                title={m.common_tip_move_up({ name: NAME[s.key] })}
                onClick={() => onChange(moveTo(sections, i, i - 1))}
              >
                <ArrowUp className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className={arrow}
                disabled={i === sections.length - 1}
                aria-label={m.common_tip_move_down({ name: NAME[s.key] })}
                title={m.common_tip_move_down({ name: NAME[s.key] })}
                onClick={() => onChange(moveTo(sections, i, i + 1))}
              >
                <ArrowDown className="size-3.5" />
              </Button>
            </div>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The head, then the shown sections in their order, one column at every width. */
export function SectionLayout({
  head,
  sections,
}: {
  head: ReactNode;
  sections: { key: Section; node: ReactNode }[];
}) {
  return (
    <div className="space-y-4">
      {head}
      {sections.map((s) => (
        <section key={s.key} aria-label={NAME[s.key]} className="min-w-0">
          {s.node}
        </section>
      ))}
    </div>
  );
}
