// One message as the device sent it: time and place, the sensors, then the raw parameters.
// A pane, the unit page and an event's thread all show the same message, so it lives here.

import { type Message, type Messages, type Unit, useLoad } from '@/api';
import { Fact } from '@/components/ui/card';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { PaneSection } from '@/components/ui/panel';
import { HOUR_S, MINUTE_S, SECOND_MS } from '@/domain/time';
import { atExact, coords, dist, speed } from '@/format';
import { m } from '@/paraglide/messages.js';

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
  const raw = Object.entries(msg.params).sort(([x], [y]) => x.localeCompare(y));
  const late = delay(msg);
  const valid = msg.params['position.valid'] === true;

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
              msg.params['engine.ignition.status'] ? m.common_badge_on() : m.common_badge_off()
            }
          />
          <Fact label={m.common_term_satellites()} value={String(msg.position.satellites ?? '—')} />
          <Fact
            label={m.common_term_signal()}
            value={String(msg.params['gsm.signal.level'] ?? '—')}
          />
          <Fact
            label={m.common_term_odometer()}
            value={dist(Number(msg.params['vehicle.mileage'] ?? 0))}
          />
        </dl>
      </PaneSection>
      <PaneSection
        title={m.parts_panel_raw_data({ count: raw.length + (msg.alarms.length ? 1 : 0) })}
      >
        {raw.length === 0 && msg.alarms.length === 0 ? (
          <p className="px-4 py-3 text-label text-muted-foreground">{m.common_badge_none()}</p>
        ) : (
          <Params
            list={[
              ...raw,
              ...(msg.alarms.length ? [['alarms', msg.alarms.join(', ')] as const] : []),
            ]}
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

/** A word is a set of flags, so it reads as hex; an empty value is said, not left blank. */
function show(name: string, value: number | string | boolean): string {
  if (value === '') return m.parts_text_empty();
  if (typeof value === 'number' && name.endsWith('.bitmask'))
    return `0x${value.toString(16).padStart(8, '0')}`;
  return String(value);
}
