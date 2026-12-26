// What the console says about a command: its name, its state, what it carried, and whether this
// person may send it to this unit at all.
import { COMMAND_ACTION, COMMAND_NAMES, COMMANDS_BY_PROTOCOL } from '@routly/contract';
import { can } from '@/access';
import type { CommandName, CommandState, Me, Unit, UnitCommand } from '@/api';
import type { Meta } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';

export const COMMAND_LABEL: Record<CommandName, () => string> = {
  'device.message': m.commands_term_driver_message,
  'position.request': m.commands_term_position_request,
  reboot: m.commands_term_reboot,
  'config.get': m.commands_term_config_get,
  'config.set': m.commands_term_config_set,
  'output.set': m.commands_term_output_set,
  custom: m.commands_term_custom,
};

export const STATE_META: Record<CommandState, Meta> = {
  queued: { label: m.commands_badge_queued(), tone: 'neutral' },
  sent: { label: m.commands_badge_sent(), tone: 'info' },
  answered: { label: m.commands_badge_answered(), tone: 'success' },
  failed: { label: m.commands_badge_failed(), tone: 'danger' },
  expired: { label: m.commands_badge_expired(), tone: 'warning' },
  cancelled: { label: m.commands_badge_cancelled(), tone: 'neutral' },
};

/** Still waiting on the device: the list is asked again often while one of these is in it. */
export const isOpen = (c: UnitCommand) => c.state === 'queued' || c.state === 'sent';

/** What the device takes. A unit that never connected has no protocol yet, so nothing is ruled out. */
export const offered = (unit: Unit): readonly CommandName[] =>
  unit.protocol
    ? COMMANDS_BY_PROTOCOL[unit.protocol]
    : COMMAND_NAMES.filter((name) => name !== 'device.message');

/** Why this person cannot send `name` to this unit, or null when they can. */
export function refusal(me: Me, unit: Unit, name: CommandName): string | null {
  if (!offered(unit).includes(name)) return m.commands_tip_unsupported();
  const action = COMMAND_ACTION[name];
  if (can(me, action)) return null;
  return can('operator', action) ? m.commands_tip_not_allowed() : m.commands_tip_owner_only();
}

/** What a history row says back: the answer if there is one, the failure otherwise. */
export function replyOf(c: UnitCommand): { text: string; failed: boolean } | null {
  const text = c.reply || c.error;
  if (!text) return null;
  return { text, failed: !c.reply };
}

/** The one line a history row says about what the command carried. */
export function carried(c: Pick<UnitCommand, 'name' | 'properties'>): string {
  const p = c.properties;
  switch (c.name) {
    case 'output.set':
      return p.on
        ? m.commands_text_output_on({ index: String(p.index) })
        : m.commands_text_output_off({ index: String(p.index) });
    case 'config.get':
      return Array.isArray(p.keys) ? p.keys.join(', ') : '';
    case 'config.set':
      return Object.entries((p.values ?? {}) as Record<string, string>)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ');
    case 'custom':
      return String(p.text ?? '');
    default:
      return '';
  }
}
