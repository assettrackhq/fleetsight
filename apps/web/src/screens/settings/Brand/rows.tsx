// The two rows the Brand screen needs that no other page does: an image to upload and a colour to
// pick. Both hand the screen a value it saves as it is; the server says whether it is too big.

import { BRAND_IMAGE_TYPES } from '@fleetsight/contract';
import { useId } from 'react';
import { Upload, X } from '@/components/icons';
import { buttonStyles } from '@/components/ui/button';
import { Head, type Icon, useRowClass } from '@/components/ui/setting-rows/base';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export const IMAGE_TYPES = BRAND_IMAGE_TYPES.join(',');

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
