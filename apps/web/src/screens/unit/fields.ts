// What the message table and its file can hold of a message, as one list: the table draws `show`,
// the file writes `raw`, so the two never disagree on which columns there are or their order.

import { hasAlarms } from '@routly/contract';
import { roundConverted } from '@routly/contract/plain';
import type { SensorSeries, Unit } from '@/api';
import { readout } from '@/charts/trend';
import { convertSensor } from '@/domain/measure';
import { atExact, coord, sensorUnit } from '@/format';
import type { Cell } from '@/lib/csv';
import { m } from '@/paraglide/messages.js';
import type { Item } from './params';

export type Point = SensorSeries['points'][number];

export type Field = {
  key: string;
  header: string;
  /** Its name in the column picker, where the header adds a unit. */
  label: string;
  /** The picker's section; Time has none, as it is always shown. */
  group?: string;
  /** Read as words rather than a figure, so it sits at the left. */
  text: boolean;
  show: (p: Point) => string;
  raw: (p: Point) => Cell;
};

/** The unit's device id, the same on every row: shown when picked, and in a file always. */
export const IDENT = 'unit.ident';
/** Off until picked, as they are the same on every row. */
export const CONSTANT = [IDENT, 'unit.name'];

/** As sent: an on/off parameter as 1 or 0, nothing as an empty cell. */
const plain = (v: number | string | boolean | undefined): Cell =>
  v === undefined ? '' : typeof v === 'boolean' ? Number(v) : v;

export function fieldsOf(
  unit: Pick<Unit, 'ident' | 'name' | 'protocol' | 'expectedProtocol'>,
  items: Item[],
  steps: string[],
) {
  const message = m.unit_term_message();
  const own = (key: string, header: string, text: boolean, raw: (p: Point) => Cell) => ({
    key,
    header,
    label: header,
    group: message,
    text,
    show: (p: Point) => String(raw(p) || '—'),
    raw,
  });
  return [
    {
      key: 'at',
      header: m.common_term_time(),
      label: m.common_term_time(),
      text: true,
      show: (p) => atExact(p.at),
      raw: (p) => p.at,
    },
    own(IDENT, m.common_term_device_id(), true, () => unit.ident),
    own('unit.name', m.common_term_unit(), true, () => unit.name),
    {
      ...own('lat', m.common_term_latitude(), false, (p) => p.position?.latitude ?? ''),
      show: (p) => (p.position ? coord(p.position.latitude) : '—'),
    },
    {
      ...own('lon', m.common_term_longitude(), false, (p) => p.position?.longitude ?? ''),
      show: (p) => (p.position ? coord(p.position.longitude) : '—'),
    },
    ...(hasAlarms(unit.protocol ?? unit.expectedProtocol)
      ? [own('alarms', m.common_term_alarms(), true, (p) => p.alarms.join(', '))]
      : []),
    ...items.map(
      (item): Field => ({
        key: item.key,
        header: item.unit
          ? m.unit_table_name_unit({ name: item.label, unit: sensorUnit(item.unit) })
          : item.label,
        label: item.label,
        group: item.param ? m.unit_term_parameters() : m.common_term_sensors(),
        text: item.text,
        show: (p) => {
          if (item.text) return String(p.params[item.label] ?? '—');
          const raw = p.values[item.key];
          const shown = typeof raw === 'number' ? convertSensor(raw, item.unit).value : raw;
          return readout(shown, '', steps.includes(item.key));
        },
        raw: (p) => {
          if (item.param) return plain(p.params[item.label]);
          const raw = p.values[item.key];
          if (typeof raw !== 'number') return plain(raw);
          const converted = convertSensor(raw, item.unit);
          return roundConverted(converted.value, converted.unit !== item.unit);
        },
      }),
    ),
  ] satisfies Field[];
}

/** The messages in a span, newest first, as the table lists them. */
export const inView = (points: Point[], from: number, to: number) =>
  points
    .filter((p) => {
      const at = Date.parse(p.at);
      return at >= from && at <= to;
    })
    .reverse();

/** A file of the points: Time, the fields picked in the table's order, and the device id always. */
export function csvLines(fields: Field[], chosen: string[], points: Point[]): Cell[][] {
  const kept = fields.filter((f) => f.key === 'at' || f.key === IDENT || chosen.includes(f.key));
  return [kept.map((f) => f.header), ...points.map((p) => kept.map((f) => f.raw(p)))];
}
