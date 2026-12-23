// The Go half of this shape is gateway/internal/contract; its test decodes the same fixture.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ingestBatch } from './ingest.js';
import { routeFor } from './routes.js';

const fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'ingest-batch.json'), 'utf8'),
) as Record<string, unknown>;

/// The keys the schema names and no value in the fixture carries, as paths.
function unset(schema: z.ZodType, values: unknown[], path: string): string[] {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable)
    return unset(schema.unwrap() as z.ZodType, values, path);
  if (schema instanceof z.ZodArray)
    return unset(
      schema.element as z.ZodType,
      values.flatMap((v) => (Array.isArray(v) ? v : [])),
      path,
    );
  if (!(schema instanceof z.ZodObject)) return [];
  const objects = values.filter((v): v is Record<string, unknown> => typeof v === 'object' && !!v);
  return Object.entries(schema.shape).flatMap(([key, inner]) => {
    const found = objects.filter((o) => key in o).map((o) => o[key]);
    return found.length ? unset(inner as z.ZodType, found, `${path}.${key}`) : [`${path}.${key}`];
  });
}

describe('the ingest batch', () => {
  it('is the body of POST /v1/ingest', () => {
    expect(routeFor('post', '/v1/ingest')?.body).toBe(ingestBatch);
  });

  it('parses the batch the gateway test decodes', () => {
    const parsed = ingestBatch.safeParse(fixture);
    expect(parsed.error?.issues).toBeUndefined();
    for (const part of ['positions', 'events', 'media', 'health', 'usage', 'uploads', 'log'])
      expect(fixture[part], part).toBeInstanceOf(Array);
  });

  /// `severity` is only what an older gateway still sends: this one has no field to decode it into.
  it('has every key of the schema set somewhere in the fixture', () => {
    expect(unset(ingestBatch, [fixture], 'batch')).toEqual(['batch.events.severity']);
  });

  it('refuses a key the gateway has no field for, in a part and in a row', () => {
    const positions = fixture.positions as Record<string, unknown>[];
    expect(ingestBatch.safeParse({ ...fixture, extra: 1 }).success).toBe(false);
    expect(
      ingestBatch.safeParse({ ...fixture, positions: [{ ...positions[0], extra: 1 }] }).success,
    ).toBe(false);
  });

  it('refuses a row that lost a field the gateway always writes', () => {
    const { receivedAt: _receivedAt, ...without } =
      (fixture.positions as Record<string, unknown>[])[0] ?? {};
    expect(ingestBatch.safeParse({ ...fixture, positions: [without] }).success).toBe(false);
  });
});
