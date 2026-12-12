// A tool's arguments from the command line, read against the input schema the server published,
// so the CLI holds no copy of any tool's shape and a field the server dropped is refused here too.

/// The part of a published JSON Schema the CLI reads.
export interface InputSchema {
  type?: string;
  properties?: Record<string, { type?: string | string[]; enum?: unknown[]; description?: string }>;
  required?: string[];
}

/// The flags a command line carries: `--name value`, or `--name` alone as `true`.
export type Flags = Record<string, string | true>;

/// The CLI's own flags on `call`; anything else must be a field of the tool.
const CALL_FLAGS = ['input', 'dry-run', 'force', 'json'] as const;

export type Built = { args: Record<string, unknown> } | { error: string; hint: string };

const isText = (field: { type?: string | string[]; enum?: unknown[] }) =>
  field.type === 'string' ||
  (Array.isArray(field.type) && field.type.length === 1 && field.type[0] === 'string') ||
  (field.enum?.every((value) => typeof value === 'string') ?? false);

/**
 * `--field value` pairs on top of `--input '{…}'`, the flags winning. A text field takes the word
 * as it is; any other field takes JSON, so `--limit 5`, `--rows '[…]'` and `--on false` mean what
 * they say. A flag with no value is `true`.
 */
export function buildArgs(
  tool: string,
  schema: InputSchema,
  flags: Flags,
  input: string | undefined,
): Built {
  const fields = schema.properties ?? {};
  let args: Record<string, unknown> = {};
  if (input !== undefined) {
    try {
      const parsed: unknown = JSON.parse(input);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      args = parsed as Record<string, unknown>;
    } catch {
      return { error: '--input is not a JSON object', hint: `Send \`--input '{"field": …}'\`.` };
    }
  }
  for (const [name, raw] of Object.entries(flags)) {
    if ((CALL_FLAGS as readonly string[]).includes(name)) continue;
    const field = fields[name];
    if (!field) {
      return {
        error: `${tool} has no field --${name}`,
        hint: `Its fields: ${Object.keys(fields).join(', ') || 'none'}. \`fleetsight schema ${tool}\` says what each takes.`,
      };
    }
    if (raw === true || isText(field)) {
      args[name] = raw;
      continue;
    }
    try {
      args[name] = JSON.parse(raw);
    } catch {
      return {
        error: `--${name} is not JSON: ${raw}`,
        hint: `${name} takes ${[field.type ?? 'a value'].flat().join(' or ')}; quote text as JSON.`,
      };
    }
  }
  const missing = (schema.required ?? []).filter((name) => !(name in args));
  if (missing.length > 0) {
    return {
      error: `${tool} needs ${missing.map((name) => `--${name}`).join(', ')}`,
      hint: `\`fleetsight schema ${tool}\` says what each takes.`,
    };
  }
  return { args };
}
