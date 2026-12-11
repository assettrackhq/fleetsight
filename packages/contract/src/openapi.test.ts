import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildDocument } from './openapi.js';
import { ROUTES } from './routes.js';

const committed = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'openapi.json'), 'utf8'),
) as Record<string, unknown>;

describe('openapi.json', () => {
  it('is what the route table generates — run `pnpm openapi` after changing src/', () => {
    expect(committed).toEqual(buildDocument());
  });

  it('references only schemas it carries', () => {
    const schemas = (committed.components as { schemas: Record<string, unknown> }).schemas;
    const refs = JSON.stringify(committed).matchAll(/"#\/components\/schemas\/(\w+)"/g);
    for (const [, id] of refs) expect(Object.keys(schemas)).toContain(id);
  });

  it('describes every route', () => {
    const paths = committed.paths as Record<string, Record<string, unknown>>;
    for (const route of ROUTES) expect(paths[route.path]?.[route.method]).toBeTruthy();
  });
});
