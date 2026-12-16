// The two rows the Brand screen needs that no other page does: an image to upload and a colour to
// pick. Both hand the screen a value it saves as it is; the server says whether it is too big.

import { contrast, isHexColour } from '@fleetsight/contract';
import { useId, useState } from 'react';
import { Upload, X } from '@/components/icons';
import { buttonStyles } from '@/components/ui/button';
import { Head, type Icon, useRowClass } from '@/components/ui/setting-rows/base';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/svg+xml';

/// Below this a label on the colour, or the colour on the page, fails WCAG AA for body text.
const READABLE = 4.5;

export const readImage = (file: File) =>
  new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => failed(reader.error);
    reader.readAsDataURL(file);
  });

/** An uploaded image, shown on a tile of the surface it is drawn on. */
export function ImageRow({
  icon,
  label,
  value,
  onChange,
  dark = false,
  disabled,
}: {
  icon: Icon;
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  /** The image is for the dark theme, so it is shown on a dark tile. */
  dark?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className={cn(useRowClass(), 'hover:bg-transparent')}>
      <Head icon={icon} label={label} />
      <span className="ml-auto flex items-center gap-1.5">
        {value ? (
          <span
            className={cn(
              'grid h-7 min-w-7 place-items-center rounded-md border border-border px-1',
              dark ? 'bg-neutral-900' : 'bg-white',
            )}
          >
            <img src={value} alt="" className="max-h-5 max-w-28 object-contain" />
          </span>
        ) : (
          <span className="text-muted-foreground">{m.common_text_not_set()}</span>
        )}
        <label
          htmlFor={id}
          className={cn(
            buttonStyles('ghost', 'sm'),
            disabled ? 'pointer-events-none opacity-50' : 'cursor-pointer',
          )}
        >
          <Upload className="size-3.5" /> {m.settings_button_upload()}
        </label>
        <input
          id={id}
          type="file"
          accept={IMAGE_TYPES}
          className="sr-only"
          disabled={disabled}
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) onChange(await readImage(file));
          }}
        />
        {value && !disabled ? (
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label={m.common_tip_remove({ label })}
            title={m.common_tip_remove({ label })}
            className={buttonStyles('ghost', 'sm')}
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </span>
    </div>
  );
}

/** A colour picked or typed as #rrggbb, with a word when white or black text will not read on it. */
export function ColourRow({
  icon,
  label,
  value,
  onChange,
  fallback,
  unset = '#2563eb',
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
  const ink = value ? Math.max(contrast(value, '#ffffff'), contrast(value, '#111111')) : null;
  const keep = (next: string) => {
    setTyped(null);
    const hex = next.trim().toLowerCase();
    if (hex === '') onChange(null);
    else if (isHexColour(hex) && hex !== value) onChange(hex);
  };
  return (
    <div className={cn(useRowClass(), 'hover:bg-transparent')}>
      <Head icon={icon} label={label} />
      <span className="ml-auto flex items-center gap-1.5">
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
          className="size-6 cursor-pointer rounded-md border border-border bg-transparent p-0 disabled:cursor-not-allowed swatch-input"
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
          className="h-7 w-28 rounded-md border border-input bg-card px-2 font-mono text-label placeholder:font-sans outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
        />
      </span>
    </div>
  );
}
