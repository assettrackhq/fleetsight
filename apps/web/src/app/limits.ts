// What this install allows wherever the console offers a choice, as `me` brings it. The console
// draws nothing until `me` has answered, so a read before then is a bug and says so.

import type { InstallLimits } from '@fleetsight-core/contract';

let held: InstallLimits | null = null;

export function adoptLimits(next: InstallLimits) {
  held = next;
}

export function limits(): InstallLimits {
  if (!held) throw new Error('The install limits were read before the session answered.');
  return held;
}
