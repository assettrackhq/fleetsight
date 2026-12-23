// The theme tokens read in TypeScript, for what cannot wear a CSS class: MapLibre's paint colours
// (it does not read `var()`), the browser's theme-color, and the fixed colours of the signs and the
// vehicle. styles/theme.css is the one source; the values below are its oklch tokens resolved to
// sRGB hex, and styles/tokens.test.ts parses theme.css and fails when any of them drifts.

export type Theme = 'light' | 'dark';

/** Tokens that are the same in both modes: what belongs to the vehicle and its signs, not the theme. */
const FIXED: Record<string, string> = {
  'sign-stop': '#e5483d',
  'sign-park': '#2f6fd6',
  'vehicle-sky': '#ffffff',
  'vehicle-ground': '#b8c0cc',
  'vehicle-sun': '#fff6e8',
  'paint-white': '#eef0f4',
  'paint-silver': '#a9b0bb',
  'paint-black': '#2b2f36',
  'paint-red': '#d8433a',
  'paint-orange': '#f0782f',
  'paint-yellow': '#f4c430',
  'paint-green': '#3fa66b',
  'paint-teal': '#2a9d9a',
  'paint-blue': '#3f6fd8',
  'paint-navy': '#2b3f7a',
  'paint-purple': '#7b55c7',
  'paint-brown': '#8a5a3b',
};

const THEMED: Record<Theme, Record<string, string>> = {
  light: {
    background: '#f2f2f2',
    'muted-foreground': '#606060',
    info: '#1b69ad',
    success: '#006d23',
    warning: '#bb4900',
    danger: '#cd171e',
    accent: '#0059e0',
    building: '#d4d4d4',
  },
  dark: {
    background: '#0f0f0f',
    'muted-foreground': '#a1a1a1',
    info: '#59aaf8',
    success: '#3cc96a',
    warning: '#ffa54b',
    danger: '#ff534b',
    accent: '#5598f9',
    building: '#2e2e2e',
  },
};

/** A token as plain #rrggbb, for MapLibre and the browser, neither of which reads a theme token. */
export function tokenHex(theme: Theme, name: string): string {
  const hex = THEMED[theme][name] ?? FIXED[name];
  if (!hex) throw new Error(`no theme token --${name} for ${theme}`);
  return hex;
}

/** Every value this module holds, so a test can hold it to styles/theme.css. */
export const TOKEN_HEX: {
  fixed: Record<string, string>;
  light: Record<string, string>;
  dark: Record<string, string>;
} = {
  fixed: FIXED,
  light: THEMED.light,
  dark: THEMED.dark,
};
