// Every tool this endpoint serves, reads and writes in one table: the two transports and the
// console's card all read it, and none of them may differ about what the endpoint serves.
import { TOOLS, type ToolSpec } from './catalog.js';
import type { ToolShape } from './shapes.js';
import { READS } from './tools/index.js';
import { WRITES } from './writes/index.js';

export const HANDLERS: Record<string, ToolShape> = { ...READS, ...WRITES };

/// The catalog in the order the console shows it, minus the tools with no handler yet. The console's
/// card reads this too, so it cannot advertise a dead tool.
export const SERVED: readonly ToolSpec[] = TOOLS.filter((tool) => tool.name in HANDLERS);
