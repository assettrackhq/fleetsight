// The live wall's saved layouts: a person's own walls, saved under a name, read newest first.
// Saving under a name already used replaces that row, because the console has no overwrite dialog.
import { and, desc, eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { layout } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { isChannelNumber } from './channels.js';

type Tile = { id: string; vehicleId: string; channel: number; span: 1 | 2 };
export type StoredTile = Omit<Tile, 'id'>;

export type SavedLayout = { id: string; name: string; tiles: Tile[]; updatedAt: string };

/// The tiles a request body sends, or the reason they are refused.
export function parseTiles(value: unknown): StoredTile[] | { error: string } {
  if (Array.isArray(value) && value.length > limits.console.mostTiles) {
    return { error: `${limits.console.mostTiles} tiles at the most` };
  }
  const refused = { error: 'a tile is a vehicle and a channel' };
  if (!Array.isArray(value)) return refused;
  const raw: unknown[] = value;
  const kept: StoredTile[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return refused;
    const tile = item as Record<string, unknown>;
    const { vehicleId, channel, span } = tile;
    if (typeof vehicleId !== 'string' || vehicleId === '') return refused;
    if (!isChannelNumber(channel)) return refused;
    kept.push({ vehicleId, channel, span: span === 2 ? 2 : 1 });
  }
  return kept;
}

function read(row: {
  id: string;
  name: string;
  tiles: StoredTile[];
  updatedAt: Date;
}): SavedLayout {
  return {
    id: row.id,
    name: row.name,
    tiles: row.tiles.map((tile) => ({ id: newId(), ...tile })),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function layoutsOf(userId: string): Promise<SavedLayout[]> {
  return (
    await db
      .select(columns(layout))
      .from(layout)
      .where(eq(layout.userId, userId))
      .orderBy(desc(layout.updatedAt))
  ).map(read);
}

export async function saveLayout(
  userId: string,
  name: string,
  tiles: StoredTile[],
): Promise<SavedLayout> {
  const existing = (
    await db
      .select({ id: layout.id })
      .from(layout)
      .where(and(eq(layout.userId, userId), eq(layout.name, name)))
  )[0];

  if (existing) {
    const row = (
      await db
        .update(layout)
        .set({ tiles, updatedAt: new Date() })
        .where(eq(layout.id, existing.id))
        .returning(columns(layout))
    )[0]!;
    return read(row);
  }

  const row = (
    await db
      .insert(layout)
      .values({ id: newId(), userId, name, tiles, updatedAt: new Date() })
      .returning(columns(layout))
  )[0]!;
  return read(row);
}

export async function removeLayout(userId: string, id: string): Promise<boolean> {
  const row = (
    await db
      .delete(layout)
      .where(and(eq(layout.id, id), eq(layout.userId, userId)))
      .returning(columns(layout))
  )[0]!;
  return row !== undefined;
}
