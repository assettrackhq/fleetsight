import { expect, test } from 'vitest';
import { sourcesContaining } from '@/test/sources';

test('popup widths read the variable Radix sets, not an undefined popup variable', () => {
  expect(sourcesContaining('--popup-')).toEqual([]);

  const widthUsers = sourcesContaining('--radix-popper-anchor-width');
  for (const file of [
    'components/domain/UnitsField.tsx',
    'components/ui/field/date.tsx',
    'components/domain/PeriodField.tsx',
    'screens/unit/sensors/formula.tsx',
  ])
    expect(widthUsers).toContain(file);
});
