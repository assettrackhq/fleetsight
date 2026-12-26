// The only button in the app; variants map to the reference design's pill, outline and ghost styles.
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { X } from '@/components/icons';
import { FILL, FILL_DISABLED } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

type Variant = 'primary' | 'outline' | 'ghost' | 'danger' | 'accent';
type Size = 'sm' | 'md' | 'icon';

// A disabled button drops its fill for a flat tint rather than fading: a faded label falls under
// 3:1, this one keeps muted-foreground on the tint and still reads as switched off.
const DISABLED = 'disabled:pointer-events-none disabled:text-muted-foreground';
const DISABLED_FILL = `${FILL_DISABLED} disabled:text-muted-foreground`;

const VARIANT: Record<Variant, string> = {
  primary: `bg-primary text-primary-foreground hover:opacity-90 ${DISABLED_FILL}`,
  outline: `${FILL} ${FILL_DISABLED} text-foreground`,
  ghost: 'text-muted-foreground hover:bg-muted hover:text-foreground',
  danger: `bg-danger text-danger-foreground hover:opacity-90 ${DISABLED_FILL}`,
  accent: `bg-accent text-accent-foreground hover:opacity-90 ${DISABLED_FILL}`,
};

const SIZE: Record<Size, string> = {
  // One control height across the console (32px, 13px text), so a button, a field and a
  // dropdown side by side line up. sm is for tight rows like a card header. On a touch screen
  // every control grows to 44px, the size a finger hits (WCAG 2.5.5, Apple, Material).
  sm: 'h-control-sm px-2.5 text-label gap-1.5 pointer-coarse:h-11',
  md: 'h-control px-3 text-body gap-1.5 pointer-coarse:h-11',
  icon: 'size-control justify-center pointer-coarse:size-11',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export const buttonStyles = (variant: Variant = 'outline', size: Size = 'md', className?: string) =>
  cn(
    'inline-flex items-center rounded-md font-medium whitespace-nowrap transition-colors select-none',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    DISABLED,
    VARIANT[variant],
    SIZE[size],
    className,
  );

export function Button({
  variant = 'outline',
  size = 'md',
  icon,
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button type="button" className={buttonStyles(variant, size, className)} {...props}>
      {icon}
      {children}
    </button>
  );
}

/** The ✕ that closes a panel, a dialog or a tile, named for a screen reader and on hover. */
export function CloseButton({
  onClose,
  small = false,
  className,
}: {
  onClose: () => void;
  small?: boolean;
  className?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onClose}
      aria-label={m.common_button_close()}
      title={m.common_button_close()}
      className={className}
    >
      <X className={small ? 'size-3.5' : 'size-4'} />
    </Button>
  );
}
