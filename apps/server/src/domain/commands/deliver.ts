import type { CommandState } from '@fleetsight-core/contract';
import { and, eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { type UnitCommandRow, unitCommand } from '../../db/schema.js';
import { askGateway } from '../../infra/gateway.js';

type Said = { text?: string; rttMs?: number; error?: string; code?: string };

export async function deliver(
  row: UnitCommandRow,
  ident: string,
  now = new Date(),
): Promise<CommandState> {
  const claimed = await db
    .update(unitCommand)
    .set({ state: 'sent', sentAt: now })
    .where(and(eq(unitCommand.id, row.id), eq(unitCommand.state, 'queued')))
    .returning({ id: unitCommand.id });
  if (claimed.length === 0) {
    const current = (
      await db
        .select({ state: unitCommand.state })
        .from(unitCommand)
        .where(eq(unitCommand.id, row.id))
    )[0];
    return current?.state ?? row.state;
  }

  const answer = await askGateway(ident, '/command', {
    name: row.name,
    properties: row.properties,
  });
  if (answer === null) {
    await db
      .update(unitCommand)
      .set({ state: 'queued', sentAt: null })
      .where(eq(unitCommand.id, row.id));
    return 'queued';
  }

  const said = (await answer.json().catch(() => ({}))) as Said;

  if (answer.status === 200) {
    await db
      .update(unitCommand)
      .set({
        state: 'answered',
        reply: said.text ?? null,
        rttMs: said.rttMs ?? null,
        error: null,
        answeredAt: now,
      })
      .where(eq(unitCommand.id, row.id));
    return 'answered';
  }

  if (answer.status === 409 && said.code === 'not_connected') {
    await db
      .update(unitCommand)
      .set({ state: 'queued', sentAt: null })
      .where(eq(unitCommand.id, row.id));
    return 'queued';
  }

  // 409 past not_connected is the device saying no (unsupported, refused): sending it again is no use.
  if (answer.status === 400 || answer.status === 409) {
    await db
      .update(unitCommand)
      .set({ state: 'failed', error: said.error ?? null })
      .where(eq(unitCommand.id, row.id));
    return 'failed';
  }

  const attempts = row.attempts + 1;
  const gaveUp = attempts >= limits.commands.attempts;
  await db
    .update(unitCommand)
    .set({
      state: gaveUp ? 'failed' : 'queued',
      attempts,
      error: said.error ?? null,
      sentAt: gaveUp ? now : null,
    })
    .where(eq(unitCommand.id, row.id));
  return gaveUp ? 'failed' : 'queued';
}
