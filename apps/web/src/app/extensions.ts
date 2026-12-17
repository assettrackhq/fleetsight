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

/** Pages an embedding app adds to Settings after General. Core adds none. */
export const FLEET_PAGES: readonly FleetPage[] = [];
