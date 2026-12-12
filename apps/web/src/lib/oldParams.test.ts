import { expect, it } from 'vitest';
import { renamedParams } from './oldParams';

it('reads a pick saved under an old parameter name as the new one, and a new one as it is', () => {
  expect(renamedParams('speed:0,param.fuel_l:1,param.add_0xe1:2,param.dms_alarm_no:3')).toBe(
    'speed:0,param.fuel.volume:1,param.jt808.0xe1:2,param.dms.alarm.number:3',
  );
  expect(renamedParams('{"shown":["param.eb_0x00b2","param.gnss"],"seen":null}')).toBe(
    '{"shown":["param.jt808.0xeb_0x00b2","param.gnss.constellation.enum"],"seen":null}',
  );
  const now = 'ignition:0,param.gnss.constellation.enum:1,param.fuelPct:2,param.ain.0:3';
  expect(renamedParams(now)).toBe(now);
});
