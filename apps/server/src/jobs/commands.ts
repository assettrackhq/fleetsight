import { limits } from '../config/limits.js';
import { dispatchCommands } from '../domain/commands/index.js';
import { log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

export const commandJob: Job = {
  name: 'command dispatch',
  every: limits.commands.dispatchEvery,
  run: async () => {
    const done = await dispatchCommands();
    if (done.sent || done.expired || done.failed) log.info(done, 'commands');
  },
};
