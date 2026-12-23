// One message as the device sent it: time and place, the sensors, then the raw parameters.
// A pane, the unit page and an event's thread all show the same message, so it lives here.

import { hasAlarms } from '@routly/contract';
import { signalSensorOf } from '@routly/contract/plain';
import { type Message, type Messages, type Sensors, type Unit, useLoad } from '@/api';
import { Fact } from '@/components/ui/card';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { PaneSection } from '@/components/ui/panel';
import { convertSensor } from '@/domain/measure';
import { HOUR_S, MINUTE_S, SECOND_MS } from '@/domain/time';
import { atExact, coords, num, speed } from '@/format';
import { m } from '@/paraglide/messages.js';

/** An odometer reading converted to the reader's distance and written like every other distance. */
function odometerText(raw: number, unit: string): string {
  const shown = convertSensor(raw, unit || 'km');
  return `${num(shown.value, 1)} ${shown.unit}`;
}

/** How long after the device wrote it the server had it, when that is worth saying. */
export function delay(msg: Message): string | null {
  if (!msg.receivedAt) return null;
  const s = Math.round((Date.parse(msg.receivedAt) - Date.parse(msg.timestamp)) / SECOND_MS);
  if (s < MINUTE_S) return null;
  const min = Math.round(s / MINUTE_S);
  return min < HOUR_S / MINUTE_S ? `+${min} min` : `+${Math.round((s / HOUR_S) * 10) / 10} h`;
}

export function MessageDetails({ unit, at }: { unit: Unit; at: string }) {
  const q = `from=${encodeURIComponent(at)}&to=${encodeURIComponent(at)}`;
  const { data, error } = useLoad<Messages>(`/vehicles/${unit.id}/messages?${q}`);
  const { data: defs } = useLoad<Sensors>(`/vehicles/${unit.id}/sensors`);
  if (!data)
    return error ? (
      <div className="p-3">
        <Problem error={error} />
      </div>
    ) : (
      <div className="space-y-2 p-3">
        <Skeletons n={6} className="h-7 w-full" />
      </div>
    );
  const msg = data.messages[0];
  if (!msg) return <EmptyState title={m.parts_empty_message_gone()} />;
  // `position.valid` is the server's word on the fix, shown with the coordinates, not a parameter.
  const raw = Object.entries(msg.params)
    .filter(([name]) => name !== 'position.valid')
    .sort(([x], [y]) => x.localeCompare(y));
  const alarms = hasAlarms(unit.protocol ?? unit.expectedProtocol) && msg.alarms.length > 0;
  const late = delay(msg);
  const valid = msg.params['position.valid'] === true;
  // Ignition and Mileage go by type, as a template's ids need not be the seeded ones; Signal is a
  // custom sensor, found by its seeded id, its template entry's id or its name.
  const typed = (type: string) => {
    const key = defs?.sensors.find((s) => s.type === type)?.key;
    return key === undefined ? undefined : msg.sensors[key];
  };
  const ignition = typed('ignition');
  const odometer = typed('mileage');
  const odometerUnit = defs?.sensors.find((s) => s.type === 'mileage')?.unit ?? 'km';
  const signalKey = defs
    ? signalSensorOf(defs.sensors.map((s) => ({ id: s.key, name: s.label, type: s.type })))?.id
    : undefined;
  const signal = signalKey === undefined ? undefined : msg.sensors[signalKey];

  return (
    <>
      <dl className="tabular-nums divide-y divide-border border-b border-border text-body">
        <Fact label={m.common_term_time()} value={atExact(msg.timestamp)} />
        <Fact
          label={m.common_term_received()}
          value={msg.receivedAt ? `${atExact(msg.receivedAt)}${late ? ` (${late})` : ''}` : '—'}
        />
        <Fact
          label={m.common_term_coordinates()}
          value={
            valid ? coords(msg.position.latitude, msg.position.longitude) : m.parts_text_no_fix()
          }
        />
        <Fact label={m.common_term_address()} value={msg.address ?? '—'} />
      </dl>
      <PaneSection title={m.common_term_sensors()}>
        <dl className="tabular-nums divide-y divide-border text-body">
          <Fact label={m.common_term_speed()} value={valid ? speed(msg.position.speed) : '—'} />
          <Fact
            label={m.common_term_heading()}
            value={valid ? `${msg.position.direction}°` : '—'}
          />
          <Fact
            label={m.common_term_altitude()}
            value={valid ? `${msg.position.altitude} m` : '—'}
          />
          <Fact
            label={m.common_term_ignition()}
            value={
              ignition === undefined ? '—' : ignition ? m.common_badge_on() : m.common_badge_off()
            }
          />
          <Fact label={m.common_term_satellites()} value={String(msg.position.satellites ?? '—')} />
          <Fact label={m.common_term_signal()} value={String(signal ?? '—')} />
          <Fact
            label={m.common_term_odometer()}
            value={odometer === undefined ? '—' : odometerText(Number(odometer), odometerUnit)}
          />
        </dl>
      </PaneSection>
      <PaneSection title={m.parts_panel_raw_data({ count: raw.length + (alarms ? 1 : 0) })}>
        {raw.length === 0 && !alarms ? (
          <p className="px-4 py-3 text-label text-muted-foreground">{m.common_badge_none()}</p>
        ) : (
          <Params
            list={[...raw, ...(alarms ? [['alarms', msg.alarms.join(', ')] as const] : [])]}
          />
        )}
      </PaneSection>
    </>
  );
}

function Params({ list }: { list: (readonly [string, number | string | boolean])[] }) {
  return (
    <dl className="tabular-nums divide-y divide-border text-body">
      {list.map(([name, value]) => (
        <Fact
          key={name}
          label={name}
          value={show(name, value)}
          raw
          quiet={value === '' || value === 0}
        />
      ))}
    </dl>
  );
}

/** A word of flags, read against the spec's bit table. */
const WORDS = new Set(['jt808.status', 'jt808.alarm']);

/** A word of flags reads as hex; an empty value is said, not left blank. */
function show(name: string, value: number | string | boolean): string {
  if (value === '') return m.parts_text_empty();
  if (typeof value === 'number' && WORDS.has(name))
    return `0x${value.toString(16).padStart(8, '0')}`;
  return String(value);
}
