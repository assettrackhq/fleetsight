// How an organisation presents this console as its own: its name and marks, its colour, what the
// sign-in page says, and where its people go for help. Stored with the settings, and read without
// a session at /v1/brand, because the sign-in page and a public link are drawn before anyone signs in.
import { z } from 'zod';
import { answer, apiError } from './primitives.js';
import type { Route } from './route.js';

/// The image types a logo may be. SVG is allowed because a vector mark stays sharp at every size;
/// the console only ever draws one through <img>, where its scripts do not run.
export const BRAND_IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
] as const;

const image = z
  .string()
  .nullable()
  .describe('A data URL of one of BRAND_IMAGE_TYPES, or null for none.');
const colour = z.string().nullable().describe('#rrggbb, or null for the console’s own blue.');
const link = z.string().describe('An http(s) address, or empty for none.');

export const brand = answer({
  shortName: z.string().describe('The browser tab and the home-screen icon; empty is the name.'),
  logo: image.describe('The wide logo on a light surface. Replaces the mark and the name.'),
  logoDark: image.describe('The wide logo on a dark surface; null falls back to `logo`.'),
  mark: image.describe('The square mark: the collapsed menu, the favicon, the home-screen icon.'),
  monogram: z.string().describe('One or two letters drawn when there is no mark; empty is none.'),
  color: colour,
  colorDark: colour.describe('The colour on a dark surface; null is `color`.'),
  headline: z.string().describe('The sign-in page’s heading; empty is the console’s own.'),
  welcome: z.string().describe('One line under the heading; empty is none.'),
  supportEmail: z.string(),
  supportPhone: z.string(),
  supportUrl: link,
  privacyUrl: link,
  termsUrl: link,
  poweredBy: z.boolean().describe('Whether "Powered by Routly" shows on the sign-in page.'),
}).meta({ id: 'Brand' });
export type Brand = z.infer<typeof brand>;

/** An install nobody has branded: the console's own look, nothing to say on the sign-in page. */
export const PLAIN_BRAND: Brand = {
  shortName: '',
  logo: null,
  logoDark: null,
  mark: null,
  monogram: '',
  color: null,
  colorDark: null,
  headline: '',
  welcome: '',
  supportEmail: '',
  supportPhone: '',
  supportUrl: '',
  privacyUrl: '',
  termsUrl: '',
  poweredBy: true,
};

/// What a page drawn before sign-in needs: the brand and the name it stands for.
export const publicBrand = answer({
  name: z.string(),
  passkeyOrigin: z
    .string()
    .nullable()
    .describe('The origin passkeys work at, or null when this install cannot hold any.'),
  ...brand.shape,
}).meta({ id: 'PublicBrand' });
export type PublicBrand = z.infer<typeof publicBrand>;

export const BRAND_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/brand',
    summary: 'The organisation’s name and brand, for the pages drawn before anyone signs in.',
    action: null,
    answers: { 200: publicBrand, 413: apiError },
  },
];
