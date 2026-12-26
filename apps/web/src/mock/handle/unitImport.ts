// The demo's import: the same outcomes the server gives, matched by ident, without its transaction.
// A unit it adds has not dialled in yet, so the commissioning table starts with everything waiting.

import type { UnitImported, UnitImportLine, UnitImportRow } from '@routly/contract';
import { DEVICE_KINDS, isDeviceProtocol } from '@routly/contract';
import { back, unit, unitGroups, units } from '../fixtures';

const tracker = (protocol: unknown) => isDeviceProtocol(protocol) && !DEVICE_KINDS[protocol].camera;

export function importAnswer(body: Record<string, unknown>): UnitImported {
  const rows = (Array.isArray(body.rows) ? body.rows : []) as UnitImportRow[];
  const dryRun = body.dryRun === true;
  const seen = new Map<string, number>();
  const newGroups = new Set<string>();
  const lines = rows.map((row, i): UnitImportLine => {
    const ident = (row.ident ?? '').trim();
    const known = units.find((u) => u.ident === ident);
    const line: UnitImportLine = {
      ident,
      outcome: 'error',
      error: null,
      changes: [],
      unitId: known?.id ?? null,
      knocking: Boolean(known?.lastSeenAt),
    };
    const first = seen.get(ident);
    if (!ident) return { ...line, error: 'no ident', unitId: null };
    if (first) return { ...line, error: `the same ident as row ${first}`, unitId: null };
    seen.set(ident, i + 1);
    const ch = row.cameraChannels;
    if (ch !== undefined && (!Number.isInteger(ch) || ch < 0 || ch > 16))
      return { ...line, error: 'channels must be a whole number from 0 to 16', unitId: null };
    const group = row.group?.trim();
    const g = !group
      ? undefined
      : unitGroups.find((x) => x.name.toLowerCase() === group.toLowerCase());
    if (group && !g) newGroups.add(group);
    if (!known) {
      if (dryRun) return { ...line, outcome: 'add' };
      const made = unheard(row.name || row.plate || ident, row.plate ?? '', {
        ident,
        model: row.model ?? '',
        cameraChannels: tracker(row.protocol) ? null : (ch ?? 2) || null,
        expectedProtocol: row.protocol ?? null,
      });
      units.push(made);
      return { ...line, outcome: 'add', unitId: made.id };
    }
    const changes = (['name', 'plate', 'model'] as const).filter(
      (f) => row[f] && row[f] !== known[f],
    ) as string[];
    const count = tracker(known.expectedProtocol ?? known.protocol) ? null : ch || null;
    if (ch !== undefined && count !== known.cameraChannels) changes.push('cameraChannels');
    if (group && !g?.unitIds.includes(known.id)) changes.push('group');
    if (!dryRun) {
      for (const f of ['name', 'plate', 'model'] as const) if (row[f]) known[f] = row[f];
      if (ch !== undefined) known.cameraChannels = count;
      if (g && !g.unitIds.includes(known.id)) g.unitIds.push(known.id);
    }
    return { ...line, outcome: changes.length ? 'update' : 'same', changes };
  });
  return { lines, newGroups: [...newGroups], applied: !dryRun };
}

/// A unit just registered, its device not heard yet: what an import or a new unit adds.
export function unheard(name: string, plate: string, own: Partial<Parameters<typeof unit>[4]>) {
  return unit(`v${units.length + 100}`, name, plate, 'offline', {
    lastSeenAt: null,
    connected: false,
    lastActiveAt: null,
    cameraSd: 'unknown',
    cameraObstructed: false,
    cameraLostChannels: [],
    cameraLastClipAt: null,
    cameraHealthAt: null,
    cameraSdSince: null,
    cameraObstructedSince: null,
    cameraLostSince: {},
    createdAt: back(0),
    ...own,
  });
}
