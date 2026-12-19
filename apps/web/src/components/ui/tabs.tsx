// Two ways to switch view: a segmented control for state, a sub-nav for routes.
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FILL } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';

export interface Segment<T extends string> {
  value: T;
  label: string;
  count?: number;
  icon?: ReactNode;
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
  iconsOnly = false,
}: {
  value: T;
  onChange: (next: T) => void;
  options: Segment<T>[];
  className?: string;
  /** Each option drawn as its icon alone, sharing the width evenly; the label names it. */
  iconsOnly?: boolean;
}) {
  // One highlight under the buttons, measured off the picked one, so it slides between them
  // and covers the whole button however wide a layout stretches it.
  const box = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new pick or new buttons re-measure
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const on = el.querySelector<HTMLElement>('button[aria-pressed="true"]');
      setPill(on ? { left: on.offsetLeft, width: on.offsetWidth } : null);
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [value, options.length]);
  return (
    <div
      ref={box}
      className={cn(
        `relative inline-flex h-control items-stretch overflow-hidden rounded-md ${FILL}`,
        className,
      )}
    >
      {pill ? (
        <span
          aria-hidden
          className="absolute inset-y-0 rounded-inner bg-raised shadow-card transition-[left,width] duration-200 ease-out motion-reduce:transition-none"
          style={{ left: pill.left, width: pill.width }}
        />
      ) : null}
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            type="button"
            key={option.value}
            aria-pressed={active}
            aria-label={iconsOnly ? option.label : undefined}
            title={iconsOnly ? option.label : undefined}
            onClick={() => onChange(option.value)}
            className={cn(
              'relative inline-flex h-full cursor-pointer items-center gap-1.5 rounded-inner px-2.5 text-body transition-colors duration-200',
              iconsOnly && 'flex-1 justify-center',
              'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
              active
                ? 'font-medium text-foreground'
                : 'text-muted-foreground hover:text-foreground',
              active && !pill && 'bg-raised shadow-card',
            )}
          >
            {option.icon}
            {iconsOnly ? null : option.label}
            {option.count === undefined ? null : (
              <span
                className={cn(
                  'tabular-nums rounded-md px-1 text-caption',
                  active ? 'bg-muted text-muted-foreground' : 'text-muted-foreground',
                )}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Tabs drawn as an underline under their names, for sections of one pane: comments, activity. */
export function LineTabs<T extends string>({
  value,
  onChange,
  tabs,
}: {
  value: T;
  onChange: (next: T) => void;
  tabs: { key: T; label: string; count?: number }[];
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const active = Math.max(
    0,
    tabs.findIndex((t) => t.key === value),
  );
  const move = (to: number) => {
    const tab = tabs[to];
    if (!tab) return;
    onChange(tab.key);
    buttons.current[to]?.focus();
  };
  return (
    <div role="tablist" className="flex gap-5 border-b border-border">
      {tabs.map((t, i) => (
        <button
          type="button"
          role="tab"
          key={t.key}
          ref={(el) => {
            buttons.current[i] = el;
          }}
          aria-selected={value === t.key}
          tabIndex={i === active ? 0 : -1}
          onClick={() => onChange(t.key)}
          onKeyDown={(e) => {
            // Modified arrows belong to the browser: Alt+Left is Back.
            if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            if (e.key === 'ArrowRight') move((i + 1) % tabs.length);
            else if (e.key === 'ArrowLeft') move((i - 1 + tabs.length) % tabs.length);
            else if (e.key === 'Home') move(0);
            else if (e.key === 'End') move(tabs.length - 1);
            else return;
            e.preventDefault();
          }}
          className={cn(
            '-mb-px inline-flex items-center gap-1.5 border-b-2 pb-2 text-body font-medium',
            value === t.key
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t.label}
          {t.count ? (
            <span className="tabular-nums rounded bg-muted px-1 text-caption text-muted-foreground">
              {t.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/**
 * Named screens of one page as tabs in its toolbar (dashboards, a unit's views). It takes what the
 * toolbar leaves, so many tabs scroll in place rather than push the toolbar to a row of its own.
 */
export function TabStrip({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (next: string) => void;
  options: Segment<string>[];
}) {
  const row = useRef<HTMLDivElement>(null);
  // The open tab may sit past the row's edge, a new one always does: bring it into sight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new tab moves the others too
  useEffect(() => {
    row.current
      ?.querySelector('button[aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value, options.length]);
  return (
    <div ref={row} className="flex min-w-48 flex-1 items-center gap-2">
      {options.length > 0 ? (
        <Segmented<string>
          value={value}
          onChange={onChange}
          options={options}
          className="min-w-0 overflow-x-auto whitespace-nowrap [scrollbar-width:none]"
        />
      ) : null}
    </div>
  );
}
