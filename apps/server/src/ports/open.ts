// The ports an install runs on, as its environment names them.
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { openDatabase } from '../db/client.js';
import { ORG } from '../db/schema.js';
import { failed } from '../infra/log.js';
import { diskMedia } from './disk.js';
import type { Deps } from './index.js';
import { memoryState } from './memory.js';
import { timerJobs } from './timers.js';

export async function openDeps(): Promise<Deps> {
  return {
    database: await openDatabase({
      url: env.databaseUrl,
      dir: env.databaseDir,
      onError: (err) => failed('database pool', err),
      pool: {
        max: limits.database.poolMax,
        systemMax: limits.database.systemPoolMax,
        idleMs: limits.database.poolIdle,
        waitMs: limits.database.poolWait,
      },
    }),
    state: memoryState(),
    jobs: timerJobs((name, err) => failed(`${name} failed`, err)),
    media: diskMedia(env.mediaDir),
    org: ORG,
  };
}
