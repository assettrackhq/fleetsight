// One import path for icons: icons.tsx is where lucide is reached, and nothing else names it.

import { expect, test } from 'vitest';
import { sourcesContaining } from '@/test/sources';

test('lucide-react is imported in components/icons.tsx alone', () => {
  expect(sourcesContaining("from 'lucide-react'")).toEqual(['components/icons.tsx']);
});
