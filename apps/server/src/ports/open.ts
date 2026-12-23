// The ports an install runs on, as its environment names them.
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { openDatabase } from '../db/client.js';
import { ORG } from '../db/schema.js';
import { failed } from '../infra/log.js';
import { diskMedia } from './disk.js';
import type { Deps, Media } from './index.js';
import { memoryState } from './memory.js';
import { s3Media } from './s3.js';
import { timerJobs } from './timers.js';

/// The media store the environment names: the disk unless a bucket is set, and then the same
/// bucket and credentials the gateway writes with.
export function mediaFromEnv(): Media {
  if (!env.s3Bucket) return diskMedia(env.mediaDir);
  const missing: string[] = [];
  if (!env.s3Endpoint) missing.push('FS_S3_ENDPOINT');
  if (!env.s3Key) missing.push('FS_S3_KEY');
  if (!env.s3Secret) missing.push('FS_S3_SECRET');
  if (missing.length > 0) {
    throw new Error(`FS_S3_BUCKET is set but ${missing.join(', ')} is missing`);
  }
  return s3Media({
    endpoint: env.s3Endpoint,
    bucket: env.s3Bucket,
    region: env.s3Region,
    key: env.s3Key,
    secret: env.s3Secret,
  });
}

export async function openDeps(): Promise<Deps> {
  const media = mediaFromEnv();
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
    media,
    org: ORG,
  };
}
