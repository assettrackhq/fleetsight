import { api, type Unit, type UnitCommand, type UnitCommandBody, useSend } from '@/api';
import { m } from '@/paraglide/messages.js';

export const commandsPath = (unit: Unit) => `/vehicles/${unit.id}/commands`;

/** Sends one command and withdraws a queued one; `done` asks the history again. */
export function useCommands(unit: Unit, done: () => void) {
  const { send, busy, error, clear } = useSend();
  const path = commandsPath(unit);
  return {
    busy,
    error,
    clear,
    order: async (body: UnitCommandBody) => {
      const made = await send(
        () => api.post<UnitCommand>(path, body),
        unit.connected ? m.commands_receipt_sent() : m.commands_receipt_queued(),
      );
      if (made === undefined) return false;
      done();
      return true;
    },
    withdraw: async (id: string) => {
      await send(() => api.post(`${path}/${id}/cancel`), m.commands_receipt_withdrawn());
      // A refusal means the row moved on since it was read, so the history is asked either way.
      done();
    },
  };
}

export type Commands = ReturnType<typeof useCommands>;
