// Flags of the load command. Every number has a default, so `pnpm --filter @routly/server load`
// runs the whole load on the sizes the baseline in docs/performance.md was taken with.

export interface LoadOptions {
  units: number;
  days: number;
  seed: number;
  batches: number;
  perBatch: number;
  everyS: number;
  samples: number;
  /// The reference moment the load calls now; the history and replay are laid out behind it.
  at: number;
  json: boolean;
}

/// A fixed reference date, so the same command seeds the same days whenever it is run.
export const BASELINE_AT = '2026-12-23T16:00:00Z';

const DEFAULTS: LoadOptions = {
  units: 12,
  days: 30,
  seed: 20_261_206,
  batches: 120,
  perBatch: 100,
  everyS: 10,
  samples: 12,
  at: Date.parse(BASELINE_AT),
  json: false,
};

const timestamp = (raw: string): number => {
  const value = Date.parse(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`--at must be an ISO 8601 date or timestamp, got ${raw}`);
  }
  return value;
};

const positive = (name: string, raw: string): number => {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`--${name} must be a whole number above zero, got ${raw}`);
  }
  return value;
};

export function parseOptions(argv: string[]): LoadOptions {
  const options = { ...DEFAULTS };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at] ?? '';
    /// pnpm keeps the `--` that separates its own flags from the script's when it forwards them.
    if (arg === '--') continue;
    if (arg === '--json') {
      options.json = true;
      continue;
    }
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`);
    const name = arg.slice(2);
    const raw = argv[at + 1];
    if (raw === undefined || raw.startsWith('--')) throw new Error(`--${name} needs a value`);
    at += 1;
    switch (name) {
      case 'units':
        options.units = positive(name, raw);
        break;
      case 'days':
        options.days = positive(name, raw);
        break;
      case 'seed':
        options.seed = positive(name, raw);
        break;
      case 'batches':
        options.batches = positive(name, raw);
        break;
      case 'per':
        options.perBatch = positive(name, raw);
        break;
      case 'every':
        options.everyS = positive(name, raw);
        break;
      case 'samples':
        options.samples = positive(name, raw);
        break;
      case 'at':
        options.at = timestamp(raw);
        break;
      default:
        throw new Error(`unknown flag: --${name}`);
    }
  }
  return options;
}
