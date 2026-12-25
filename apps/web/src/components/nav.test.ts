// One way between screens: nav.tsx is where the router's own Link and useNavigate are reached, so
// every move warms the next chunk and crossfades. A screen that imports them directly does neither.

import { expect, test } from 'vitest';
import { sourcesMatching } from '@/test/sources';

const importers = (name: string) =>
  sourcesMatching(new RegExp(`\\b${name}\\b[^}]*\\} from 'react-router-dom'`));

test('Link and NavLink come from components/nav.tsx alone', () => {
  expect(importers('Link')).toEqual(['components/nav.tsx']);
  expect(importers('NavLink')).toEqual(['components/nav.tsx']);
});

test('useNavigate is reached in components/nav.tsx alone', () => {
  expect(importers('useNavigate')).toEqual(['components/nav.tsx']);
});
