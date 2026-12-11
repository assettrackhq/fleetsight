import { rawQuery } from '../../db/client.js';

/// A query and not a flag: an open handle on a file that went away, or a disk that turned
/// read-only, still looks connected until something asks it.
export async function databaseAnswers(): Promise<boolean> {
  try {
    await rawQuery('select 1');
    return true;
  } catch {
    return false;
  }
}
