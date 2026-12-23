// The units this person reads speeds, distances, volumes and temperatures in. Theirs, not the
// install's: every pick takes effect across the open console at once, and is kept for the account
// as soon as it changes. There is no Save button.

import type { Measurement } from '@routly/contract';
import { DISTANCES, SPEEDS, TEMPERATURES, VOLUMES } from '@routly/contract/plain';
import { useState } from 'react';
import { chooseMeasurement, useMeasurement } from '@/app/measurement';
import { Droplet, Gauge, Ruler, Thermometer } from '@/components/icons';
import { Problem } from '@/components/ui/notice';
import { PickRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

const SPEED_LABEL: Record<Measurement['speed'], () => string> = {
  kmh: m.settings_select_kilometres_per_hour,
  mph: m.settings_select_miles_per_hour,
};

const DISTANCE_LABEL: Record<Measurement['distance'], () => string> = {
  km: m.settings_select_kilometres,
  mi: m.settings_select_miles,
};

const VOLUME_LABEL: Record<Measurement['volume'], () => string> = {
  l: m.settings_select_litres,
  gal: m.settings_select_gallons,
};

const TEMPERATURE_LABEL: Record<Measurement['temperature'], () => string> = {
  c: m.settings_select_celsius,
  f: m.settings_select_fahrenheit,
};

export function MeasurementRows() {
  const reading = useMeasurement();
  const [error, setError] = useState<string | null>(null);
  const keep = (change: Partial<Measurement>) => {
    setError(null);
    void chooseMeasurement(change).catch(() => setError(m.settings_error_measurement_save()));
  };
  return (
    <>
      <Problem error={error} />
      <PickRow
        icon={Gauge}
        label={m.common_term_speed()}
        options={SPEEDS.map((value) => ({ value, label: SPEED_LABEL[value]() }))}
        value={reading.speed}
        onChange={(speed) => keep({ speed: speed as Measurement['speed'] })}
      />
      <PickRow
        icon={Ruler}
        label={m.common_term_distance()}
        options={DISTANCES.map((value) => ({ value, label: DISTANCE_LABEL[value]() }))}
        value={reading.distance}
        onChange={(distance) => keep({ distance: distance as Measurement['distance'] })}
      />
      <PickRow
        icon={Droplet}
        label={m.common_term_volume()}
        options={VOLUMES.map((value) => ({ value, label: VOLUME_LABEL[value]() }))}
        value={reading.volume}
        onChange={(volume) => keep({ volume: volume as Measurement['volume'] })}
      />
      <PickRow
        icon={Thermometer}
        label={m.common_term_temperature()}
        options={TEMPERATURES.map((value) => ({ value, label: TEMPERATURE_LABEL[value]() }))}
        value={reading.temperature}
        onChange={(temperature) => keep({ temperature: temperature as Measurement['temperature'] })}
      />
    </>
  );
}
