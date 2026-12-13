// A compiled set run over contiguous messages, oldest first, and a value written as a reading.
import {
  DIGITAL_TYPES,
  type SensorDef,
  type SensorIcon,
  type SensorKind,
  type SensorTone,
  type SensorType,
  type SensorValidationMode,
} from '@fleetsight-core/contract';
import { calibrate, type Value } from 'fleet-telematics-engine';
import type { CompiledSet } from './compile.js';

/** `null` is "not available". */
export type SensorValue = number | string | null;
type Params = Record<string, number | string | boolean>;

export interface Input {
  at: Date;
  params: Params;
  /** The keys this message carried; `null` (stored before key sets) counts every key. */
  keys: ReadonlySet<string> | null;
}

const isDigital = (t: SensorKind) => DIGITAL_TYPES.includes(t as SensorType);

/** Runs every sensor on every input. Nothing before `inputs[0]` is read: `prev()` there is null. */
export function evaluateAlong(set: CompiledSet, inputs: Input[]): Map<string, SensorValue>[] {
  const points = new Map(
    set.order
      .filter((d) => d.calibration.length >= 2)
      .map((d) => [d.id, d.calibration.map((p) => ({ raw: p.x, value: p.y }))]),
  );
  const lastSensor = new Map<string, SensorValue>();
  const lastParam = new Map<string, Value>();
  const out: Map<string, SensorValue>[] = [];
  for (const { params, keys } of inputs) {
    const now = new Map<string, SensorValue>();
    const parameter = (n: string): Value =>
      keys === null || keys.has(n) ? (params[n] ?? null) : null;
    const logic = (id: string): SensorValue => now.get(id) ?? set.byId.get(id)?.unavailable ?? null;
    const idOf = (n: string) => set.byName.get(n.toLowerCase())?.id ?? '';
    const context = {
      parameter,
      sensor: (n: string) => logic(idOf(n)),
      previous: (n: string) => lastSensor.get(idOf(n)) ?? null,
      previousParameter: (n: string) => lastParam.get(n) ?? null,
    };
    for (const d of set.order) {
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
    }
    for (const [id, v] of now) if (v !== null) lastSensor.set(id, v);
    for (const n of set.parameters) {
      const p = parameter(n);
      if (p !== null) lastParam.set(n, p);
    }
    out.push(now);
  }
  return out;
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

/** Lives until the contract `Sensor` takes this shape. */
export type SensorReading = {
  key: string;
  label: string;
  value: string;
  at: string | null;
  type: SensorKind;
  unit: string;
  icon: SensorIcon;
  tone?: SensorTone;
  state: string | null;
  raw: number | null;
};

export function readingOf(def: SensorDef, value: SensorValue, at: Date | null): SensorReading {
  const base = { key: def.id, label: def.name, type: def.type, unit: def.unit, icon: def.icon };
  if (value === null) return { ...base, value: 'N/A', at: null, state: null, raw: null };
  const when = at?.toISOString() ?? null;
  if (typeof value === 'string') return { ...base, value, at: when, state: null, raw: null };
  const digital = def.digital && isDigital(def.type) ? def.digital[value ? 'on' : 'off'] : null;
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
