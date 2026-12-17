// What the pages outside the console wear: the sign-in page, a shared link, a password to choose.
// Each takes the brand as an argument, so the Brand screen's preview draws a draft through them.

import type { PublicBrand } from '@fleetsight/contract';
import { useThemeMode } from '@/app/appearance';
import { lookOf, useBrand } from '@/app/brand';
import { m } from '@/paraglide/messages.js';
import { BrandFace } from './Brand';

/** The brand at the top of a page outside the console. */
export function DoorHead() {
  return <DoorBrand brand={useBrand()} />;
}

export function DoorBrand({ brand, mode }: { brand: PublicBrand | null; mode?: 'light' | 'dark' }) {
  const shown = useThemeMode();
  // Nothing until the brand answers: the shipped mark for a moment would flash the wrong company.
  if (!brand) return <span className="h-7" />;
  return (
    <BrandFace
      look={lookOf(brand, brand.name || m.shell_text_default_install_name(), mode ?? shown)}
    />
  );
}

/** The organisation's ways to reach it and its policies, and whose software this is. */
export function DoorFoot({ brand }: { brand: PublicBrand | null }) {
  if (!brand) return null;
  const links = [
    brand.supportUrl ? { href: brand.supportUrl, text: m.shell_menu_support() } : null,
    brand.supportEmail ? { href: `mailto:${brand.supportEmail}`, text: brand.supportEmail } : null,
    brand.supportPhone
      ? { href: `tel:${brand.supportPhone.replace(/[^\d+]/g, '')}`, text: brand.supportPhone }
      : null,
    brand.privacyUrl ? { href: brand.privacyUrl, text: m.shell_text_privacy() } : null,
    brand.termsUrl ? { href: brand.termsUrl, text: m.shell_text_terms() } : null,
  ].filter((link) => link !== null);
  if (links.length === 0 && !brand.poweredBy) return null;
  return (
    <footer className="mt-6 space-y-2 text-center text-label text-muted-foreground">
      {links.length ? (
        <p className="flex flex-wrap justify-center gap-x-3 gap-y-1">
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              // A mail or phone link hands over to another app, and a new tab would stay blank.
              target={/^(mailto|tel):/.test(link.href) ? undefined : '_blank'}
              rel="noreferrer"
              className="transition-colors hover:text-foreground"
            >
              {link.text}
            </a>
          ))}
        </p>
      ) : null}
      {brand.poweredBy ? <p>{m.shell_text_powered_by()}</p> : null}
    </footer>
  );
}
