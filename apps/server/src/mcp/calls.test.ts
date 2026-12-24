import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { LOCKED } from '../domain/fleet/index.js';

const HERE = import.meta.dirname;

/// The codes of every `fail(…)` in the source: its first argument is a string, a choice between
/// strings, or the one code a constant holds. Anything else comes back as it is written, which no
/// document lists.
function codesIn(source: string): string[] {
  return [...source.matchAll(/\bfail\(\s*([^,]+),/g)].flatMap(([, code = '']) => {
    if (code === 'LOCKED.code') return [LOCKED.code];
    const answers = code.includes('?') ? code.slice(code.indexOf('?') + 1).split(':') : [code];
    return answers.map((one) => /^'([a-z_]+)'$/.exec(one.trim())?.[1] ?? one.trim());
  });
}

/// A client branches on the code, so one it cannot look up is a refusal it does not understand.
it('names every code a tool refuses with in the document clients are written from', () => {
  const used = readdirSync(HERE, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .flatMap((name) => codesIn(readFileSync(join(HERE, name), 'utf8')));
  const doc = readFileSync(join(HERE, '../../../../docs/agents/calls.md'), 'utf8');
  const list = /^- `code` is stable[\s\S]*?(?=^- )/m.exec(doc)?.[0] ?? '';
  const named = [...list.matchAll(/`([a-z_]+)`/g)].map((one) => one[1]).filter((c) => c !== 'code');
  expect(named.sort()).toEqual([...new Set(used)].sort());
});
