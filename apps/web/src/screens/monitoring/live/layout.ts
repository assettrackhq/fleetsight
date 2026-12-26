// Where a saved layout puts its windows on the wall, and what each of them watches or records.

import type { Layout, Unit } from '@/api';
import { type Box, nextBox } from './place';
import type { Cam } from './wall';

export type PlacedLayout = {
  boxes: Record<string, Box>;
  order: string[];
  watched: Cam[];
  recordings: { unit: Unit; channels: number[] }[];
};

/**
 * The layout's tiles grouped into one window per unit, laid out left to right on a wall of the
 * given width: a unit the fleet does not name keeps no window, and a unit the person may record
 * is recorded rather than watched.
 */
export function placeLayout(
  layout: Layout,
  units: Unit[],
  width: number,
  mayRecord: boolean,
): PlacedLayout {
  const grouped = new Map<string, { channels: number[]; span: 1 | 2 }>();
  for (const tile of layout.tiles) {
    const group = grouped.get(tile.vehicleId) ?? { channels: [], span: 1 };
    if (!group.channels.includes(tile.channel)) group.channels.push(tile.channel);
    if (tile.span > group.span) group.span = tile.span;
    grouped.set(tile.vehicleId, group);
  }
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const placed: PlacedLayout = { boxes: {}, order: [], watched: [], recordings: [] };
  let taken: Box[] = [];
  for (const [id, group] of grouped) {
    const unit = byId.get(id);
    if (!unit) continue;
    const box = nextBox(taken, width, group.span);
    taken = [...taken, box];
    placed.boxes[id] = box;
    placed.order.push(id);
    if (mayRecord) placed.recordings.push({ unit, channels: group.channels });
    else for (const channel of group.channels) placed.watched.push({ vehicleId: id, channel });
  }
  return placed;
}
