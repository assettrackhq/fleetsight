// A unit's sensors compiled as one set: every formula parsed once, every name a formula or a
// validator reads resolved, and the set put in an order where a sensor follows what it reads.
import { type SensorDef, type SensorType, SINGLE_TYPES } from '@fleetsight-core/contract';
import {
  CompiledExpression,
  compile,
  ExpressionError,
  type Node,
  type Value,
} from 'fleet-telematics-engine';

/// The engine compares a missing value as a value, so `x != 0` reads 1 for a message without `x`.
/// A sensor reads that as not available: each `==` and `!=` becomes a call to one of these, which
/// the engine hands evaluated operands. The names cannot be parsed from a formula.
const COMPARED: Record<string, (args: Value[]) => Value> = {
  '==': ([a = null, b = null]) => (a === null || b === null ? null : a === b),
  '!=': ([a = null, b = null]) => (a === null || b === null ? null : a !== b),
};
const comparing = (operator: string) => ` ${operator}`;

function nullSafe(node: Node): Node {
  const out: Record<string, unknown> = { ...node };
  for (const [key, child] of Object.entries(node))
    if (Array.isArray(child)) out[key] = child.map((c) => (isNode(c) ? nullSafe(c) : c));
    else if (isNode(child)) out[key] = nullSafe(child);
  const n = out as Node;
  return n.kind === 'binary' && n.operator in COMPARED
    ? ({ kind: 'call', name: comparing(n.operator), args: [n.left, n.right] } as Node)
    : n;
}
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && 'kind' in v;

/// `compile`, with comparisons as a sensor reads them. The engine keeps the tree and its functions
/// private to its types, not at run time.
function compileFormula(source: string): CompiledExpression {
  const base = compile(source, 'mapping') as unknown as {
    ast: Node;
    functions: Record<string, (args: Value[]) => Value>;
  };
  const functions = { ...base.functions };
  for (const [op, fn] of Object.entries(COMPARED)) functions[comparing(op)] = fn;
  return new CompiledExpression(source, nullSafe(base.ast), functions);
}

export interface CompiledSet {
  /** Dependency order: a sensor comes after every sensor its formula or validator reads. */
  order: SensorDef[];
  byId: Map<string, SensorDef>;
  /** Keyed by the lower-cased name: names are unique ignoring case, and `$[fuel]` finds Fuel. */
  byName: Map<string, SensorDef>;
  formulas: Map<string, CompiledExpression>;
  /** Every parameter any formula reads, `prev` ones too. */
  parameters: string[];
}

export function compileSet(defs: SensorDef[]): CompiledSet | { error: string } {
  const formulas = new Map<string, CompiledExpression>();
  for (const d of defs) {
    try {
      formulas.set(d.id, compileFormula(d.formula));
    } catch (e) {
      if (e instanceof ExpressionError) return { error: `${d.name}: ${e.message}` };
      throw e;
    }
  }
  const byId = new Map(defs.map((d) => [d.id, d]));
  const byName = new Map(defs.map((d) => [d.name.toLowerCase(), d]));

  const names = new Set<string>();
  for (const d of defs) {
    const folded = d.name.toLowerCase();
    if (names.has(folded)) return { error: `${d.name}: another sensor has this name` };
    names.add(folded);
  }
  const types = new Set<string>();
  for (const d of defs) {
    if (!SINGLE_TYPES.includes(d.type as SensorType)) continue;
    if (types.has(d.type))
      return { error: `${d.name}: this unit already has a sensor of this type` };
    types.add(d.type);
  }
  const refs = (d: SensorDef) => formulas.get(d.id)?.references ?? { sensors: [], previous: [] };
  for (const d of defs) {
    const { sensors, previous } = refs(d);
    const missing = [...sensors, ...previous].find((n) => !byName.has(n.toLowerCase()));
    if (missing !== undefined)
      return { error: `${d.name}: no sensor named ${missing} on this unit` };
  }
  for (const d of defs) {
    if (d.validator && !byId.has(d.validator.sensorId)) {
      return { error: `${d.name}: the validator is not a sensor of this unit` };
    }
  }

  // prev() reads an earlier message, so it is not an edge: a sensor may read its own past.
  const reads = new Map<string, string[]>();
  for (const d of defs) {
    const ids = refs(d).sensors.map((n) => byName.get(n.toLowerCase())?.id ?? '');
    reads.set(d.id, d.validator ? [...ids, d.validator.sensorId] : ids);
  }
  const placed = new Set<string>();
  const order: SensorDef[] = [];
  for (let moved = true; moved; ) {
    moved = false;
    for (const d of defs) {
      if (placed.has(d.id) || !reads.get(d.id)?.every((id) => placed.has(id))) continue;
      placed.add(d.id);
      order.push(d);
      moved = true;
    }
  }
  if (order.length < defs.length) {
    const left = defs.filter((d) => !placed.has(d.id));
    const looped = left.find((d) => reaches(reads, d.id, d.id)) ?? left[0];
    return { error: `${looped?.name} depends on itself` };
  }

  const parameters = [
    ...new Set(defs.flatMap((d) => formulas.get(d.id)?.references.parameters ?? [])),
  ];
  return { order, byId, byName, formulas, parameters };
}

/** The ids each sensor's formula, `prev` included, and validator read; empty when the set does not
 * compile. */
export function readsOf(defs: SensorDef[]): Map<string, Set<string>> {
  const set = compileSet(defs);
  if ('error' in set) return new Map();
  return new Map(
    defs.map((d) => {
      const refs = set.formulas.get(d.id)?.references;
      const names = [...(refs?.sensors ?? []), ...(refs?.previous ?? [])];
      const ids = names.map((n) => set.byName.get(n.toLowerCase())?.id ?? '');
      return [d.id, new Set(d.validator ? [...ids, d.validator.sensorId] : ids)];
    }),
  );
}

/** Whether `to` is read, directly or through others, by `from`. */
function reaches(reads: Map<string, string[]>, from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [...(reads.get(from) ?? [])];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(reads.get(id) ?? []));
  }
  return false;
}
