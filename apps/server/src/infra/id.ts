// Row ids. Sortable by time so a list ordered by id reads like a list ordered by date.
// No cuid dependency: random bytes behind a timestamp and a counter is enough for one install.
import { randomBytes } from 'node:crypto';

let lastMs = 0;
let inMs = 0;

/// Ids made in the same millisecond by this process sort in the order they were made, so rows
/// written in one transaction, which share its `now()`, still list in the order they were written.
export function newId(): string {
  const now = Date.now();
  inMs = now === lastMs ? inMs + 1 : 0;
  lastMs = now;
  return (
    now.toString(36) + inMs.toString(36).padStart(2, '0') + randomBytes(7).toString('base64url')
  );
}

/// Lowercase letters and digits only, sortable by time, for an id something else takes as a slug.
export function newLowerId(): string {
  return Date.now().toString(36) + randomBytes(8).toString('hex');
}
