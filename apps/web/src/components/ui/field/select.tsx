import * as PopoverPrimitive from '@radix-ui/react-popover';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { Check as CheckIcon, ChevronDown } from '@/components/icons';
import { cn } from '@/lib/cn';
import { base, type Change, POPUP, useLayer } from './shared.js';

/** Radix forbids "" as an item value, and "" is how every filter here says "all". */
const NONE = '__none__';

/**
 * Our dropdown, not the platform's: one look in both themes and on every OS. Callers still write
 * <option> children and read `e.currentTarget.value`, so the swap touched none of them.
 */
export function Select({
  value,
  onChange,
  disabled,
  className,
  children,
  'aria-label': ariaLabel,
}: {
  value?: string;
  onChange?: (event: Change) => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
  'aria-label'?: string;
}) {
  const { anchor, layer } = useLayer();
  const options = optionsOf(children);
  return (
    <SelectPrimitive.Root
      value={value === undefined ? undefined : value || NONE}
      onValueChange={(next) => onChange?.({ currentTarget: { value: next === NONE ? '' : next } })}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        ref={anchor}
        aria-label={ariaLabel}
        className={cn(
          base,
          'inline-flex cursor-pointer items-center justify-between gap-2 text-left whitespace-nowrap data-[placeholder]:text-muted-foreground',
          className,
        )}
      >
        <span className="truncate">
          <SelectPrimitive.Value />
        </span>
        <SelectPrimitive.Icon className="flex shrink-0">
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal container={layer}>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className={cn(
            POPUP,
            'max-h-[var(--radix-select-content-available-height)] min-w-[var(--radix-select-trigger-width)] overflow-hidden p-1',
          )}
        >
          <SelectPrimitive.Viewport>
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value || NONE}
                value={option.value || NONE}
                disabled={option.disabled}
                // The picked one is marked as in every list of the console: a tick in the accent at
                // the end of the row, where it pushes no label along.
                className="relative flex cursor-pointer items-center gap-2 rounded-md px-3 min-h-row py-1.5 text-body outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted"
              >
                <span className="flex-1 truncate">
                  <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                </span>
                <SelectPrimitive.ItemIndicator className="flex shrink-0">
                  <CheckIcon className="size-3.5 text-accent" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

/**
 * Several of a list, in the same trigger and rows as Select. Picks come back in the options'
 * order, not the order clicked. `clearLabel` adds a first row that empties the pick, for lists
 * where nothing picked means everything.
 */
export function MultiSelect({
  label,
  summary,
  options,
  value,
  onChange,
  clearLabel,
  className,
}: {
  label: string;
  summary: string;
  options: { value: string; label: ReactNode }[];
  value: string[];
  onChange: (next: string[]) => void;
  clearLabel?: string;
  className?: string;
}) {
  const { anchor, layer } = useLayer();
  const on = new Set(value);
  const toggle = (key: string) => {
    if (on.has(key)) on.delete(key);
    else on.add(key);
    onChange(options.filter((o) => on.has(o.value)).map((o) => o.value));
  };
  const row =
    'flex min-h-row w-full cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 text-left text-body outline-none select-none hover:bg-muted focus-visible:bg-muted';
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger
        ref={anchor}
        className={cn(
          base,
          'inline-flex w-auto cursor-pointer items-center gap-1.5 whitespace-nowrap',
          className,
        )}
      >
        {label}
        <span className="text-muted-foreground">{summary}</span>
        <ChevronDown className="ml-1 size-3.5 shrink-0 text-muted-foreground" />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal container={layer}>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          className={cn(POPUP, 'max-h-72 min-w-48 overflow-y-auto p-1')}
        >
          {clearLabel ? (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={value.length === 0}
              onClick={() => onChange([])}
              className={row}
            >
              <span className="flex-1 truncate">{clearLabel}</span>
              {value.length === 0 ? <CheckIcon className="size-3.5 shrink-0 text-accent" /> : null}
            </button>
          ) : null}
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="menuitemcheckbox"
              aria-checked={on.has(option.value)}
              onClick={() => toggle(option.value)}
              className={row}
            >
              <span className="flex-1 truncate">{option.label}</span>
              {on.has(option.value) ? (
                <CheckIcon className="size-3.5 shrink-0 text-accent" />
              ) : null}
            </button>
          ))}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/** The <option> children a caller wrote, fragments and arrays flattened, read back as data. */
function optionsOf(children: ReactNode) {
  const out: { value: string; label: ReactNode; disabled?: boolean }[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: unknown; children?: ReactNode; disabled?: boolean }>(child))
      return;
    if (child.type === Fragment) {
      out.push(...optionsOf(child.props.children));
      return;
    }
    if (child.type !== 'option') return;
    out.push({
      value: String(child.props.value ?? ''),
      label: child.props.children,
      disabled: child.props.disabled,
    });
  });
  return out;
}
