// A template belongs to the organisation. Its author and last editor are kept as names because
// the snapshot must survive a person being removed; those names never authorize a request.
import type { SupportedProtocol, UnitCommandBody } from '@routly/contract';
import { unitCommandBody } from '@routly/contract';
import { and, count, desc, eq, ilike } from 'drizzle-orm';
import { columns, db, type Tx } from '../../db/client.js';
import { commandTemplate } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { putInTrash, registerTrashKind } from '../trash/index.js';

registerTrashKind({
  kind: 'command_template',
  table: 'command_template',
  action: 'commands.template.write',
  label: (row) => `Command template — ${String(row.name)}`,
});

export class TemplateConflictError extends Error {}
export class TemplatePermissionError extends Error {
  constructor(action: string) {
    super(`not allowed: ${action}`);
  }
}
export class TemplateTargetLimitError extends Error {}
export type TemplateRow = Omit<typeof commandTemplate.$inferSelect, 'orgId'>;
export type Actor = { id: string; name: string; ip?: string };

export type TemplateInput = {
  name: UnitCommandBody['name'];
  templateName: string;
  profile: string;
  protocol: SupportedProtocol;
  properties?: Record<string, unknown>;
};

export async function readTemplate(id: string) {
  const [row] = await db
    .select(columns(commandTemplate))
    .from(commandTemplate)
    .where(eq(commandTemplate.id, id));
  return row ?? null;
}

export async function listTemplates(page: number, pageSize: number, q?: string) {
  const filter = q ? ilike(commandTemplate.name, `%${q}%`) : undefined;
  const [templates, [total]] = await Promise.all([
    db
      .select(columns(commandTemplate))
      .from(commandTemplate)
      .where(filter)
      .orderBy(desc(commandTemplate.updatedAt), commandTemplate.id)
      .offset((page - 1) * pageSize)
      .limit(pageSize),
    db.select({ n: count() }).from(commandTemplate).where(filter),
  ]);
  return { templates, total: total?.n ?? 0, page, pageSize };
}

/// Read the current template while holding the run transaction's row lock.
export async function lockedTemplate(tx: Tx, id: string): Promise<TemplateRow | null> {
  const [row] = await tx
    .select()
    .from(commandTemplate)
    .where(eq(commandTemplate.id, id))
    .for('update');
  return row ?? null;
}

export async function saveTemplate(input: TemplateInput, actor: Actor) {
  const row = {
    id: newId(),
    name: input.templateName,
    profile: input.profile,
    command: input.name,
    protocol: input.protocol,
    properties: 'properties' in input ? input.properties : {},
    ownerId: actor.id,
    ownerName: actor.name,
    createdBy: actor.id,
    createdByName: actor.name,
  };
  await db.insert(commandTemplate).values(row);
  return (await readTemplate(row.id))!;
}

export async function updateTemplate(
  id: string,
  input: Partial<TemplateInput>,
  revision: number,
  actor: Actor,
) {
  // Properties belong to the command, so parameters from the previous command never survive.
  const properties = input.properties ?? (input.name === undefined ? undefined : {});
  const found = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(commandTemplate)
      .set({
        ...(input.templateName === undefined ? {} : { name: input.templateName }),
        ...(input.profile === undefined ? {} : { profile: input.profile }),
        ...(input.name === undefined ? {} : { command: input.name }),
        ...(input.protocol === undefined ? {} : { protocol: input.protocol }),
        ...(properties === undefined ? {} : { properties }),
        ownerId: actor.id,
        ownerName: actor.name,
        revision: revision + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(commandTemplate.id, id), eq(commandTemplate.revision, revision)))
      .returning({ id: commandTemplate.id });
    if (!updated) {
      const [existing] = await tx
        .select({ id: commandTemplate.id })
        .from(commandTemplate)
        .where(eq(commandTemplate.id, id));
      if (existing)
        throw new TemplateConflictError('this template was changed; read its new revision');
      return false;
    }
    return true;
  });
  return found ? readTemplate(id) : null;
}

/** A run's link is historical data, so Trash removes only the reusable template, never its runs. */
export async function removeTemplate(id: string, revision: number, actor: Actor) {
  const found = await readTemplate(id);
  if (!found) return null;
  if (found.revision !== revision)
    throw new TemplateConflictError('this template was changed; read its new revision');
  const removed = await putInTrash('command_template', id, actor, (current) => {
    if (current.revision !== revision)
      throw new TemplateConflictError('this template was changed; read its new revision');
  });
  return removed ? found : null;
}

export function templateBody(row: Pick<TemplateRow, 'command' | 'properties'>): UnitCommandBody {
  return unitCommandBody.parse({ name: row.command, properties: row.properties });
}

export function templateAnswer(row: TemplateRow) {
  return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}
