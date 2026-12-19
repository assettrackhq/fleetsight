import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const SRC = join(import.meta.dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [path] : [];
  });
}

test('popup widths read the variable Radix sets, not an undefined popup variable', () => {
  const stale = sources(SRC)
    .filter((f) => readFileSync(f, 'utf8').includes('--popup-'))
    .map((f) => f.slice(SRC.length + 1));
  expect(stale).toEqual([]);

  const widthUsers = sources(SRC)
    .filter((f) => readFileSync(f, 'utf8').includes('--radix-popper-anchor-width'))
    .map((f) => f.slice(SRC.length + 1));
  for (const file of [
    'components/domain/UnitsField.tsx',
    'components/ui/field/date.tsx',
    'components/domain/PeriodField.tsx',
    'screens/unit/sensors/formula.tsx',
  ])
    expect(widthUsers).toContain(file);
});
