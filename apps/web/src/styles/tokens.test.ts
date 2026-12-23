import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Theme, TOKEN_HEX, tokenHex } from './tokens';

const CSS = readFileSync(join(import.meta.dirname, 'theme.css'), 'utf8');

/** The declarations of each theme's blocks and the shared ones, as theme.css writes them. */
function themeValues(): Record<Theme, Map<string, string>> {
  const out: Record<Theme, Map<string, string>> = { light: new Map(), dark: new Map() };
  const body = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, selector = '', block = ''] of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const parts = selector.split(',').map((part) => part.trim());
    const themes: Theme[] = [];
    for (const theme of ['light', 'dark'] as const) {
      if (parts.includes(`[data-theme='${theme}']`)) themes.push(theme);
    }
    if (themes.length === 0) continue;
    for (const [, name, value] of block.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
      if (!name || !value) continue;
      for (const theme of themes) out[theme].set(name, value.trim());
    }
  }
  return out;
}

function follow(values: Map<string, string>, name: string, depth = 0): string {
  const raw = values.get(name);
  if (raw === undefined) throw new Error(`theme.css does not define --${name}`);
  if (depth > 10) throw new Error(`--${name} refers to itself`);
  return raw.replace(/var\(--([\w-]+)\)/g, (_, ref: string) => follow(values, ref, depth + 1));
}

function hex(css: string): string {
  const direct = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css.trim());
  if (direct?.[1]) {
    const digits = direct[1];
    return digits.length === 3
      ? `#${[...digits].map((d) => d + d).join('')}`.toLowerCase()
      : `#${digits.toLowerCase()}`;
  }
  const oklch = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(css.trim());
  if (!oklch) throw new Error(`not a hex or oklch colour: ${css}`);
  const lightness = oklch[2] ? Number(oklch[1]) / 100 : Number(oklch[1]);
  const hue = (Number(oklch[4]) * Math.PI) / 180;
  const a = Number(oklch[3]) * Math.cos(hue);
  const b = Number(oklch[3]) * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channels = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return `#${channels
    .map((c) => {
      const linear = Math.max(0, Math.min(1, c));
      const srgb = linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
      return Math.round(srgb * 255)
        .toString(16)
        .padStart(2, '0');
    })
    .join('')}`;
}

describe('the theme tokens read in TypeScript', () => {
  const theme = themeValues();

  it('holds every themed hex to styles/theme.css', () => {
    for (const mode of ['light', 'dark'] as const) {
      for (const name of Object.keys(TOKEN_HEX[mode])) {
        expect([mode, name, tokenHex(mode, name)]).toEqual([
          mode,
          name,
          hex(follow(theme[mode], name)),
        ]);
      }
    }
  });

  it('holds every fixed hex to styles/theme.css in both modes', () => {
    for (const name of Object.keys(TOKEN_HEX.fixed)) {
      const expected = hex(follow(theme.light, name));
      expect([name, tokenHex('light', name)]).toEqual([name, expected]);
      expect([name, tokenHex('dark', name)]).toEqual([name, expected]);
    }
  });

  it('gives the background hex the browser chrome follows', () => {
    expect(tokenHex('light', 'background')).toBe('#f2f2f2');
    expect(tokenHex('dark', 'background')).toBe('#0f0f0f');
  });

  it('refuses a token the stylesheet does not define', () => {
    expect(() => tokenHex('light', 'no-such-token')).toThrow(/no theme token/);
  });
});
