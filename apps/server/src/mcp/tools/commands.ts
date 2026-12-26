// The command reads: what was asked of a unit's device and what it answered.
import { listCommands } from '../../domain/commands/index.js';
import { findUnit } from '../../domain/fleet/index.js';
import { noUnit } from '../common.js';
import { pick, READ, type ToolShape } from '../shapes.js';
import { ok, page, window } from '../wire.js';
import { schemas } from './schemas.js';

export const COMMAND_READS: Record<string, ToolShape> = {
  list_commands: {
    title: "List a unit's commands",
    input: schemas.list_commands,
    annotations: READ,
    run: async (input) => {
      const id = String(input.vehicleId ?? '');
      const unit = await findUnit(id);
      if (!unit) {
        return noUnit(id);
      }
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      // API keys never hold drivers.read, so the shared projection hides note text for every key.
      const { commands, total } = await listCommands(id, { offset, limit });
      return ok(
        `${unit.name || id}: ${total} command${total === 1 ? '' : 's'}.`,
        page(
          commands.map((command) => pick(command, input.fields as string[])),
          total,
          offset,
        ),
      );
    },
  },
};
