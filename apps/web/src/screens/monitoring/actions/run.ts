// One saved command to one unit, sent once a person confirmed.
import type { CommandTemplate, CommandTemplateRun } from '@routly/contract';
import { api, type CommandState } from '@/api';
import { m } from '@/paraglide/messages.js';

/** How far a command that did go through can be when the answer comes. */
const THROUGH: (CommandState | null)[] = ['queued', 'sent', 'answered'];

/**
 * Sends it as it was read and answers how far it got. One the server refused, the gateway failed or
 * another order took the place of meanwhile is an error, so nobody is told that it was sent.
 */
export async function runSaved(unitId: string, saved: CommandTemplate): Promise<CommandState> {
  const run = await api.post<CommandTemplateRun>(`/commands/templates/${saved.id}/run`, {
    kind: 'unit',
    unitId,
    revision: saved.revision,
  });
  const target = run.targets[0];
  if (!target?.compatible || target.state === null || !THROUGH.includes(target.state))
    throw new Error(target?.refusal ?? target?.error ?? m.commands_error_failed());
  return target.state;
}
