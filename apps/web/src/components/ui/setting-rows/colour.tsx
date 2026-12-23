// A colour picked or typed as #rrggbb; the value is handed over as it is.

import { contrast, DEFAULT_BRAND_COLOR, inkOn, isHexColour } from '@routly/contract/plain';
import { useState } from 'react';
import { FILL, FILL_DISABLED } from '@/components/ui/field/shared';
import { CONTROL_W, Head, type Icon, useRowClass } from '@/components/ui/setting-rows/base';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/// Below this a label on the colour, or the colour on the page, fails WCAG AA for body text.
const READABLE = 4.5;

/** A colour picked or typed as #rrggbb, with a word when white or black text will not read on it. */
export function ColourRow({
  icon,
  label,
  value,
  onChange,
  fallback,
  unset = DEFAULT_BRAND_COLOR,
  disabled,
}: {
  icon: Icon;
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  /** What an unset value means, said in place of the hex. */
  fallback: string;
  /** The colour the swatch shows while the value is unset. */
  unset?: string;
  disabled?: boolean;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? value ?? '';
  const ink = value ? contrast(value, inkOn(value)) : null;
  const keep = (next: string) => {
    setTyped(null);
    const hex = next.trim().toLowerCase();
    if (hex === '') onChange(null);
    else if (isHexColour(hex) && hex !== value) onChange(hex);
  };
  return (
    <div className={useRowClass(false)}>
      <Head icon={icon} label={label} />
      <span className={cn(CONTROL_W, 'ml-auto flex items-center justify-end gap-1.5')}>
        {ink !== null && ink < READABLE ? (
          <span className="text-caption text-warning">
            {m.settings_tip_contrast({ ratio: ink.toFixed(1) })}
          </span>
        ) : null}
        <input
          type="color"
          aria-label={label}
          disabled={disabled}
          value={value ?? unset}
          onChange={(e) => onChange(e.currentTarget.value)}
          className="size-6 cursor-pointer rounded-(--radius-inner) border border-border bg-transparent p-0 disabled:cursor-not-allowed swatch-input"
        />
        <input
          aria-label={label}
          disabled={disabled}
          value={shown}
          placeholder={fallback}
          spellCheck={false}
          onChange={(e) => setTyped(e.currentTarget.value)}
          onBlur={(e) => keep(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') keep(e.currentTarget.value);
          }}
          className={`h-control-sm min-w-0 flex-1 rounded-md ${FILL} ${FILL_DISABLED} px-2 font-mono text-label placeholder:font-sans outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-muted-foreground`}
        />
      </span>
    </div>
  );
}
