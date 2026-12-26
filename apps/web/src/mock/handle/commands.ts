// Commands in the demo: a few saved ones, and an answer to a sent one that goes to no device.
import type { CommandTemplate, CommandTemplateRun, UnitCommand } from '@routly/contract';
import { units } from '../fixtures';
import type { Body } from './index.js';

const AT = '2026-01-12T09:00:00.000Z';

const saved = (
  id: string,
  name: string,
  question: Pick<CommandTemplate, 'command' | 'profile' | 'properties'>,
): CommandTemplate => ({
  id,
  name,
  ...question,
  protocol: 'jt808',
  revision: 1,
  ownerId: null,
  ownerName: null,
  createdBy: null,
  createdByName: null,
  createdAt: AT,
  updatedAt: AT,
});

const TEMPLATES = [
  saved('ct1', 'Restart after service', { command: 'reboot', profile: 'JC450' }),
  saved('ct2', 'Read the report interval', {
    command: 'config.get',
    profile: 'JC400P',
    properties: { keys: ['0x0029'] },
  }),
  saved('ct3', 'Ask for its position', { command: 'position.request', profile: 'JC400P' }),
];

/** What the demo's units were sent, newest first; a command sent in the demo joins them. */
const SENT: UnitCommand[] = [];
for (const [i, unit] of units.slice(0, 2).entries()) {
  const before = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  sent(
    unit.id,
    'position.request',
    {},
    {
      state: 'failed',
      askedBy: 'Alex Moreno',
      createdAt: before(200 + i),
      error: 'The device did not answer.',
    },
  );
  sent(
    unit.id,
    'config.get',
    { keys: ['0x0029'] },
    {
      state: 'answered',
      askedBy: 'Alex Moreno',
      createdAt: before(35 + i),
      reply: '0x0029=30',
      rttMs: 840,
    },
  );
}

export function handleCommands(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
  if (root === 'vehicles' && two === 'commands') {
    if (method === 'GET') {
      const all = SENT.filter((c) => c.vehicleId === one);
      const pageSize = Number(query.get('pageSize') ?? 50);
      const page = Number(query.get('page') ?? 1);
      const waiting = all.filter((c) => c.state === 'queued');
      const commands = [...waiting, ...all.filter((c) => c.state !== 'queued')].slice(
        (page - 1) * pageSize,
        page * pageSize,
      );
      waiting.reverse();
      return { commands, waiting, waitingLimit: 10, total: all.length, page, pageSize };
    }
    if (seg[4] === 'cancel') {
      const command = SENT.find((c) => c.id === seg[3]);
      if (command?.state === 'queued') command.state = 'cancelled';
      return command;
    }
    return sent(one ?? '', String(body.name), body.properties);
  }
  if (root !== 'commands' || one !== 'templates') return undefined;
  if (!two) return { templates: TEMPLATES, total: TEMPLATES.length, page: 1, pageSize: 200 };
  const template = TEMPLATES.find((t) => t.id === two);
  if (!template || seg[3] !== 'run') return template;
  const unit = units.find((u) => u.id === body.unitId);
  if (!unit) return undefined;
  const command = sent(unit.id, template.command, template.properties);
  return {
    id: `r${Date.now().toString(36)}`,
    templateId: template.id,
    templateName: template.name,
    templateRevision: template.revision,
    groupId: null,
    unitIds: [unit.id],
    actorId: null,
    actorName: null,
    command: template.command,
    protocol: template.protocol,
    profile: template.profile,
    properties: template.properties,
    createdAt: command.createdAt,
    targets: [
      {
        unitId: unit.id,
        unitName: unit.name,
        protocol: unit.protocol,
        compatible: true,
        commandId: command.id,
        state: command.state,
        reply: null,
        error: null,
        refusal: null,
      },
    ],
  } satisfies CommandTemplateRun;
}

function sent(
  vehicleId: string,
  name: string,
  properties: unknown,
  over: Partial<UnitCommand> = {},
): UnitCommand {
  const now = Date.now();
  const command: UnitCommand = {
    id: `c${SENT.length}-${now.toString(36)}`,
    vehicleId,
    name: name as UnitCommand['name'],
    properties: (properties ?? {}) as UnitCommand['properties'],
    state: 'queued',
    attempts: 0,
    askedBy: null,
    template: null,
    group: null,
    removedBy: null,
    reply: null,
    error: null,
    createdAt: new Date(now).toISOString(),
    expiresAt: null,
    sentAt: null,
    answeredAt: null,
    rttMs: null,
    ...over,
  };
  SENT.unshift(command);
  return command;
}
