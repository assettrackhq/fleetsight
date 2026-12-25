// What the uptime table reads out of online hours by unit and day: a state per day, a verdict per
// camera, and the share of a normal day it recorded.

import type { ReportResult, Unit } from '@/api';
import { hasCamera } from '@/domain/camera';
import type { Pivot } from './pivot';
import { median } from './rows';

export type Health = 'silent' | 'gaps' | 'healthy';
export type Cell = { hours: number; state: 'ok' | 'gap' | 'off' };
export type Camera = {
  unit: string;
  cells: Cell[];
  health: Health;
  /** Days at the end of the window with nothing recorded. */
  silentDays: number;
  /** Hours online against a normal day of the fleet, 0 to 1. */
  uptime: number;
};

/// A day under this share of a normal day counts as a gap: a camera that dropped out for an hour
/// is noise, one that recorded a third of its usual day is worth a look.
const GAP_SHARE = 0.5;

/** The answer without the units that have no camera; a name the fleet no longer has stays. */
export function filmed(result: ReportResult, fleet: Pick<Unit, 'name' | 'cameraChannels'>[]) {
  const bare = new Set(fleet.filter((unit) => !hasCamera(unit)).map((unit) => unit.name));
  return { ...result, rows: result.rows.filter((row) => !bare.has(String(row.unit))) };
}

/**
 * One camera per row of the matrix. A normal day is the fleet's median day with anything recorded,
 * so a fleet that works one shift is not marked down for the night.
 */
export function cameras(pivot: Pivot): Camera[] {
  const normal = median(pivot.cells.flat().filter((hours) => hours > 0)) || 24;
  return pivot.labels.map((unit, at) => {
    const hours = pivot.cells[at] ?? [];
    const cells = hours.map(
      (one): Cell => ({
        hours: one,
        state: one <= 0 ? 'off' : one < normal * GAP_SHARE ? 'gap' : 'ok',
      }),
    );
    let silentDays = 0;
    for (let day = cells.length - 1; day >= 0 && cells[day]?.state === 'off'; day--) silentDays++;
    const health: Health =
      silentDays > 0 ? 'silent' : cells.some((one) => one.state !== 'ok') ? 'gaps' : 'healthy';
    const recorded = hours.reduce((sum, one) => sum + Math.min(one, normal), 0);
    return {
      unit,
      cells,
      health,
      silentDays,
      uptime: hours.length ? recorded / (normal * hours.length) : 0,
    };
  });
}
