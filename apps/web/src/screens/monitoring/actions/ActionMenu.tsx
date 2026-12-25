// The ⚡: a menu of entries, each opening a level of its own. What the entries are is the caller's,
// so a unit's line and a group's head wear the same button. With no entry there is no button.
import { type ReactNode, type RefObject, useState } from 'react';
import { ChevronRight, type Icon, Zap } from '@/components/icons';
import { MENU_ROW } from '@/components/ui/menu';
import { MenuPop } from '@/components/ui/menu-pop';
import { cn } from '@/lib/cn';
import { LINE_TARGET } from '../target';

export type ActionEntry = {
  key: string;
  label: string;
  icon: Icon;
  /** The entry's own level; `close` shuts the whole menu. */
  body: (close: () => void) => ReactNode;
};

export function ActionMenu({
  label,
  entries,
  triggerRef,
}: {
  /** Whose actions they are, which names the button and the menu. */
  label: string;
  entries: ActionEntry[];
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  if (entries.length === 0) return null;
  const level = entries.find((entry) => entry.key === at);
  const show = (on: boolean) => {
    setAt(null);
    setOpen(on);
  };
  return (
    <MenuPop
      open={open}
      onOpen={show}
      title={level?.label ?? label}
      onBack={level ? () => setAt(null) : undefined}
      triggerRef={triggerRef}
      trigger={
        <button
          type="button"
          aria-label={label}
          title={label}
          className={cn(
            LINE_TARGET,
            'w-6 justify-center text-muted-foreground hover:text-foreground pointer-coarse:-mr-2 pointer-coarse:w-11',
          )}
        >
          <Zap className="size-4" />
        </button>
      }
    >
      {level
        ? level.body(() => show(false))
        : entries.map((entry) => (
            <button
              key={entry.key}
              type="button"
              className={MENU_ROW}
              onClick={() => setAt(entry.key)}
            >
              <entry.icon className="text-muted-foreground" />
              <span className="flex-1">{entry.label}</span>
              <ChevronRight className="text-muted-foreground" />
            </button>
          ))}
    </MenuPop>
  );
}
