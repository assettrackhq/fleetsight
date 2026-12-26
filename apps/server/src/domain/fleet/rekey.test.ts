import { expect, it } from 'vitest';
import { camerasAfter } from './rekey.js';

type Unit = Parameters<typeof camerasAfter>[0];
type Patch = Parameters<typeof camerasAfter>[1];

/// The count after each patch in turn; `heard` is what the device spoke, which no patch changes.
const through = (unit: Unit, ...patches: Patch[]) => {
  let now = unit;
  return patches.map((patch) => {
    const cameraChannels = camerasAfter(now, patch);
    now = { ...now, ...patch, cameraChannels };
    return cameraChannels;
  });
};
const unit = (
  heard: Unit['protocol'],
  typed: Unit['expectedProtocol'],
  cameraChannels: number | null,
): Unit => ({ protocol: heard, expectedProtocol: typed, cameraChannels });
const as = (
  expectedProtocol: Patch['expectedProtocol'],
  cameraChannels?: number | null,
): Patch => ({
  expectedProtocol,
  ...(cameraChannels === undefined ? {} : { cameraChannels }),
});
const count = (cameraChannels: number | null): Patch => ({ cameraChannels });

it.each<[string, Unit, Patch[], (number | null)[]]>([
  [
    'a camera takes any count and none',
    unit('jt808', 'jt808', 2),
    [count(4), count(null)],
    [4, null],
  ],
  ['a camera set to none takes a count again', unit(null, 'jt808', null), [count(4)], [4]],
  ['a camera swapped for another keeps its count', unit(null, 'jt808', 3), [as('n9m')], [3]],
  ['and keeps none', unit(null, 'jt808', null), [as('n9m'), as('n9m')], [null, null]],
  [
    'a tracker has none',
    unit(null, 'teltonika', null),
    [count(4), as('teltonika', 4)],
    [null, null],
  ],
  ['a unit only heard as a tracker has none', unit('teltonika', null, null), [count(4)], [null]],
  ['a camera made a tracker loses them', unit('jt808', 'jt808', 4), [as('teltonika')], [null]],
  ['a tracker made a camera gets two', unit('teltonika', 'teltonika', null), [as('jt808')], [2]],
  ['or the count sent with it', unit('teltonika', null, null), [as('jt808', 1)], [1]],
  ['or none', unit('teltonika', null, null), [as('jt808', null)], [null]],
  [
    'a camera in place of a heard tracker is a camera before it dials in',
    unit('teltonika', 'teltonika', null),
    [as('jt808'), count(null), count(4)],
    [2, null, 4],
  ],
  [
    'and set to none stays without through another camera type',
    unit('teltonika', 'teltonika', null),
    [as('jt808'), count(null), as('n9m')],
    [2, null, null],
  ],
  ['a unit of no type keeps none when it gets one', unit(null, null, null), [as('jt808')], [null]],
])('%s', (_, from, patches, after) => {
  expect(through(from, ...patches)).toEqual(after);
});
