import type { Body } from './index.js';
import { settings } from './settings.js';

export function handleMcp(
  root: string | undefined,
  _method: string,
  _one: string | undefined,
  _two: string | undefined,
  _query: URLSearchParams,
  _body: Body,
  _seg: string[],
): unknown {
  if (root === 'mcp') {
    return {
      endpoint: `https://${settings.camera.host}/v1/mcp`,
      snippet: `{
  "mcpServers": {
    "fleetsight": {
      "url": "https://${settings.camera.host}/v1/mcp",
      "headers": { "authorization": "Bearer fsk_…" }
    }
  }
}`,
      tools: [
        {
          name: 'list_units',
          does: 'Every unit with where it is and what it is doing.',
          needs: 'viewer',
        },
        {
          name: 'list_events',
          does: 'Events, filtered the way the board filters them.',
          needs: 'viewer',
        },
        {
          name: 'run_report',
          does: 'A saved report template, or a spec, over a window and units.',
          needs: 'viewer',
        },
        { name: 'request_footage', does: 'Pull a window off a unit’s SD card.', needs: 'operator' },
        {
          name: 'share_clip',
          does: 'Make a link with a password and an end date.',
          needs: 'operator',
        },
      ],
    };
  }

  return undefined;
}
