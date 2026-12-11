// The sketch beside the brand setup: the console's frame and the sign-in page drawn from the draft,
// with a ring round the part the current step changes. Shapes stand in for content on purpose.

import { type Brand, inkOn, type PublicBrand } from '@fleetsight-core/contract';
import type { CSSProperties, ReactNode } from 'react';
import { useThemeMode } from '@/app/appearance';
import { lookOf } from '@/app/brand';
import { NAV } from '@/app/nav';
import { ChevronDown } from '@/components/icons';
import { BrandFace } from '@/components/layout/Brand';
import { DoorBrand, DoorFoot } from '@/components/layout/Door';
import { initials } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export type Focus = 'brand' | 'greeting' | 'help' | 'none';

/// The same three properties theme.css sets for the `brand` accent, for an element to scope them to.
export function brandPaint(brand: Brand, mode: 'light' | 'dark'): CSSProperties {
  const color = mode === 'dark' ? (brand.colorDark ?? brand.color) : brand.color;
  return (
    color ? { '--accent': color, '--accent-foreground': inkOn(color), '--ring': color } : {}
  ) as CSSProperties;
}

const bar = 'block h-2 rounded-full bg-foreground/10';
const tile = 'rounded-lg border border-border bg-foreground/[0.03]';

function Ring({
  on,
  children,
  className,
}: {
  on: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-xl ring-offset-2 ring-offset-card transition-shadow duration-300',
        on ? 'ring-[1.5px] ring-foreground/25' : 'ring-0',
        className,
      )}
    >
      {children}
    </div>
  );
}

type Who = { name: string; email: string };

function ConsoleSketch({
  brand,
  name,
  who,
  focus,
}: {
  brand: Brand;
  name: string;
  who: Who;
  focus: Focus;
}) {
  const mode = useThemeMode();
  const first = NAV[0]?.label ?? '';
  return (
    <div className="flex h-full overflow-hidden rounded-2xl border border-border bg-background shadow-pop">
      <aside className="flex w-52 shrink-0 flex-col gap-4 border-r border-border bg-card p-3">
        <Ring on={focus === 'brand'}>
          <div className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5">
            <BrandFace look={lookOf(brand, name, mode)} />
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          </div>
        </Ring>
        <nav className="grid gap-0.5">
          {NAV.map((item, i) => (
            <span
              key={item.to}
              className={cn(
                'flex items-center gap-2 rounded-lg px-2 py-1.5 text-body',
                i === 0 ? 'bg-muted font-medium' : 'text-muted-foreground',
              )}
            >
              <item.icon className="size-4" />
              {item.label}
            </span>
          ))}
        </nav>
        <span className="mt-auto flex items-center gap-2 px-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-caption font-semibold">
            {initials(who.name)}
          </span>
          <span className="grid min-w-0">
            <span className="truncate text-label font-medium">{who.name}</span>
            <span className="truncate text-caption text-muted-foreground">{who.email}</span>
          </span>
        </span>
      </aside>
      <main className="flex flex-1 flex-col gap-4 p-5">
        <p className="text-body text-muted-foreground">
          {name} <span className="mx-1">/</span> <span className="text-foreground">{first}</span>
        </p>
        <span className={cn(bar, 'w-48')} />
        <span className={cn(bar, 'w-72')} />
        <div className="grid grid-cols-3 gap-3">
          <span className={cn(tile, 'h-24')} />
          <span className={cn(tile, 'h-24')} />
          <span className={cn(tile, 'h-24')} />
        </div>
        <span className={cn(tile, 'h-36')} />
      </main>
    </div>
  );
}

function SignInSketch({ brand, focus }: { brand: PublicBrand; focus: Focus }) {
  return (
    <div className="grid h-full place-items-center overflow-hidden rounded-2xl border border-border bg-muted/40 shadow-pop">
      <div className="w-72">
        <div className="mb-5">
          <DoorBrand brand={brand} />
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <Ring on={focus === 'greeting'} className="-m-1.5 p-1.5">
            <p className="text-title font-semibold">{brand.headline || m.signin_title_sign_in()}</p>
            {brand.welcome ? (
              <p className="mt-1 text-label text-muted-foreground">{brand.welcome}</p>
            ) : null}
          </Ring>
          <span className="mt-4 block h-8 rounded-md border border-border" />
          <span className="mt-2 block h-8 rounded-md border border-border" />
          <span className="mt-4 block h-8 rounded-md bg-accent" />
        </div>
        <Ring on={focus === 'help'} className="mt-4 px-2 pb-2">
          <DoorFoot brand={brand} />
          {brand.supportEmail || brand.supportUrl ? null : (
            <span className={cn(bar, 'mx-auto mt-6 w-40')} />
          )}
        </Ring>
      </div>
    </div>
  );
}

/** The sketch, drawn on a wash of the draft's colour. `whole` shows the console uncropped. */
export function Stage({
  brand,
  name,
  who,
  focus,
  whole = false,
}: {
  brand: Brand;
  name: string;
  who: Who;
  focus: Focus;
  whole?: boolean;
}) {
  const open: PublicBrand = { name, ...brand };
  const door = focus === 'greeting' || focus === 'help';
  const layer = 'absolute h-[34rem] w-[56rem] transition-all duration-500 ease-out';
  const place = 'top-[14%] left-[12%]';
  return (
    <div className="onboard-wash relative h-full overflow-hidden">
      <div
        className={cn(
          layer,
          whole ? 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 scale-[0.72]' : place,
          door ? 'opacity-0' : 'opacity-100',
        )}
      >
        <ConsoleSketch brand={brand} name={name} who={who} focus={focus} />
      </div>
      <div
        className={cn(
          layer,
          place,
          door ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-4 opacity-0',
        )}
      >
        <SignInSketch brand={open} focus={focus} />
      </div>
    </div>
  );
}
