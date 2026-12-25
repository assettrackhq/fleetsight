// One saved command to one unit, sent once a person confirmed.
import type { CommandTemplate, CommandTemplateRun } from '@routly/contract';
import { api, type CommandState } from '@/api';
import { m } from '@/paraglide/messages.js';

/**
 * Sends it as it was read and answers how far it got. A command the server refused or the gateway
 * failed is an error here, since the list has no history to read it in afterwards.
 */
export async function runSaved(unitId: string, saved: CommandTemplate): Promise<CommandState> {
  const run = await api.post<CommandTemplateRun>(`/commands/templates/${saved.id}/run`, {
    kind: 'unit',
    unitId,
    revision: saved.revision,
  });
  const target = run.targets[0];
  if (!target?.compatible || target.state === null || target.state === 'failed')
    throw new Error(target?.refusal ?? target?.error ?? m.commands_error_failed());
  return target.state;
}
