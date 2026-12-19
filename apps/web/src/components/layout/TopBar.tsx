// The person's button and the menu it opens at the foot of the sidebar, and the slim bar a phone
// gets instead of the sidebar: menu button and brand, with everything else in the drawer.

import type { Theme } from '@fleetsight/contract';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { Me } from '@/api';
import { setAppearance, useAppearance } from '@/app/appearance';
import { useBrand } from '@/app/brand';
import {
  Check,
  ChevronRight,
  ChevronUp,
  LifeBuoy,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Sliders,
  Sun,
} from '@/components/icons';
import { Link } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { useLayer } from '@/components/ui/field/shared';
import { MENU_ROW } from '@/components/ui/menu';
import { cn } from '@/lib/cn';
import { isMac } from '@/lib/keys';
import { m } from '@/paraglide/messages.js';
import { Brand } from './Brand';

const THEME_ORDER: readonly Theme[] = ['system', 'light', 'dark'];
const THEME_GLYPH = { system: Monitor, light: Sun, dark: Moon } as const;
const THEME_NAME = {
  system: m.shell_term_theme_system,
  light: m.shell_term_theme_light,
  dark: m.shell_term_theme_dark,
} as const;

/** How long the pointer may cross the gap between the Theme row and its submenu. */
const LEAVE_MS = 150;

/** Whether an outside event belongs to the theme submenu, which is portaled beside the menu. */
const inThemeMenu = (target: EventTarget | null) =>
  target instanceof Element && target.closest('[data-user-theme-menu]') !== null;

export function UserMenu({
  me,
  settings,
  onSignOut,
  compact = false,
}: {
  me: Me;
  /** Where Settings opens, where this app has a settings modal at all. */
  settings?: string;
  onSignOut: () => void;
  /** The collapsed rail: the avatar alone. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const themeFocused = useRef(false);
  const themeTimer = useRef<number | undefined>(undefined);
  const firstTheme = useRef<HTMLButtonElement>(null);
  const brand = useBrand();
  const location = useLocation();
  const { theme } = useAppearance();
  const layer = useLayer();
  const name = me.name || me.email;
  const help = brand?.supportUrl || (brand?.supportEmail ? `mailto:${brand.supportEmail}` : '');
  const ThemeGlyph = THEME_GLYPH[theme];

  useEffect(() => () => window.clearTimeout(themeTimer.current), []);

  function cancelThemeClose() {
    window.clearTimeout(themeTimer.current);
  }

  function closeThemeSoon() {
    cancelThemeClose();
    themeTimer.current = window.setTimeout(() => setThemeOpen(false), LEAVE_MS);
  }

  function setMenuOpen(next: boolean) {
    setOpen(next);
    if (next) return;
    cancelThemeClose();
    setThemeOpen(false);
    themeFocused.current = false;
  }

  function openTheme(focus: boolean) {
    cancelThemeClose();
    themeFocused.current = focus;
    setThemeOpen(true);
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setMenuOpen}>
      <PopoverPrimitive.Trigger
        title={compact ? name : undefined}
        aria-label={compact ? name : undefined}
        className={cn(
          'flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-body transition-colors hover:bg-border/60',
          compact && 'justify-center',
        )}
      >
        <span
          aria-hidden="true"
          className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-caption font-semibold text-accent-foreground"
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
        {compact ? null : (
          <>
            <span className="min-w-0 flex-1 truncate text-left font-medium">{name}</span>
            <ChevronUp className="size-3.5 text-muted-foreground" />
          </>
        )}
      </PopoverPrimitive.Trigger>
      {/* In a portal: the sidebar clips what overflows it, and the rail is narrower than this menu. */}
      <PopoverPrimitive.Portal container={layer}>
        <PopoverPrimitive.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onPointerDownOutside={(event) => {
            if (inThemeMenu(event.target)) event.preventDefault();
          }}
          onFocusOutside={(event) => {
            if (inThemeMenu(event.target)) event.preventDefault();
          }}
          className="z-50 w-64 rounded-lg border border-border bg-card p-1 shadow-pop"
        >
          <div className="px-2.5 py-2">
            <p className="truncate text-body font-medium">{name}</p>
            {me.name ? (
              <p className="truncate text-label text-muted-foreground">{me.email}</p>
            ) : null}
          </div>
          <div className="my-1 h-px bg-border" />
          {settings ? (
            <Link
              to={settings}
              state={{ backgroundLocation: location }}
              onClick={() => setMenuOpen(false)}
              className={MENU_ROW}
            >
              <Sliders className="text-muted-foreground" />
              <span className="flex-1 truncate">{m.common_term_settings()}</span>
              <kbd className="font-sans text-caption text-muted-foreground">
                {isMac()
                  ? m.shell_text_shortcut_settings_mac()
                  : m.shell_text_shortcut_settings_other()}
              </kbd>
            </Link>
          ) : null}
          <PopoverPrimitive.Root
            open={themeOpen}
            onOpenChange={(next) => {
              setThemeOpen(next);
              if (!next) themeFocused.current = false;
            }}
          >
            <PopoverPrimitive.Trigger asChild>
              <button
                type="button"
                data-user-theme-trigger=""
                onMouseEnter={() => openTheme(false)}
                onMouseLeave={closeThemeSoon}
                onClick={(event) => {
                  event.preventDefault();
                  if (themeOpen) firstTheme.current?.focus();
                  else openTheme(true);
                }}
                className={cn(MENU_ROW, 'data-[state=open]:bg-muted')}
              >
                <ThemeGlyph className="text-muted-foreground" />
                <span className="flex-1 truncate">{m.shell_menu_theme()}</span>
                <span className="truncate text-caption text-muted-foreground">
                  {THEME_NAME[theme]()}
                </span>
                <ChevronRight className="text-muted-foreground" />
              </button>
            </PopoverPrimitive.Trigger>
            <PopoverPrimitive.Portal container={layer}>
              <PopoverPrimitive.Content
                data-user-theme-menu=""
                side="right"
                align="start"
                sideOffset={6}
                collisionPadding={8}
                onOpenAutoFocus={(event) => {
                  event.preventDefault();
                  if (themeFocused.current) firstTheme.current?.focus();
                  themeFocused.current = false;
                }}
                onMouseEnter={cancelThemeClose}
                onMouseLeave={closeThemeSoon}
                onPointerDownOutside={(event) => {
                  if (
                    event.target instanceof Element &&
                    event.target.closest('[data-user-theme-trigger]')
                  )
                    event.preventDefault();
                }}
                className="z-50 w-40 rounded-lg border border-border bg-card p-1 shadow-pop"
              >
                {THEME_ORDER.map((value, i) => {
                  const Glyph = THEME_GLYPH[value];
                  const active = value === theme;
                  return (
                    <button
                      key={value}
                      ref={i === 0 ? firstTheme : undefined}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setAppearance({ theme: value });
                        setThemeOpen(false);
                      }}
                      className={MENU_ROW}
                    >
                      <Glyph className="text-muted-foreground" />
                      <span className="flex-1 truncate">{THEME_NAME[value]()}</span>
                      {active ? <Check className="text-accent" /> : null}
                    </button>
                  );
                })}
              </PopoverPrimitive.Content>
            </PopoverPrimitive.Portal>
          </PopoverPrimitive.Root>
          {help ? (
            <a
              href={help}
              target={brand?.supportUrl ? '_blank' : undefined}
              rel="noreferrer"
              onClick={() => setMenuOpen(false)}
              className={MENU_ROW}
            >
              <LifeBuoy className="text-muted-foreground" />
              <span className="flex-1 truncate">{m.shell_menu_support()}</span>
            </a>
          ) : null}
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              onSignOut();
            }}
            className={MENU_ROW}
          >
            <LogOut className="text-muted-foreground" />
            <span className="flex-1 truncate">{m.shell_menu_sign_out()}</span>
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
