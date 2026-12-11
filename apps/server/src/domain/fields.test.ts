import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MOCK_FIELDS_PATH, mockFields } from './dashboards/report.js';

it('the demo copy of the field catalogue matches the server, or `pnpm gen:mock` was not run', () => {
  expect(readFileSync(MOCK_FIELDS_PATH, 'utf8')).toBe(mockFields());
});
