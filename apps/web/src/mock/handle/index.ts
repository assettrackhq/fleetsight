// The router: one method and path in, the JSON a real endpoint would answer with out.
// Undefined means no such route, which the installer turns into a 404; a Response is answered as
// it is, which is how a handler refuses a body.

import { handleAlerts } from './alerts.js';
import { handleAuth } from './auth.js';
import { handleBoards } from './boards.js';
import { handleCommands } from './commands.js';
import { handleDriverGroups } from './driverGroups.js';
import { handleDrivers } from './drivers.js';
import { handleEvents } from './events.js';
import { handleFleet } from './fleet.js';
import { handleMcp } from './mcp.js';
import { handleMedia } from './media.js';
import { handlePeople } from './people.js';
import { handleSettings } from './settings.js';
import { handleTacho } from './tacho.js';
import { handleTimeAlerts } from './timeAlerts.js';
import { handleZones } from './zones.js';

export type Body = Record<string, unknown>;

export { settings } from './settings.js';

const PARTS = [
  handleAuth,
  handleSettings,
  handleCommands,
  handleFleet,
  handleZones,
  handleDrivers,
  handleDriverGroups,
  handleTacho,
  handleAlerts,
  handleEvents,
  handleMedia,
  handleBoards,
  handlePeople,
  handleTimeAlerts,
  handleMcp,
];

export function handle(method: string, path: string, query: URLSearchParams, body: Body): unknown {
  const seg = path.split('/').filter(Boolean);
  const [root, one, two] = seg;
  for (const part of PARTS) {
    const answer = part(root, method, one, two, query, body, seg);
    if (answer !== undefined) return answer;
  }
  return undefined;
}
