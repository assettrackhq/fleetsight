// An embedding app replaces this file at build time (FS_WEB_EXTENSIONS, see vite.config.ts) to add
// pages of its own; the labels are its plain strings, since core's messages do not hold them.
import type { ComponentType } from 'react';
import type { Action } from '@/access';

export interface FleetPage {
  /** Under /settings, e.g. 'billing'. */
  path: string;
  label: string;
  note?: string;
  may?: Action;
  screen: () => Promise<{ default: ComponentType }>;
}

export interface SignInExtra {
  /** Label of the link on the sign-in form, e.g. 'Register your fleet'. */
  label: string;
  /** Whether the link is offered at all, e.g. only when the server has registration open. */
  available: () => Promise<boolean>;
  /** The screen shown in place of the sign-in form once the link is chosen. */
  screen: ComponentType<{ onBack: () => void }>;
}

/** Pages an embedding app adds to Settings after General. Core adds none. */
export const FLEET_PAGES: readonly FleetPage[] = [];

/** An embedding app's own way in beside sign-in. Core adds none. */
export const SIGN_IN_EXTRA: SignInExtra | null = null;
