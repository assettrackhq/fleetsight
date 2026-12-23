// The organisation's brand as the console draws it: loaded once from the public /v1/brand, so the
// sign-in page, a shared link and the console itself all wear it, and applied to <html> as two
// custom properties that styles/theme.css answers when a person's accent is `brand`.

import type { Brand, PublicBrand } from '@routly/contract';
import { inkOn } from '@routly/contract/plain';
import { useEffect } from 'react';
import { useLoad } from '@/api';
import { useThemeMode } from './appearance';

/// What one surface draws, with light or dark already decided: the preview passes a draft through
/// the same shape, so it cannot disagree with the console about which logo a mode gets.
export type BrandLook = {
  name: string;
  logo: string | null;
  mark: string | null;
  monogram: string;
  color: string | null;
};

export function lookOf(brand: Brand, name: string, mode: 'light' | 'dark'): BrandLook {
  return {
    name,
    logo: mode === 'dark' ? (brand.logoDark ?? brand.logo) : brand.logo,
    mark: brand.mark,
    monogram: brand.monogram,
    color: mode === 'dark' ? (brand.colorDark ?? brand.color) : brand.color,
  };
}

/// Every reader shares one entry, so asking any of them to reload refreshes all: a sign-in or a
/// sign-out changes whose brand this is, and renaming the install changes the name it carries.
const reloads = new Set<() => void>();
export const brandChanged = () => {
  for (const reload of reloads) reload();
};

export function useBrand(): PublicBrand | null {
  const { data, reload } = useLoad<PublicBrand>('/brand');
  useEffect(() => {
    reloads.add(reload);
    return () => {
      reloads.delete(reload);
    };
  }, [reload]);
  return data;
}

/** The name a tab and a home screen show: the short one where the organisation gave one. */
export const tabName = (brand: PublicBrand) => brand.shortName || brand.name;

/// A favicon drawn from the monogram and the colour, for an organisation that set those and no
/// mark. Text in an SVG favicon is drawn in the browser's own sans-serif, which is close enough.
function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function monogramIcon(letters: string, color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${escapeXml(color)}"/><text x="32" y="43" font-family="system-ui,sans-serif" font-size="${letters.length > 1 ? 26 : 32}" font-weight="600" text-anchor="middle" fill="${inkOn(color)}">${escapeXml(letters)}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/// The title index.html ships with. A screen inside the console names itself; the pages outside it
/// (sign-in, a shared link) do not, and take the organisation's name instead of this one.
const SHIPPED_TITLE = typeof document === 'undefined' ? '' : document.title;

function setLink(rel: string, href: string) {
  document.querySelector(`link[rel="${rel}"]`)?.setAttribute('href', href);
}

/** Puts the brand on <html> and in the document head. Mounted once, above every route. */
export function BrandHead() {
  const brand = useBrand();
  const mode = useThemeMode();

  useEffect(() => {
    if (!brand) return;
    const root = document.documentElement;
    const color = mode === 'dark' ? (brand.colorDark ?? brand.color) : brand.color;
    if (color) {
      root.style.setProperty('--brand', color);
      root.style.setProperty('--brand-ink', inkOn(color));
      root.dataset.brand = 'on';
    } else {
      root.style.removeProperty('--brand');
      root.style.removeProperty('--brand-ink');
      delete root.dataset.brand;
    }
    const icon =
      brand.mark ?? (brand.monogram && color ? monogramIcon(brand.monogram, color) : null);
    setLink('icon', icon ?? '/favicon.svg');
    setLink('apple-touch-icon', brand.mark ?? '/apple-touch-icon.png');
    if (document.title === SHIPPED_TITLE) document.title = tabName(brand);
    for (const name of ['application-name', 'apple-mobile-web-app-title']) {
      document.querySelector(`meta[name="${name}"]`)?.setAttribute('content', tabName(brand));
    }
  }, [brand, mode]);

  return null;
}
