import {
  can,
  displacedBy,
  type Role,
  type UnitCommand,
  type UnitCommandBody,
} from '@routly/contract';
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import {
  commandTemplateRun,
  commandTemplateTarget,
  type UnitCommandRow,
  unitCommand,
  unitGroup,
  vehicle,
} from '../../db/schema.js';
import { writeAudit } from '../../infra/audit.js';
import { gatewayConfigured } from '../../infra/gateway.js';
import { newId } from '../../infra/id.js';
import { atomically, lockKey } from '../core/index.js';
import { deliver, notTaken } from './deliver.js';

/// The recipient ID is dispatch metadata, not public command history: every role may read the
/// history, while driver records and their display notes need drivers.read. API keys omit the role.
function visibleProperties(row: UnitCommandRow, role?: Role): UnitCommandRow['properties'] {
  if (row.name !== 'device.message') return row.properties;
  const visible = { ...row.properties };
  delete visible.driverId;
  if (role === undefined || !can(role, 'drivers.read')) delete visible.text;
  return visible;
}

type Named = { id: string; name: string } | null;
export type CommandRow = UnitCommandRow & { template: Named; group: Named };

/// The rows with the template and the group each was sent from, read once for all of them.
export async function withTemplates(rows: UnitCommandRow[]): Promise<CommandRow[]> {
  const targets = rows.flatMap((row) => row.templateTargetId ?? []);
  const runs = targets.length
    ? await db
        .select({
          targetId: commandTemplateTarget.id,
          template: { id: commandTemplateRun.templateId, name: commandTemplateRun.templateName },
          group: { id: unitGroup.id, name: unitGroup.name },
        })
        .from(commandTemplateTarget)
        .innerJoin(commandTemplateRun, eq(commandTemplateRun.id, commandTemplateTarget.runId))
        .leftJoin(unitGroup, eq(unitGroup.id, commandTemplateRun.groupId))
        .where(inArray(commandTemplateTarget.id, targets))
    : [];
  const byTarget = new Map(runs.map((run) => [run.targetId, run]));
  return rows.map((row) => {
    const run = byTarget.get(row.templateTargetId ?? '');
    return { ...row, template: run?.template ?? null, group: run?.group ?? null };
  });
}

/// What an audit row says of the template a command came from; nothing for a direct one.
export const templateDetail = ({ template }: Pick<UnitCommand, 'template'>) =>
  template ? { templateId: template.id, templateName: template.name } : {};

const answerOne = async (row: UnitCommandRow, role?: Role) =>
  commandAnswer((await withTemplates([row]))[0]!, role);

export function commandAnswer(row: CommandRow, role?: Role): UnitCommand {
  return {
    id: row.id,
    vehicleId: row.vehicleId,
    name: row.name,
    properties: visibleProperties(row, role),
    state: row.state,
    attempts: row.attempts,
    askedBy: row.askedByName,
    template: row.template,
    group: row.group,
    removedBy: row.removedByName,
    reply: row.reply,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    sentAt: row.sentAt?.toISOString() ?? null,
    answeredAt: row.answeredAt?.toISOString() ?? null,
    rttMs: row.rttMs,
  };
}

/// Who sends a command: also who answers for the one it pushes out of a full queue.
export type Sender = { id: string; name: string; ip?: string; role?: Role };

export async function enqueueCommand(
  vehicleId: string,
  body: UnitCommandBody,
  by: Sender | null,
  now?: Date,
  templateTargetId?: string,
): Promise<UnitCommand | null> {
  const found = (
    await db
      .select({ connected: vehicle.connected, ident: vehicle.ident, protocol: vehicle.protocol })
      .from(vehicle)
      .where(eq(vehicle.id, vehicleId))
  )[0];
  if (!found) return null;
  /// It never goes out, so it takes no place in the queue from one that does.
  const refused = notTaken(found.protocol, body.name);
  const made = await atomically(async () => {
    /// One sender at a time per unit, or two at once would both find the last free place.
    await lockKey(`commands:${vehicleId}`);
    const open = await db
      .select()
      .from(unitCommand)
      .where(
        and(eq(unitCommand.vehicleId, vehicleId), inArray(unitCommand.state, ['queued', 'sent'])),
      )
      .orderBy(asc(unitCommand.createdAt), asc(unitCommand.id));
    const id = newId();
    if (!refused) await makeRoom(open, body, by, id);
    /// Later than every open command, so the order of the rows is the order of the sends even
    /// within a millisecond or on a clock set back.
    const last = open.at(-1)?.createdAt.getTime() ?? 0;
    const [row] = await db
      .insert(unitCommand)
      .values({
        id,
        vehicleId,
        name: body.name,
        properties: 'properties' in body ? body.properties : {},
        state: refused ? 'failed' : 'queued',
        error: refused,
        attempts: 0,
        askedBy: by?.id ?? null,
        askedByName: by?.name ?? null,
        templateTargetId,
        createdAt: now ?? new Date(Math.max(Date.now(), last + 1)),
      })
      .returning();
    return row!;
  });

  return await answerOne(
    !refused && gatewayConfigured() && found.connected ? await deliver(made, found, now) : made,
    by?.role,
  );
}

/// Takes out of the unit's queue what the command `next` displaces, each with its reason, and
/// writes who pushed the dropped ones out. A command claimed since it was read is on its way and
/// stays, except a switch of the same output: only the latest wish for an output counts, and a
/// cancelled one cannot come back into the queue with an offline answer.
async function makeRoom(
  open: UnitCommandRow[],
  body: UnitCommandBody,
  by: Sender | null,
  next: string,
): Promise<void> {
  const waiting = open.filter((row) => row.state === 'queued');
  const { dropped } = displacedBy(waiting, body, limits.commands.waiting);
  const { replaced } = displacedBy(open, body, limits.commands.waiting);
  const cancel = (rows: UnitCommandRow[], states: UnitCommandRow['state'][], error: string) =>
    db
      .update(unitCommand)
      .set({ state: 'cancelled', error })
      .where(
        and(
          inArray(
            unitCommand.id,
            rows.map((row) => row.id),
          ),
          inArray(unitCommand.state, states),
        ),
      )
      .returning();
  if (replaced.length)
    await cancel(replaced, ['queued', 'sent'], 'replaced by a newer switch of this output');
  if (!dropped.length) return;
  for (const row of await withTemplates(await cancel(dropped, ['queued'], 'queue full')))
    await writeAudit({
      actorId: by?.id,
      actorName: by?.name,
      ip: by?.ip,
      action: 'unit.command.dropped',
      target: row.vehicleId,
      detail: {
        commandId: row.id,
        name: row.name,
        ...templateDetail(row),
        reason: 'queue full',
        askedBy: row.askedByName,
        by: next,
      },
    });
}

/// The queued ones first and the newest first within both, a page at a time, with the whole queue
/// in the order it goes out.
export async function listCommands(
  vehicleId: string,
  window: { offset: number; limit: number },
  role?: Role,
): Promise<{
  commands: UnitCommand[];
  waiting: UnitCommand[];
  waitingLimit: number;
  total: number;
}> {
  const mine = eq(unitCommand.vehicleId, vehicleId);
  const queued = eq(unitCommand.state, 'queued');
  const [page, line, [counted]] = await Promise.all([
    db
      .select()
      .from(unitCommand)
      .where(mine)
      .orderBy(desc(queued), desc(unitCommand.createdAt), desc(unitCommand.id))
      .offset(window.offset)
      .limit(window.limit),
    db
      .select()
      .from(unitCommand)
      .where(and(mine, queued))
      .orderBy(asc(unitCommand.createdAt), asc(unitCommand.id)),
    db.select({ n: count() }).from(unitCommand).where(mine),
  ]);
  const answers = (await withTemplates([...page, ...line])).map((row) => commandAnswer(row, role));
  return {
    commands: answers.slice(0, page.length),
    waiting: answers.slice(page.length),
    waitingLimit: limits.commands.waiting,
    total: counted?.n ?? 0,
  };
}
