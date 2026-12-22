import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { latestReadings, sensorSeries } from '../../domain/ingest/index.js';
import { listSensors } from '../../domain/sensors/index.js';
import { noUnit } from '../common.js';
import { READ, type ToolShape } from '../shapes.js';
import { fail, ok } from '../wire.js';
import { schemas } from './schemas.js';

export const SENSOR_READS: Record<string, ToolShape> = {
  read_sensors: {
    title: 'Read a unit\u2019s sensors',
    input: schemas.read_sensors,
    annotations: READ,
    run: async (input) => {
      // Readings are in each sensor's own unit; the MCP boundary converts them to the owner's.
      const id = String(input.unitId ?? '');
      const rawFrom = input.from as string | undefined;
      if (rawFrom === undefined) {
        const last = await latestReadings(id);
        if (last === null) {
          return noUnit(id);
        }
        return ok(
          last.length === 0
            ? 'No message from this unit yet.'
            : `${last.length} sensors, each at its last valid value.`,
          { readings: last },
        );
      }
      const from = Date.parse(rawFrom);
      const to = input.to === undefined ? Date.now() : Date.parse(String(input.to));
      if (Number.isNaN(from) || Number.isNaN(to)) {
        return fail(
          'bad_request',
          'from and to are ISO timestamps',
          'Send `2026-01-02T00:00:00Z`, or leave both out for the last reading.',
        );
      }
      if (to - from > limits.sensors.longestWindow) {
        return fail(
          'bad_request',
          `a series reaches ${Math.round(limits.sensors.longestWindow / DAY_MS)} days at the most`,
          'Ask for a shorter window, or run a report for the whole period instead.',
        );
      }
      const series = await sensorSeries(id, from, to);
      if (series === null) {
        return noUnit(id);
      }
      if ('error' in series)
        return fail(
          'too_many',
          series.error,
          'Ask for a shorter window: bring from and to closer together.',
        );
      return ok(
        `${series.points.length} point${series.points.length === 1 ? '' : 's'} over ${series.sensors.length} sensors.`,
        series,
      );
    },
  },

  list_sensor_config: {
    title: 'A unit\u2019s sensor setup',
    input: schemas.list_sensor_config,
    annotations: READ,
    run: async (input) => {
      const id = String(input.unitId ?? '');
      const listed = await listSensors(id);
      if (listed === null) return noUnit(id);
      return ok(`${listed.sensors.length} sensors on this unit.`, listed);
    },
  },
};
