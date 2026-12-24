// What the install is set to, the audit log, and the card that tells an agent where the MCP
// endpoint is. Three screens in Settings, and nothing they share but the role that opens them.
import { z } from 'zod';
import { role } from './access.js';
import { letters } from './letters.js';
import { answer, apiError, bytes, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

export const sharingRules = answer({
  defaultExpiryDays: z.number().int(),
  whoMayShare: z.array(role),
}).meta({ id: 'SharingRules' });

/// The settings as they are stored, which is what a write answers.
export const storedSettings = answer({
  installName: z.string(),
  fleetName: z.string(),
  timezone: z
    .string()
    .describe('An IANA zone; jobs and schedules run in it. UTC while none is set.'),
  timezoneSet: z.boolean().describe('False while the organization has never picked a zone.'),
  retentionDays: z.number().int(),
  sharing: sharingRules,
  letters,
}).meta({ id: 'StoredSettings' });
export type StoredSettings = z.infer<typeof storedSettings>;

/**
 * What a read answers: the stored settings plus where a camera is told to dial in. The ports are
 * this build's and not stored anywhere, so they are read-only and absent from a write's answer.
 */
export const settings = answer({
  ...storedSettings.shape,
  camera: answer({
    host: z.string(),
    jt808: z.number().int(),
    teltonika: z.number().int().describe('Where a Teltonika tracker dials in, on the same host.'),
    n9m: z.number().int().describe('Where a Streamax N9M recorder dials in, on the same host.'),
    attachments: z.number().int(),
    video: z.number().int(),
    ftp: z.number().int(),
    ftpPassive: z.string().describe('A port range, as a camera is configured with one.'),
  }).meta({ id: 'CameraPorts' }),
  /// Whether this install was given a relay, the address its letters carry and the console origin
  /// their links point at (empty: a letter names the card without linking it). Set in the
  /// environment and read-only here: a console able to rewrite it could silence its own
  /// invitations, and the one person who should change it is already at the machine.
  mail: answer({ configured: z.boolean(), from: z.string(), link: z.string() }).meta({
    id: 'MailState',
  }),
  /// Every type a filter can name: the cameras' own list and any other this install has stored, so
  /// a type a new firmware sends can be switched off the day it first lands.
  eventTypes: z.array(z.string()),
  /// Set by whoever provides the install, never by its owner: units are then added for them.
  unitsLocked: z.boolean().describe('Adding units, or changing their ID or protocol, is refused.'),
  unitsLeft: z.number().int().nonnegative().describe('Units that must be deleted first'),
}).meta({ id: 'Settings' });
export type Settings = z.infer<typeof settings>;

/// Only what the call carries is written, and the camera block cannot be written at all. Whether a
/// zone is set follows from writing one.
export const settingsPatch = storedSettings
  .omit({ timezoneSet: true })
  .partial()
  .meta({ id: 'SettingsPatch' });
export type SettingsPatch = z.infer<typeof settingsPatch>;

/// Who a row's actor is: somebody signed in to the console, an agent over MCP (a key, or the
/// stdio server run on the host), somebody holding a public link, or an alert acting on a firing.
export const AUDIT_ACTOR_KINDS = ['person', 'agent', 'public', 'alert'] as const;
export type AuditActorKind = (typeof AUDIT_ACTOR_KINDS)[number];

/// One line of the audit log. `detail` is JSON already turned into a string: the page shows it and
/// nothing reads into it, so its shape is not part of this contract.
export const auditEntry = answer({
  id: z.string(),
  at: isoDate,
  actor: z.string(),
  actorKind: z.enum(AUDIT_ACTOR_KINDS),
  action: z.string(),
  target: z.string().nullable(),
  detail: z.string().nullable(),
}).meta({ id: 'AuditEntry' });
export type AuditEntry = z.infer<typeof auditEntry>;

export const auditPage = answer({
  entries: z.array(auditEntry),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
}).meta({ id: 'AuditPage' });
export type AuditPage = z.infer<typeof auditPage>;

/// What the audit log can be ordered by; time breaks every tie, newest first.
export const AUDIT_SORTS = ['at', 'actor', 'action'] as const;
export type AuditSort = (typeof AUDIT_SORTS)[number];

export const auditQuery = z.object({
  q: z.string().optional().describe('Free text over the actor, the action and the target.'),
  action: z
    .string()
    .optional()
    .describe('Action prefixes, comma-separated, any of which matches: `keys.,media.delete`.'),
  actor: z.string().optional().describe("The actor's name, exactly."),
  kind: z.enum(AUDIT_ACTOR_KINDS).optional().describe('Only the rows of this kind of actor.'),
  target: z
    .string()
    .optional()
    .describe('Target ids, comma-separated, any of which matches exactly: a clip and its event.'),
  sort: z.enum(AUDIT_SORTS).optional().describe('Newest first by time when absent.'),
  dir: z.enum(['asc', 'desc']).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.string().optional(),
  pageSize: z.string().optional(),
});

/// What a person is shown at the MCP endpoint: where it is, how to point a client at it, and what
/// the client will find there.
export const mcpInfo = answer({
  endpoint: z.string(),
  snippet: z.string().describe('A ready .mcp.json entry for this install.'),
  tools: z.array(
    answer({ name: z.string(), does: z.string(), needs: role }).meta({ id: 'McpTool' }),
  ),
}).meta({ id: 'McpInfo' });
export type McpInfo = z.infer<typeof mcpInfo>;

export const deleteOrganizationBody = z
  .strictObject({ name: z.string().min(1) })
  .meta({ id: 'DeleteOrganization' });

export const SETTINGS_ROUTES: Route[] = [
  {
    method: 'delete',
    path: '/v1/settings/organization',
    summary: 'Soft-delete the organization, once every unit is gone. An operator can restore it.',
    action: 'organization.delete',
    body: deleteOrganizationBody,
    answers: {
      200: okAnswer,
      400: apiError,
      401: apiError,
      403: apiError,
      409: apiError.safeExtend({ units: z.number().int().nonnegative().optional() }),
      413: apiError,
    },
  },
  {
    method: 'get',
    path: '/v1/settings',
    summary: 'What this install is set to, and where a camera dials in.',
    action: null,
    answers: { 200: settings, 401: apiError, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/settings',
    summary: 'Write settings. The answer is what is stored, without the camera block.',
    action: 'settings.write',
    body: settingsPatch,
    answers: { 200: storedSettings, 400: apiError, 401: apiError, 403: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/audit',
    summary: 'The audit log, newest first.',
    action: 'audit.read',
    readerZone: true,
    query: auditQuery,
    answers: { 200: auditPage, 401: apiError, 403: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/mcp',
    summary: 'A person reads the endpoint card here; a key speaks JSON-RPC to the same address.',
    action: null,
    kind: 'opaque',
    serves: 'McpInfo to a signed-in person, a JSON-RPC answer to a key',
    answers: { 200: bytes, 401: apiError, 403: apiError },
  },
  {
    method: 'post',
    path: '/v1/mcp',
    summary: 'The MCP transport. Its envelope belongs to the protocol, not to this contract.',
    action: null,
    kind: 'opaque',
    serves: 'JSON-RPC 2.0',
    answers: { 200: bytes, 400: bytes, 403: apiError, 413: bytes },
  },
  {
    method: 'delete',
    path: '/v1/mcp',
    summary: 'End an MCP session.',
    action: null,
    kind: 'opaque',
    serves: 'JSON-RPC 2.0',
    answers: { 200: bytes, 403: apiError },
  },
];
