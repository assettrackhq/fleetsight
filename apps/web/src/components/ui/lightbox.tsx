// A picture over the page, in this tab: a click anywhere but the picture, or Escape, closes it.
import { useEffect, useId, useRef } from 'react';
import { X } from '@/components/icons';
import { m } from '@/paraglide/messages.js';

export function Lightbox({
  src,
  alt,
  onClose,
}: {
  /** The picture to show; null keeps it closed. */
  src: string | null;
  alt: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const altId = useId();
  useEffect(() => {
    const node = ref.current;
    if (node && src && !node.open) node.showModal();
  }, [src]);
  if (!src) return null;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it through onCancel below
    <dialog
      ref={ref}
      aria-labelledby={altId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 m-0 grid size-full max-h-none max-w-none place-items-center bg-media-scrim/85 p-6 backdrop:bg-transparent"
    >
      <img
        id={altId}
        src={src}
        alt={alt}
        className="max-h-full max-w-full rounded-md object-contain"
      />
      <button
        type="button"
        onClick={onClose}
        aria-label={m.common_button_close()}
        className="absolute top-4 right-4 grid size-control pointer-coarse:size-11 place-items-center rounded-full text-media-ink/80 hover:bg-media-ink/10 hover:text-media-ink"
      >
        <X className="size-5" />
      </button>
    </dialog>
  );
}
