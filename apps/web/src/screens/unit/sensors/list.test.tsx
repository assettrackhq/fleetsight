// Sensors a unit's list leaves out keep their place, and a move by key passes them.
import type { SensorDef } from '@routly/contract';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import TestRenderer from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { unit } from '@/mock/fixtures/units';
import { SensorRow, SensorsSection } from './list';

afterEach(() => vi.unstubAllGlobals());

it('moves a sensor by key past the lens sensor hidden on a unit without a camera', async () => {
  const sensor = (id: string, type: string) =>
    ({
      id,
      key: id,
      name: id,
      type,
      icon: 'gauge',
      shown: true,
      formula: 'x',
    }) as unknown as SensorDef;
  const sensors = [sensor('a', 'custom'), sensor('lens', 'lensCovered'), sensor('b', 'custom')];
  const sent: string[][] = [];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', { getElementById: () => null });
  vi.stubGlobal('fetch', async (_: string, init?: RequestInit) => {
    if (init?.body) sent.push(JSON.parse(String(init.body)).ids);
    return new Response(JSON.stringify({ sensors, parameters: [], template: null }));
  });
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <MemoryRouter>
        <SensorsSection
          unit={unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] })}
          mayWrite
        >
          {null}
        </SensorsSection>
      </MemoryRouter>,
    );
  });
  const rows = tree.root.findAllByType(SensorRow);
  expect(rows.map((row) => row.props.sensor.id)).toEqual(['a', 'b']);
  await act(async () => rows[0]?.props.onMove(1));
  expect(sent).toEqual([['lens', 'b', 'a']]);
});
