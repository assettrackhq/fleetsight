import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled,
  'aria-label': ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  'aria-label'?: string;
}) {
  return (
    <label
      className={cn(
        'relative flex items-start gap-3 rounded-lg px-1 py-1.5 transition-colors',
        disabled ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer hover:bg-muted/50',
      )}
    >
      <input
        type="checkbox"
        className="peer sr-only"
        aria-label={ariaLabel}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <SwitchTrack checked={checked} disabled={disabled} className="mt-0.5" />
      <span className="min-w-0">
        <span className="block text-body font-medium">{label}</span>
        {hint ? <span className="block text-label text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  );
}

/** The switch itself, for a label that holds a `peer` checkbox before it. */
export function SwitchTrack({
  checked,
  disabled,
  className,
}: {
  checked: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'flex h-4.5 w-8 shrink-0 items-center rounded-full p-0.5 transition-colors',
        'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring',
        checked ? 'bg-accent' : 'bg-muted-foreground/35',
        disabled && 'opacity-50',
        className,
      )}
    >
      <span
        className={cn(
          'size-3.5 rounded-full bg-knob shadow-sm transition-transform duration-150',
          checked && 'translate-x-3.5',
        )}
      />
    </span>
  );
}

export function Check({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        'flex items-center gap-2 text-body',
        disabled ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer',
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
        className="size-4 accent-[var(--color-accent)]"
      />
      {label}
    </label>
  );
}
