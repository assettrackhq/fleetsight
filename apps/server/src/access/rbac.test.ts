// The table that decides every 403. A role is checked by what it may not do, because that is the
// half an edit quietly widens.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { ACTIONS, type Action, allowedOf, can } from './rbac.js';

const OWNER_ONLY: Action[] = [
  'media.delete',
  'organization.delete',
  'settings.write',
  'sensors.write',
  'users.write',
  'keys.write',
  'audit.read',
  'zones.write',
  'alerts.write',
  'unit.output',
  'unit.configure',
];
const VIEWER_MAY: Action[] = ['video.watch', 'report.run', 'alerts.read'];

it('gives an owner the whole table', () => {
  expect(allowedOf('owner')).toEqual([...ACTIONS]);
});

it('keeps a viewer to watching and reading', () => {
  expect(allowedOf('viewer')).toEqual(VIEWER_MAY);
});

it('works the fleet as an operator but hands out no access', () => {
  expect(allowedOf('operator')).toEqual(ACTIONS.filter((one) => !OWNER_ONLY.includes(one)));
  for (const action of OWNER_ONLY) expect(can('operator', action)).toBe(false);
});

/**
 * There is one table, in the contract, and the console greys a button out from it. A second copy
 * would drift and leave the UI offering a refused action, so what is checked here is that the
 * console still has none: no table of its own, and the question asked of the one in the contract.
 */
/// The front page says the size of the table out in words, so an action added without touching it
/// leaves the README wrong.
it('counts the actions the way the README says', () => {
  const words = [
    'thirteen',
    'fourteen',
    'fifteen',
    'sixteen',
    'seventeen',
    'eighteen',
    'nineteen',
    'twenty',
    'twenty-one',
    'twenty-two',
    'twenty-three',
    'twenty-four',
    'twenty-five',
    'twenty-six',
    'twenty-seven',
    'twenty-eight',
    'twenty-nine',
  ];
  const word = words[ACTIONS.length - 13];
  expect(word, `no word for ${ACTIONS.length} actions`).toBeDefined();
  const readme = readFileSync(new URL('../../../../README.md', import.meta.url), 'utf8');
  expect(readme).toContain(`one table of ${word} actions`);
});

it('leaves the console no table of its own', () => {
  const source = readFileSync(new URL('../../../web/src/access.ts', import.meta.url), 'utf8');
  expect(source).not.toMatch(/const ALLOW/);
  expect(source).toContain("from '@routly/contract'");
});
