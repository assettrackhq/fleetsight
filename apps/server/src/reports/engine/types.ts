import type { Catalog } from '../catalog.js';
import type { Granularity, Source } from '../spec.js';

export type Raw = { [key: string]: unknown; [key: symbol]: unknown };

/// A unit as the reports know it: an id, the name a person reads, and whatever else the install
/// says about it. Every source's attribute fields are read from here, not from the source's rows.
export type Unit = { id: string; name: string; attrs: Raw };
/// `start` and `end` are the window's first and last instant in `zone`, and every day a loader
/// stamps on a row is a day in `zone`. `onDemand` is which of the source's on-demand fields the
/// question reads.
export type Scope = {
  units: Unit[];
  ids: string[];
  start: number;
  end: number;
  zone: string;
  onDemand?: string[];
};

/// One source's rows for the units and the window in scope. Which fields they carry is the
/// catalog's to say; a row names its unit by `unitId` and the engine fills in the unit's attributes.
export type Loader<C> = (scope: Scope, ctx: C) => Promise<Raw[]>;

/// The units a question may be about, sorted by name. No ids is every unit.
export type UnitDirectory<C> = { list: (ids: string[], ctx: C) => Promise<Unit[]> };

export type ReportsOptions<C, S extends string> = {
  catalog: Catalog<S>;
  /// One loader per source the catalog names: the only part of a source that knows the storage.
  loaders: Record<S, Loader<C>>;
  /// Fields a source fills in only for a question that reads them, because filling them in costs
  /// something outside the database: an address is asked of a geocoder.
  onDemand?: Partial<Record<S, string[]>>;
  /** Personal dimensions are an install-supplied port; the report engine stays storage-free. */
  driverRows?: (
    rows: Raw[],
    source: Source,
    selected: ReadonlyMap<string, ReadonlySet<string>> | undefined,
    ctx: C,
  ) => Promise<Raw[]>;
  units: UnitDirectory<C>;
  /// Which units a source is about, for one that is not about every unit: the others are no row of
  /// it, a dense report's filled-in ones included.
  covers?: Partial<Record<S, (unit: Unit) => boolean>>;
  /// How many levels a grouping may have.
  groupLevels: number;
  /// How many time buckets one window may be cut into. The window itself is open — All time is a
  /// question people ask — so this is the bound that keeps an hourly grain over a thousand years
  /// from being a list of labels the process cannot hold.
  mostBuckets: number;
  /// How many days one window may span. Loaders and dense reports walk every day of it, so a
  /// window from year 1 to year 9999 is refused whatever the grain.
  mostDays: number;
};

/// Every widget on a screen may read the same source, so one render loads it once. The promise is
/// kept rather than the rows, so widgets answered side by side share a load still in flight.
export type Memo = { data: Map<string, Promise<Raw[]>>; units: Map<string, Promise<Unit[]>> };
export const newMemo = (): Memo => ({ data: new Map(), units: new Map() });

export const attrsOf = (unit: Unit): Raw => ({ unit: unit.name, unitId: unit.id, ...unit.attrs });

/// A source of one row per unit in scope, for an install whose units are themselves a report.
export const unitRows = (scope: Scope): Raw[] =>
  scope.units.map((unit) => ({ unitId: unit.id, ...unit.attrs }));

/// A level of grouping as the pipeline needs it: which field, how coarse, and whether it is time at
/// all — only a time level can be filled in for a window, and only a unit level has attributes.
export type Level = { field: string; granularity?: Granularity; time: boolean; unit: boolean };
