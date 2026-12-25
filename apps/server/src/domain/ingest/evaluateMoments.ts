// Sensor values at telemetry and N9M event moments share one chronology.
import type { CompiledSet, Params, SensorValue } from '../sensors/index.js';
import type { MessageRow, Moment } from './along.js';
import { namedColumns } from './along.js';
import { inputsFor } from './lookBack.js';
import { runSpan } from './seed.js';

export interface Evaluated {
  moment: Moment;
  values: Map<string, SensorValue>;
  /** Raw detail belongs to the moment that sent it, not to a later empty one. */
  params: Params;
}

/** One evaluation over both kinds of moment; origin identity also separates simultaneous events. */
export async function evaluateMoments(
  ident: string,
  set: CompiledSet | null,
  rows: Moment[],
  teleParams: Params[],
  opts: {
    bounded?: boolean;
    budget?: { left: number };
    captured?: boolean;
    /** N9M evidence charts and all-point exports expose named columns too. */
    columns?: boolean;
  } = {},
): Promise<Evaluated[]> {
  const raw = new Map(
    rows
      .filter((r): r is MessageRow => !('captured' in r))
      .map((moment, i) => [moment, teleParams[i] ?? {}]),
  );
  if (!set)
    return rows.map((moment) => ({
      moment,
      params:
        'captured' in moment
          ? moment.params
          : { ...raw.get(moment), ...(opts.columns === true ? namedColumns(moment) : {}) },
      values: new Map(),
    }));
  const [inputs = []] = await inputsFor([
    { ident, set, rows, captured: opts.captured === true, merged: opts.captured === true },
  ]);
  const { values } = await runSpan(ident, set, inputs, opts);
  const byOrigin = new Map(inputs.map((m, i) => [m.origin, values[i] ?? new Map()]));
  return rows.map((moment) => ({
    moment,
    values: byOrigin.get(moment) ?? new Map(),
    params:
      'captured' in moment
        ? moment.params
        : { ...raw.get(moment), ...(opts.columns === true ? namedColumns(moment) : {}) },
  }));
}
