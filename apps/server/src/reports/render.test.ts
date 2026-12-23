// The three ways a report answer leaves the server, pinned cell by cell — the quoting
// RFC 4180 asks for and the escaping a pipe table needs are exactly what breaks silently.
import { expect, it } from 'vitest';
import { type Answer, render } from './render.js';

function answer(over: Partial<Answer> = {}): Answer {
  return {
    columns: [
      { key: 'unit', label: 'Unit' },
      { key: 'distance', label: 'Distance', align: 'right' },
    ],
    rows: [{ unit: 'Truck 1', distance: 12.5 }],
    totals: null,
    ranAt: '2026-01-01T00:00:00.000Z',
    credits: [],
    ...over,
  };
}

it('csv quotes a comma, a quote and a newline, and leaves a plain cell alone', () => {
  const csv = render(
    answer({
      rows: [
        { unit: 'A, B', distance: 1 },
        { unit: 'say "hi"', distance: 2 },
        { unit: 'two\nlines', distance: 3 },
        { unit: 'plain', distance: 4 },
      ],
    }),
    'csv',
  );

  expect(csv.split('\r\n')).toEqual([
    'Unit,Distance',
    '"A, B",1',
    '"say ""hi""",2',
    '"two\nlines",3',
    'plain,4',
    '',
  ]);
});

it('csv leaves an empty cell for a key no row carries and ends every line with CRLF', () => {
  const csv = render(
    answer({
      columns: [
        { key: 'unit', label: 'Unit' },
        { key: 'note', label: 'Note' },
      ],
      rows: [{ unit: 'Truck 1' }],
    }),
    'csv',
  );

  expect(csv).toBe('Unit,Note\r\nTruck 1,\r\n');
  expect(csv).not.toContain('undefined');
});

it('csv and markdown put the totals row last, and drop it when there is nothing to show', () => {
  const totals = { unit: 'All trips', distance: 41.5 };

  expect(render(answer({ totals }), 'csv')).toBe(
    'Unit,Distance\r\nTruck 1,12.5\r\nAll trips,41.5\r\n',
  );

  const markdown = render(answer({ totals }), 'md');
  const lastLine = markdown.split('\n').at(-1);
  expect(lastLine).toBe('| **All trips** | 41.5 |');

  for (const empty of [null, { other: 7 }]) {
    expect(render(answer({ totals: empty }), 'csv')).toBe('Unit,Distance\r\nTruck 1,12.5\r\n');
    expect(render(answer({ totals: empty }), 'md')).toBe(render(answer(), 'md'));
  }
});

it('markdown marks a right-aligned column with ---: and the rest with ---', () => {
  const markdown = render(
    answer({
      columns: [
        { key: 'unit', label: 'Unit' },
        { key: 'distance', label: 'Distance', align: 'right' },
        { key: 'trip', label: 'Trip' },
      ],
      rows: [{ unit: 'Truck 1', distance: 12.5, trip: 'A' }],
    }),
    'md',
  );

  expect(markdown.split('\n')[1]).toBe('| --- | ---: | --- |');
});

it('markdown escapes a pipe and flattens a newline to a space', () => {
  const markdown = render(answer({ rows: [{ unit: 'A|B\nC', distance: 1 }] }), 'md');

  expect(markdown.split('\n')[2]).toBe('| A\\|B C | 1 |');
});

it('markdown keeps a backslash written before a pipe from swallowing its escape', () => {
  const markdown = render(answer({ rows: [{ unit: 'C:\\|D', distance: 1 }] }), 'md');

  expect(markdown.split('\n')[2]).toBe('| C:\\\\\\|D | 1 |');
});

it('markdown wraps the totals row in bold, but not an empty first cell', () => {
  expect(
    render(answer({ totals: { unit: 'All trips', distance: 41.5 } }), 'md').split('\n'),
  ).toEqual([
    '| Unit | Distance |',
    '| --- | ---: |',
    '| Truck 1 | 12.5 |',
    '| **All trips** | 41.5 |',
  ]);

  const blank = render(answer({ totals: { unit: '', distance: 41.5 } }), 'md');
  expect(blank.split('\n').at(-1)).toBe('|  | 41.5 |');
  expect(blank).not.toContain('**');
});

it('json parses back to the object it was given', () => {
  const given = answer({ totals: { unit: 'All trips', distance: 41.5 } });

  expect(JSON.parse(render(given, 'json'))).toEqual(given);
  expect(render(given, 'json')).toBe(JSON.stringify(given, null, 2));
});

it('csv and markdown round converted km and km/h columns and name the unit; metric stays unchanged', () => {
  const given = answer({
    columns: [
      { key: 'unit', label: 'Unit' },
      { key: 'distanceKm', label: 'Distance', align: 'right', shape: 'km' },
      { key: 'maxSpeedKmh', label: 'Top speed', align: 'right', shape: 'kmh' },
    ],
    rows: [{ unit: 'Truck 1', distanceKm: 37.1, maxSpeedKmh: 68 }],
    totals: { unit: 'All trips', distanceKm: 37.1 },
  });
  const miles = { speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' } as const;

  const csv = render(given, 'csv', miles).split('\r\n');
  expect(csv[0]).toBe('Unit,Distance (mi),Top speed (mph)');
  expect(csv[1]).toBe('Truck 1,23.05,42.25');
  expect(csv[2]).toBe('All trips,23.05,');
  expect(render(given, 'md', miles).split('\n').slice(0, 3)).toEqual([
    '| Unit | Distance (mi) | Top speed (mph) |',
    '| --- | ---: | ---: |',
    '| Truck 1 | 23.05 | 42.25 |',
  ]);
  expect(render(given, 'json', miles)).toBe(JSON.stringify(given, null, 2));

  const metric = render(given, 'csv').split('\r\n');
  expect(metric[0]).toBe('Unit,Distance (km),Top speed (km/h)');
  expect(metric[1]).toBe('Truck 1,37.1,68');
  expect(metric[2]).toBe('All trips,37.1,');
});
