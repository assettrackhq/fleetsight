// The account menu the sidebar carries, and the slim bar a phone gets instead of the sidebar:
// menu button and brand, with everything else in the drawer.

import * as PopoverPrimitive from '@radix-ui/react-popover';
import { useState } from 'react';
import type { Me } from '@/api';
import { useBrand } from '@/app/brand';
import type { NavItem } from '@/app/nav';
import { ChevronUp, LifeBuoy, LogOut, Menu } from '@/components/icons';
import { Link } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Brand } from './Brand';

export function UserMenu({
  me,
  account,
  onSignOut,
  compact = false,
}: {
  me: Me;
  /** The menu's link to the person's own page, where the app has one. */
  account?: NavItem;
  onSignOut: () => void;
  /** The collapsed rail: the avatar alone. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const brand = useBrand();
  const help = brand?.supportUrl || (brand?.supportEmail ? `mailto:${brand.supportEmail}` : '');
  const item =
    'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-body outline-none hover:bg-muted/60 focus-visible:bg-muted/60';
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        title={compact ? me.email : undefined}
        aria-label={compact ? me.name || me.email : undefined}
        className={cn(
          'flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-body transition-colors hover:bg-border/60',
          compact && 'justify-center',
        )}
      >
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-caption font-semibold text-accent-foreground">
          {(me.name || me.email).slice(0, 1).toUpperCase()}
        </span>
        {compact ? null : (
          <>
            <span className="min-w-0 flex-1 truncate text-left font-medium">{me.email}</span>
            <ChevronUp className="size-3.5 text-muted-foreground" />
          </>
        )}
      </PopoverPrimitive.Trigger>
      {/* In a portal: the sidebar clips what overflows it, and the rail is narrower than this menu. */}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 w-60 rounded-lg border border-border bg-card p-1 shadow-pop"
        >
          <div className="px-2.5 py-2">
            <p className="truncate text-body font-medium">{me.name || me.email}</p>
            {me.name ? (
              <p className="truncate text-label text-muted-foreground">{me.email}</p>
            ) : null}
          </div>
          <div className="my-1 h-px bg-border" />
          {account ? (
            <Link to={account.to} onClick={() => setOpen(false)} className={item}>
              <account.icon className="size-4 text-muted-foreground" /> {account.label}
            </Link>
          ) : null}
          {help ? (
            <a
              href={help}
              target={brand?.supportUrl ? '_blank' : undefined}
              rel="noreferrer"
              className={item}
            >
              <LifeBuoy className="size-4 text-muted-foreground" /> {m.shell_menu_support()}
            </a>
          ) : null}
          <button type="button" onClick={onSignOut} className={item}>
            <LogOut className="size-4 text-muted-foreground" /> {m.shell_menu_sign_out()}
          </button>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/** Phones only: the sidebar is a drawer there, and this bar is what opens it. */
export function TopBar({ installName, onMenu }: { installName: string; onMenu: () => void }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 bg-card px-3 lg:hidden">
      <Button variant="ghost" size="icon" onClick={onMenu} aria-label={m.shell_tip_open_menu()}>
        <Menu className="size-4" />
      </Button>
      <Brand name={installName} />
    </header>
  );
}
