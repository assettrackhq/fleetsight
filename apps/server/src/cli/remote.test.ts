// The parts of `fleetsight call` that decide before anything is sent: which fields a flag may
// name, what a value means, which agent is driving and where the endpoint is.
import { expect, it } from 'vitest';
import { buildArgs, type InputSchema } from './fields.js';
import { agentOf } from './output.js';
import { endpointOf } from './remote.js';

const SCHEMA: InputSchema = {
  type: 'object',
  properties: {
    unitId: { type: 'string' },
    limit: { type: 'number' },
    on: { type: 'boolean' },
    rows: { type: 'array' },
    kind: { enum: ['clip', 'photo'] },
  },
  required: ['unitId'],
};

it('reads text as it is and every other field as JSON, flags over --input', () => {
  expect(
    buildArgs(
      'pick',
      SCHEMA,
      { unitId: '0042', limit: '5', on: 'false', rows: '[{"a":1}]', kind: 'clip', force: true },
      '{"unitId":"overridden","limit":1}',
    ),
  ).toEqual({ args: { unitId: '0042', limit: 5, on: false, rows: [{ a: 1 }], kind: 'clip' } });
  expect(buildArgs('pick', SCHEMA, { unitId: 'u', on: true }, undefined)).toEqual({
    args: { unitId: 'u', on: true },
  });
});

it('refuses a field the tool does not have, a value that is not JSON and a missing field', () => {
  expect(buildArgs('pick', SCHEMA, { unitId: 'u', unit: 'x' }, undefined)).toMatchObject({
    error: 'pick has no field --unit',
  });
  expect(buildArgs('pick', SCHEMA, { unitId: 'u', limit: 'five' }, undefined)).toMatchObject({
    error: '--limit is not JSON: five',
  });
  expect(buildArgs('pick', SCHEMA, {}, undefined)).toMatchObject({ error: 'pick needs --unitId' });
  expect(buildArgs('pick', SCHEMA, {}, '[1]')).toMatchObject({
    error: '--input is not a JSON object',
  });
});

it('names the agent from the variables harnesses set, AI_AGENT first', () => {
  expect(agentOf({})).toBeNull();
  expect(agentOf({ CODEX_THREAD_ID: 't1' })).toBe('codex');
  expect(agentOf({ CLAUDECODE: '1', AI_AGENT: 'my-bot' })).toBe('my-bot');
});

it('finds the endpoint from the install, with or without its path', () => {
  expect(endpointOf('https://fleet.example.com').href).toBe('https://fleet.example.com/v1/mcp');
  expect(endpointOf('https://fleet.example.com/v1/mcp/').href).toBe(
    'https://fleet.example.com/v1/mcp/',
  );
  expect(endpointOf('https://example.com/fleet/').href).toBe('https://example.com/fleet/v1/mcp');
});
