// Reconcile the command evidence named by an old audit row without changing that row or sending
// anything again. RLS keeps both the audit and the command lookup in the caller's organisation.
import { driverMessageHistory } from '@routly/contract';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { unitCommand } from '../../db/schema.js';

type AuditRow = { action: string; detail: unknown };
const MESSAGE_ACTIONS = new Set(['drivers.message', 'driver-groups.message']);

export async function resolveDriverMessageHistory<T extends AuditRow>(rows: T[]): Promise<T[]> {
  const parsed = rows.map((row) => ({
    row,
    detail: MESSAGE_ACTIONS.has(row.action) ? driverMessageHistory.safeParse(row.detail) : null,
  }));
  const ids = parsed.flatMap(({ detail }) =>
    detail?.success
      ? detail.data.results.flatMap(({ delivery }) => (delivery ? [delivery.commandId] : []))
      : [],
  );
  const commands = ids.length
    ? await db
        .select({ id: unitCommand.id, state: unitCommand.state, error: unitCommand.error })
        .from(unitCommand)
        .where(
          and(inArray(unitCommand.id, [...new Set(ids)]), eq(unitCommand.name, 'device.message')),
        )
    : [];
  const registry = new Map(commands.map((command) => [command.id, command]));
  return parsed.map(({ row, detail }) => {
    if (!detail?.success) return row;
    return {
      ...row,
      detail: {
        ...(typeof row.detail === 'object' && row.detail !== null ? row.detail : {}),
        results: detail.data.results.map((result) => {
          if (!result.delivery) return result;
          const command = registry.get(result.delivery.commandId);
          if (!command) return result;
          return {
            ...result,
            // An error belongs only to this operation; a later answered message never overwrites it.
            error: command.error,
            delivery: {
              ...result.delivery,
              state: command.state,
              evidence: command.state === 'answered' ? 'terminal_response' : 'command_registry',
            },
          };
        }),
      },
    };
  });
}
