import type { ReactNode } from 'react';
import { type Sensors, type Unit, useLoad, type VinInfo } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Loading } from '@/components/domain/modules/parts.js';
import { SensorValue } from '@/components/domain/sensors/look';
import { Fact } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { sensorsOf } from '@/domain/camera';
import { sensorText } from '@/domain/measure';
import { dist, hours } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** The unit's latest readings, with what stands in for them while they load, fail or are none. */
function Readings({
  unit,
  children,
}: {
  unit: Unit;
  children: (sensors: Sensors['sensors']) => ReactNode;
}) {
  const { data, error } = useLoad<Sensors>(`/vehicles/${unit.id}/sensors`, POLL_MS.steady);
  if (!data)
    return error ? (
      <div className="px-4 py-2">
        <Problem error={error} />
      </div>
    ) : (
      <Loading n={5} />
    );
  const sensors = sensorsOf(unit, data.sensors);
  if (sensors.length === 0) return <EmptyState title={m.common_empty_no_sensor_readings()} />;
  return (
    <>
      {error ? (
        <div className="px-4 py-2">
          <Problem error={error} />
        </div>
      ) : null}
      {children(sensors)}
    </>
  );
}

export function SensorsModule({
  unit,
  picked,
  onSensor,
}: {
  unit: Unit;
  picked: string[];
  onSensor: (key: string) => void;
}) {
  return (
    <Readings unit={unit}>
      {(sensors) => (
        <ul className="text-body">
          {sensors.map((sensor) => (
            <li
              key={sensor.key}
              className={cn(
                'flex items-center border-b border-border/60 transition-colors last:border-b-0',
                picked.includes(sensor.key) ? 'bg-accent/10' : 'hover:bg-muted',
              )}
            >
              {/* A click charts it; picked reads as a tint, with no mark that pushes the name along. */}
              <button
                type="button"
                onClick={() => onSensor(sensor.key)}
                aria-pressed={picked.includes(sensor.key)}
                className="flex min-w-0 flex-1 items-center justify-between gap-3 px-4 py-2 text-left"
              >
                <span
                  className={cn(
                    'shrink-0',
                    picked.includes(sensor.key)
                      ? 'font-medium text-foreground'
                      : 'text-muted-foreground',
                  )}
                >
                  {sensor.label}
                </span>
                <SensorValue reading={sensor} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Readings>
  );
}

/** Every reading as a plain row, each value copying as it reads. */
export function SensorFacts({ unit }: { unit: Unit }) {
  return (
    <Readings unit={unit}>
      {(sensors) => (
        <dl className="text-body">
          {sensors.map((sensor) => (
            <Fact
              key={sensor.key}
              label={sensor.label}
              value={<SensorValue reading={sensor} />}
              copy={sensor.state ?? sensorText(sensor.raw, sensor.unit, sensor.value, sensor.type)}
            />
          ))}
        </dl>
      )}
    </Readings>
  );
}

/** The vehicle, not the tracker: what the unit's page says it is, and what its VIN says. */
export function ProfileModule({ unit }: { unit: Unit }) {
  const { data, error } = useLoad<VinInfo>(unit.vin ? `/vehicles/${unit.id}/vin` : null);
  const v = data?.vehicle;
  return (
    <dl className="text-body">
      <Fact label={m.common_term_name()} value={unit.name} copy={unit.name} />
      <Fact
        label={m.common_term_plate()}
        value={unit.plate || '—'}
        copy={unit.plate || undefined}
      />
      <Fact label={m.common_term_vin()} value={unit.vin || '—'} copy={unit.vin || undefined} />
      {error ? (
        <div className="px-4 py-2">
          <Problem error={error} />
        </div>
      ) : unit.vin && !data ? (
        <Loading n={3} />
      ) : null}
      {v ? (
        <>
          <Fact label={m.common_term_make()} value={v.make || '—'} copy={v.make || undefined} />
          <Fact label={m.common_term_model()} value={v.model || '—'} copy={v.model || undefined} />
          <Fact
            label={m.monitoring_term_year()}
            value={v.year || '—'}
            copy={v.year ? String(v.year) : undefined}
          />
          {v.body ? <Fact label={m.monitoring_term_body()} value={v.body} copy={v.body} /> : null}
          {v.fuel ? <Fact label={m.common_term_fuel()} value={v.fuel} copy={v.fuel} /> : null}
          {v.engine ? (
            <Fact label={m.common_term_engine()} value={v.engine} copy={v.engine} />
          ) : null}
          {v.country ? (
            <Fact label={m.monitoring_term_built_in()} value={v.country} copy={v.country} />
          ) : null}
        </>
      ) : null}
    </dl>
  );
}

export function CountersModule({ unit }: { unit: Unit }) {
  return (
    <dl className="text-body">
      <Fact
        label={m.common_term_odometer()}
        value={dist(unit.odometerKm)}
        copy={dist(unit.odometerKm)}
      />
      <Fact
        label={m.common_term_engine_hours()}
        value={hours(unit.engineHours)}
        copy={hours(unit.engineHours)}
      />
    </dl>
  );
}
