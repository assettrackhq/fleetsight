import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// apps/web/src, from this file.
const SRC = join(import.meta.dirname, '..');
const WEB = join(SRC, '..');

const PALETTE =
  '(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)';
// A Tailwind colour utility on a palette step, with an optional side or opacity.
const PALETTE_CLASS = new RegExp(
  `\\b(?:bg|text|border(?:-[trblxyse])?|from|via|to|ring(?:-offset)?|fill|stroke|outline|divide(?:-[xy])?|accent|caret|decoration|placeholder|shadow|drop-shadow|inset-shadow|text-shadow)-${PALETTE}(?:-\\d{1,3})?(?:/\\d+)?\\b`,
);
// A colour written as a value rather than read from a token: every hex length a browser accepts
// (#RGB, #RGBA, #RRGGBB, #RRGGBBAA), and the colour functions in whatever case they are written.
const RAW_COLOUR =
  /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgba?|hsla?|oklch|oklab)\(\s*[\d.]/i;
// A line that must write a fixed colour of its own names the rule in DESIGN.md that lets it.
const ALLOW = /design-allow-colour:\s*\S/;

/** What the scan reports on one line, or undefined when the line is clean or allow-listed. */
function colourHit(line: string): string | undefined {
  if (ALLOW.test(line)) return undefined;
  return (PALETTE_CLASS.exec(line) ?? RAW_COLOUR.exec(line))?.[0];
}

/** Every production source file under the console, leaving out fixtures, stories and the tokens. */
function sources(dir = SRC): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'mock' || entry.name === 'paraglide') continue;
      out.push(...sources(path));
      continue;
    }
    if (!/\.(?:ts|tsx|css)$/.test(entry.name)) continue;
    if (/\.(?:test|stories)\./.test(entry.name)) continue;
    // theme.css is where the tokens are written down and tokens.ts is its TypeScript mirror,
    // held to it by styles/tokens.test.ts. Neither is a component.
    if (relative(SRC, path) === join('styles', 'theme.css')) continue;
    if (relative(SRC, path) === join('styles', 'tokens.ts')) continue;
    out.push(path);
  }
  return out;
}

describe('the design tokens, held over the console source', () => {
  const files = sources();
  const hits: string[] = [];
  for (const path of files) {
    const lines = readFileSync(path, 'utf8').split('\n');
    lines.forEach((line, index) => {
      const hit = colourHit(line);
      if (hit) hits.push(`${relative(SRC, path)}:${index + 1}: ${hit}`);
    });
  }

  it('finds every production source file it is meant to scan', () => {
    expect(files.length).toBeGreaterThan(400);
    expect(
      files.some((path) => path.endsWith(join('components', 'domain', 'Player', 'file.tsx'))),
    ).toBe(true);
  });

  it('leaves no Tailwind palette utility or raw colour in a production component', () => {
    expect(hits).toEqual([]);
  });

  it('documents the allow-list marker the scan honours', () => {
    const design = readFileSync(join(WEB, 'DESIGN.md'), 'utf8');
    expect(design).toContain('design-allow-colour');
  });
});

describe('the raw-colour scan itself', () => {
  it('flags every valid hex length and colour function whatever its case', () => {
    expect(colourHit('color: #abc;')).toBe('#abc');
    expect(colourHit('color: #abcd;')).toBe('#abcd');
    expect(colourHit('color: #aabbcc;')).toBe('#aabbcc');
    expect(colourHit('color: #aabbccdd;')).toBe('#aabbccdd');
    expect(colourHit('color: RGB(0 0 0);')).toMatch(/^RGB\(/);
    expect(colourHit('color: HSL(0 0% 0%);')).toMatch(/^HSL\(/);
    expect(colourHit('color: OKLCH(0.5 0.1 20);')).toMatch(/^OKLCH\(/);
  });

  it('passes an allow-listed colour and text with no colour', () => {
    expect(colourHit('color: #abcd; /* design-allow-colour: fixed sign paint */')).toBeUndefined();
    expect(colourHit('className="bg-background text-muted-foreground"')).toBeUndefined();
    expect(colourHit('// #12345 is not a valid hex colour')).toBeUndefined();
  });
});

describe('compact controls take the control heights', () => {
  const read = (path: string) => readFileSync(join(SRC, path), 'utf8');

  it('draws the calendar on the control token', () => {
    const shared = read('components/ui/field/shared.ts');
    expect(shared).toMatch(/month_caption: '[^']*h-control\b/);
    expect(shared).toMatch(/weekday: '[^']*size-control\b/);
    expect(shared).toMatch(/day: '[^']*size-control\b/);
    expect(shared).not.toMatch(/\b(?:h|size)-8\b/);
  });

  it('gives the small button and the colour input the compact control token', () => {
    expect(read('components/ui/button.tsx')).toMatch(/sm: '[^']*h-control-sm\b/);
    expect(read('components/ui/button.tsx')).not.toMatch(/\bh-7\b/);
    expect(read('components/ui/setting-rows/colour.tsx')).toMatch(/\bh-control-sm\b/);
    expect(read('components/ui/setting-rows/colour.tsx')).not.toMatch(/\bh-7\b/);
  });

  it('declares both heights in index.css', () => {
    const css = read('styles/index.css');
    expect(css).toMatch(/--spacing-control-sm:\s*1\.75rem;/);
    expect(css).toMatch(/--spacing-control:\s*2rem;/);
  });

  it('raises a pressable chip to a 44px target on touch and keeps a fact chip compact', () => {
    const chip = read('components/ui/chip.tsx');
    expect(chip).toMatch(/const CHIP =\s*'[^']*\bh-5\b[^']*'/);
    const pressable = chip.match(/export const PRESSABLE_CHIP = cn\(([\s\S]*?)\);/)?.[1] ?? '';
    // A finger gets the box itself at 44px, no narrower than it is tall.
    expect(pressable).toMatch(/\bpointer-coarse:h-11\b/);
    expect(pressable).toMatch(/\bpointer-coarse:min-w-11\b/);
    // The mouse hit area stops at the box on touch, so neighbouring chips do not overlap.
    expect(pressable).toMatch(/\bpointer-coarse:after:inset-0\b/);
  });
});
