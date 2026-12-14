// A compiled set run over contiguous messages, oldest first, and a value written as a reading.
import {
  DIGITAL_TYPES,
  type Sensor,
  type SensorDef,
  type SensorKind,
  type SensorType,
  type SensorValidationMode,
} from '@fleetsight-core/contract';
import { calibrate, type Value } from 'fleet-telematics-engine';
import type { CompiledSet } from './compile.js';
import { ON_OFF } from './defaults.js';

/** `null` is "not available". */
export type SensorValue = number | string | null;
/** A message's parameters by name: what a formula's `parameter()` reads. */
export type Params = Record<string, number | string | boolean>;

export interface Input {
  at: Date;
  params: Params;
  /** The keys this message carried; `null` (stored before key sets) counts every key. */
  keys: ReadonlySet<string> | null;
}

const isDigital = (t: SensorKind) => DIGITAL_TYPES.includes(t as SensorType);

/**
 * What prev() remembers between messages: each sensor's and each parameter's last non-null value.
 * In the middle of a history (`known` false) a key the maps do not hold, or a sensor in `unsure`,
 * is not known, and a value that reads one is not decided.
 */
export interface EvalState {
  known: boolean;
  lastSensor: Map<string, SensorValue>;
  lastParam: Map<string, Value>;
  /** Sensors whose last value a message left undecided. */
  unsure: Set<string>;
}

/** Before the first stored message: prev() of anything is null, and that is known. */
export const historyStart = (): EvalState => ({
  known: true,
  lastSensor: new Map(),
  lastParam: new Map(),
  unsure: new Set(),
});

/** Somewhere after the first stored message, with nothing before it read. */
export const midHistory = (): EvalState => ({ ...historyStart(), known: false });

/** Runs every sensor on every input. Nothing before `inputs[0]` is read: `prev()` there is null. */
export function evaluateAlong(set: CompiledSet, inputs: Input[]): Map<string, SensorValue>[] {
  return evaluateFrom(set, inputs, historyStart()).values;
}

/**
 * Runs every sensor on every input from `state`, which it leaves as it ends, so the next run picks
 * up where this one stopped: two runs over consecutive spans equal one run over both. From
 * `midHistory()`, `undecided[i]` holds the sensors whose value at `inputs[i]` read what came
 * before the span; every other value is exact. `missed` says, per sensor, which of that memory
 * (`s:<sensor id>`, `p:<parameter>`) its undecided values read, directly or through a sensor.
 */
export function evaluateFrom(
  set: CompiledSet,
  inputs: Input[],
  state: EvalState,
): {
  values: Map<string, SensorValue>[];
  undecided: Set<string>[];
  missed: Map<string, Set<string>>;
} {
  const points = new Map(
    set.order
      .filter((d) => d.calibration.length >= 2)
      .map((d) => [d.id, d.calibration.map((p) => ({ raw: p.x, value: p.y }))]),
  );
  const { lastSensor, lastParam, unsure } = state;
  const values: Map<string, SensorValue>[] = [];
  const undecided: Set<string>[] = [];
  const missed = new Map<string, Set<string>>();
  for (const { params, keys } of inputs) {
    const now = new Map<string, SensorValue>();
    const open = new Map<string, Set<string>>();
    let reads = new Set<string>();
    const parameter = (n: string): Value =>
      keys === null || keys.has(n) ? (params[n] ?? null) : null;
    const idOf = (n: string) => set.byName.get(n.toLowerCase())?.id ?? '';
    const logic = (id: string): SensorValue => {
      for (const k of open.get(id) ?? []) reads.add(k);
      return now.get(id) ?? set.byId.get(id)?.unavailable ?? null;
    };
    const context = {
      parameter,
      sensor: (n: string) => logic(idOf(n)),
      previous: (n: string) => {
        const id = idOf(n);
        if (unsure.has(id) || (!state.known && !lastSensor.has(id))) reads.add(`s:${id}`);
        return lastSensor.get(id) ?? null;
      },
      previousParameter: (n: string) => {
        if (!state.known && !lastParam.has(n)) reads.add(`p:${n}`);
        return lastParam.get(n) ?? null;
      },
    };
    for (const d of set.order) {
      reads = new Set();
      let v: SensorValue;
      try {
        v = normalise(d.type, set.formulas.get(d.id)?.evaluate(context) ?? null);
      } catch {
        v = null;
      }
      const pts = points.get(d.id);
      if (typeof v === 'number' && pts) v = calibrate(v, pts, { extend: true });
      if (
        typeof v === 'number' &&
        ((d.min !== null && v < d.min) || (d.max !== null && v > d.max))
      ) {
        v = null;
      }
      if (d.validator) v = validate(d.validator.mode, v, logic(d.validator.sensorId));
      now.set(d.id, v);
      if (reads.size > 0) {
        open.set(d.id, reads);
        const all = missed.get(d.id) ?? new Set();
        for (const k of reads) all.add(k);
        missed.set(d.id, all);
      }
    }
    for (const [id, v] of now) {
      // An undecided value may be null or not, so the last value before the next message is unknown.
      if (open.has(id)) {
        unsure.add(id);
        lastSensor.delete(id);
      } else if (v !== null) {
        lastSensor.set(id, v);
        unsure.delete(id);
      }
    }
    for (const n of set.parameters) {
      const p = parameter(n);
      if (p !== null) lastParam.set(n, p);
    }
    values.push(now);
    undecided.push(new Set(open.keys()));
  }
  return { values, undecided, missed };
}

function normalise(type: SensorKind, raw: Value): SensorValue {
  const v = typeof raw === 'boolean' ? (raw ? 1 : 0) : raw;
  if (v === null) return null;
  if (isDigital(type)) {
    const n = typeof v === 'string' ? numeric(v) : null;
    return (n ?? v) ? 1 : 0;
  }
  if (type === 'driver') return String(v);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  return type === 'custom' ? v : numeric(v);
}

const numeric = (s: string): number | null => {
  const n = s.trim() === '' ? Number.NaN : Number(s);
  return Number.isFinite(n) ? n : null;
};

const safe = (n: SensorValue): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

function validate(mode: SensorValidationMode, v: SensorValue, w: SensorValue): SensorValue {
  if (mode === 'fallback') return v ?? w;
  if (w === null || v === null) return null;
  if (mode === 'and') return v && w ? 1 : 0;
  if (mode === 'or') return v || w ? 1 : 0;
  if (mode === 'gate') return w ? v : null;
  if (mode === 'bitAnd') return safe(v) && safe(w) ? Number(BigInt(v) & BigInt(w)) : null;
  if (mode === 'bitOr') return safe(v) && safe(w) ? Number(BigInt(v) | BigInt(w)) : null;
  if (typeof v !== 'number' || typeof w !== 'number') return null;
  if (mode === 'add') return v + w;
  if (mode === 'sub') return v - w;
  if (mode === 'subFrom') return w - v;
  if (mode === 'mul') return v * w;
  if (mode === 'div') return w === 0 ? null : v / w;
  return v === 0 ? null : w / v;
}

/** Whether a formula reads an earlier message, which a page edge has to feed. */
export function usesPrev(set: CompiledSet): boolean {
  // references.parameters does not say which were read through prev(), so the source is asked.
  return [...set.formulas.values()].some(
    (f) => f.references.previous.length > 0 || /\bprev\s*\(/.test(f.source),
  );
}

export function readingOf(def: SensorDef, value: SensorValue, at: Date | null): Sensor {
  const base = { key: def.id, label: def.name, type: def.type, unit: def.unit, icon: def.icon };
  if (value === null) return { ...base, value: 'N/A', at: null, state: null, raw: null };
  const when = at?.toISOString() ?? null;
  if (typeof value === 'string') return { ...base, value, at: when, state: null, raw: null };
  // A digital sensor whose words were cleared, or saved before it had any, still reads On or Off.
  const digital = isDigital(def.type) ? (def.digital ?? ON_OFF)[value ? 'on' : 'off'] : null;
  const word =
    digital ??
    def.intervals.find(
      (i) => (i.from === null || value >= i.from) && (i.to === null || value < i.to),
    );
  const tone = word && word.tone !== 'neutral' ? { tone: word.tone } : {};
  const text = digital ? digital.word : numberText(def, value);
  return { ...base, value: text, at: when, ...tone, state: word?.word ?? null, raw: value };
}

function numberText(def: SensorDef, v: number): string {
  const whole = def.type === 'system' || def.type === 'mileage' || Math.abs(v) >= 100;
  const n = whole ? Math.round(v) : Math.round(v * 10) / 10;
  return `${n}${def.unit === '°' ? '°' : def.unit ? ` ${def.unit}` : ''}`;
}
