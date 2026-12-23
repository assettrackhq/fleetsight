// Where a refusal points and what is accepted there, in words a person or a model can act on.
// The reports engine has no storage in it, so this stays plain data and text.
import type { z } from 'zod';

export type Path = (string | number)[];

/// What the compiler's `parseSpec` answers when a spec is refused. The metadata rides along
/// without being enumerable, so the object still serializes as `{ error }` for callers written
/// against it, while a dashboard builds its path-first sentence from it.
export type SpecBad = {
  error: string;
  path?: Path;
  /// What is accepted at `path`, in plain words.
  accepted?: string;
  /// The `describe_schema` shape that lists what is accepted there.
  schema?: string;
};

/// What a dashboard definition refusal carries: the sentence every caller sees and, where a tool
/// can carry one, the hint naming what to read instead. Routes keep only `error`.
export type Refusal = { error: string; hint?: string };

export const bad = (error: string, path: Path, accepted: string, schema = 'report'): SpecBad => {
  const refusal: SpecBad = { error };
  Object.defineProperties(refusal, {
    path: { value: path, enumerable: false },
    accepted: { value: accepted, enumerable: false },
    schema: { value: schema, enumerable: false },
  });
  return refusal;
};

/// A path as a reader writes it: `cards[0].config.widget.query.metrics[0].field`.
export const pathText = (path: readonly (string | number)[]): string =>
  path.reduce<string>(
    (text, step) =>
      typeof step === 'number' ? `${text}[${step}]` : text === '' ? step : `${text}.${step}`,
    '',
  );

/// What the MCP hint says to read instead of guessing.
export function hintFor(schema: string): string {
  return schema === 'report'
    ? "Call `describe_schema({ of: 'report' })` for every source and field a query takes; `describe_schema({ of: 'dashboard' })` lists a definition's shape."
    : "Call `describe_schema({ of: 'dashboard' })` for the keys, views and layout a definition takes.";
}

/// A refusal for a check made after parsing: a path from the root of the definition and what is
/// accepted there.
export const refusalAt = (path: string, accepted: string, schema = 'dashboard'): Refusal => ({
  error: path === '' ? `expected ${accepted}` : `${path}: expected ${accepted}`,
  hint: hintFor(schema),
});

/// A compiler refusal placed under a base path of the dashboard definition.
export const specRefusal = (bad: SpecBad, base: string, hint: string): Refusal => {
  const at = bad.path?.length ? `${base}.${pathText(bad.path)}` : base;
  const accepted = bad.accepted ?? bad.error;
  return { error: at === '' ? `expected ${accepted}` : `${at}: expected ${accepted}`, hint };
};

type SchemaNode = {
  shape?: Record<string, SchemaNode>;
  unwrap?: () => SchemaNode;
  _zod?: {
    def?: {
      type?: string;
      element?: SchemaNode;
      shape?: Record<string, SchemaNode>;
    };
  };
};

/// Strips wrappers such as optional or refine until an object or list is reached: a list stops
/// here so the step that indexes it can read its element.
const lift = (node: SchemaNode | undefined): SchemaNode | undefined => {
  let one = node;
  for (let steps = 0; steps < 8 && one; steps += 1) {
    const type = one._zod?.def?.type;
    if (!type || type === 'object' || type === 'array') return one;
    if (typeof one.unwrap === 'function') one = one.unwrap();
    else return one;
  }
  return one;
};

/// The keys an object schema accepts at a path, so an unknown key can say what belongs there
/// rather than repeating Zod's "Unrecognized key(s) in object".
const keysAt = (root: unknown, path: readonly (string | number)[]): string[] | undefined => {
  let node = lift(root as SchemaNode);
  for (const step of path) {
    if (!node) return undefined;
    if (typeof step === 'number') node = lift(node._zod?.def?.element);
    else node = lift((node.shape ?? node._zod?.def?.shape)?.[step]);
  }
  node = lift(node);
  const shape = node?.shape ?? node?._zod?.def?.shape;
  return shape ? Object.keys(shape) : undefined;
};

type IssueShape = {
  code: string;
  path: PropertyKey[];
  message: string;
  keys?: string[];
  values?: unknown[];
  expected?: string;
  origin?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
};

const EXPECTED: Record<string, string> = {
  string: 'a string',
  number: 'a number',
  int: 'a whole number',
  array: 'a list',
  object: 'an object',
  boolean: 'true or false',
};

/// What is accepted, as a plain phrase after "expected".
const acceptedOf = (issue: IssueShape): string => {
  switch (issue.code) {
    case 'invalid_value':
      return `one of ${(issue.values ?? []).map(String).join(', ')}`;
    case 'invalid_type':
      return EXPECTED[issue.expected ?? ''] ?? `a ${issue.expected ?? 'value'}`;
    case 'too_small':
    case 'too_big': {
      const amount = issue.code === 'too_small' ? issue.minimum : issue.maximum;
      const side = issue.code === 'too_small' ? 'at least' : 'at most';
      const count = amount === undefined ? '' : String(amount);
      if (issue.origin === 'string') return `${side} ${count} character${count === '1' ? '' : 's'}`;
      if (issue.origin === 'array') return `${side} ${count} item${count === '1' ? '' : 's'}`;
      return `a number ${side} ${count}`;
    }
    default:
      return issue.message;
  }
};

/**
 * The first thing wrong with a value: its path and what is accepted there, never a raw Zod
 * message. The root schema is walked only to name the keys an unknown-key refusal leaves out.
 */
export function issueRefusal(error: z.ZodError, root: z.ZodType, schema = 'dashboard'): Refusal {
  const issue = error.issues[0] as unknown as IssueShape | undefined;
  const hint = hintFor(schema);
  if (!issue) return { error: `expected a ${schema} definition`, hint };
  const path = issue.path.filter(
    (step): step is string | number => typeof step === 'string' || typeof step === 'number',
  );
  if (issue.code === 'unrecognized_keys') {
    const keys = issue.keys ?? [];
    const known = keysAt(root, path);
    const where = keys[0] === undefined ? pathText(path) : pathText([...path, keys[0]]);
    const extra = keys.length > 1 ? ` (also ${keys.slice(1).join(', ')})` : '';
    const accepted = known ? `one of ${known.join(', ')}` : 'a key the shape takes';
    const head = where === '' ? '' : `${where}: `;
    return { error: `${head}not accepted here${extra}; expected ${accepted}`, hint };
  }
  const where = pathText(path);
  const accepted = acceptedOf(issue);
  return { error: where === '' ? `expected ${accepted}` : `${where}: expected ${accepted}`, hint };
}
