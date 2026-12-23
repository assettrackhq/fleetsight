// A screen of questions: the cards, the parameter bar over them, the answers a run comes back
// with, and the link that shows one to somebody with no account.
import { z } from 'zod';
import { unitCard, widget, widgetLayout, widgetView } from './cards.js';
import { openBody } from './media/index.js';
import { SCREEN_RANGES } from './plain/dashboards.js';
import { answer, apiError, isoDate, okAnswer, paged, pageQuery } from './primitives.js';
import { reportResult, viewKind } from './reports.js';
import type { Route } from './route.js';

/// The parameter bar. A screen stores its own, and a run may send others over the top of them.
/// The units are `unitIds` together with the members of `groupIds` as they stand on the day; both
/// absent or empty means every unit, and a group that is gone no longer narrows anything.
export const screenParameters = answer({
  from: z.string().optional(),
  to: z.string().optional(),
  range: z
    .enum(SCREEN_RANGES)
    .optional()
    .describe('A named span, worked out afresh on every open; it wins over `from` and `to`.'),
  unitIds: z.array(z.string()).optional(),
  groupIds: z.array(z.string()).optional().describe('Unit groups, read as their members.'),
  groupBy: z
    .enum(['day', 'week', 'month'])
    .optional()
    .describe('The stretch of time every line and bars draws one point for; day when absent.'),
  compare: z
    .enum(['previous', 'week', 'month', 'custom'])
    .optional()
    .describe(
      'What the figures are set beside: the span before, a week or a month back, or `compareFrom`–`compareTo`. Off when absent.',
    ),
  compareFrom: z.string().optional().describe('With `compare: custom`.'),
  compareTo: z.string().optional().describe('With `compare: custom`.'),
}).meta({ id: 'ScreenParameters' });
export type ScreenParameters = z.infer<typeof screenParameters>;

/// A screen as it is read: its parameters and its cards, the same cards a unit's view is made of.
export const dashboardDefinition = answer({
  parameters: screenParameters.optional(),
  cards: z.array(unitCard),
}).meta({ id: 'DashboardDefinition' });
export type DashboardDefinition = z.infer<typeof dashboardDefinition>;

/// A screen as it is written. `widgets` is the shape screens had before cards, still taken: each
/// becomes a report card (a note for a `text` view), after the cards sent beside it.
export const dashboardDefinitionIn = z
  .object({
    parameters: screenParameters.optional(),
    cards: z.array(unitCard).optional(),
    widgets: z
      .array(widget)
      .optional()
      .describe('Shorthand: report widgets, each read as a card of its own.'),
  })
  .meta({ id: 'DashboardDefinitionIn' });
export type DashboardDefinitionIn = z.infer<typeof dashboardDefinitionIn>;

/// A screen starts at one and moves on each save; a save names the one it read.
const screenVersion = z.number().int().min(1);

export const dashboard = answer({
  id: z.string(),
  name: z.string(),
  visibility: z.enum(['install', 'private']).describe('Private means its author alone.'),
  definition: dashboardDefinition,
  version: screenVersion.describe('One for a new screen, and one more on each save.'),
  createdBy: z.string().nullable(),
  createdByName: z.string().nullable(),
  updatedAt: isoDate,
  createdAt: isoDate,
}).meta({ id: 'Dashboard' });
export type Dashboard = z.infer<typeof dashboard>;

export const dashboards = answer({ dashboards: z.array(dashboard) }).meta({ id: 'Dashboards' });
export type Dashboards = z.infer<typeof dashboards>;

/// A question an install asks on its first day, with a couple of screens behind it.
export const templateGroup = answer({
  key: z.string(),
  label: z.string(),
  question: z.string(),
}).meta({ id: 'TemplateGroup' });
export type TemplateGroup = z.infer<typeof templateGroup>;

/// Where one widget of a template sits and what it draws: enough for a thumbnail, no question in it.
export const templateTile = answer({
  x: z.number().int(),
  y: z.number().int(),
  w: z.number().int(),
  h: z.number().int(),
  kind: viewKind,
}).meta({ id: 'TemplateTile' });
export type TemplateTile = z.infer<typeof templateTile>;

/// What a catalogue card says. The widgets arrive with the copy, not with the list.
export const templateCard = answer({
  id: z.string(),
  group: z.string(),
  name: z.string(),
  about: z.string(),
  days: z.number().int().describe("How many days back the copy's window reaches, today counted."),
  widgets: z.number().int(),
  views: z.array(viewKind),
  tiles: z.array(templateTile),
}).meta({ id: 'TemplateCard' });
export type TemplateCard = z.infer<typeof templateCard>;

export const templateCatalog = answer({
  groups: z.array(templateGroup),
  templates: z.array(templateCard),
}).meta({ id: 'TemplateCatalog' });
export type TemplateCatalog = z.infer<typeof templateCatalog>;

/// One card's answer: a card the report engine answers, or a note. `id` is the card's key; `layout`
/// rides along so a screen read without its definition still sits on its grid, and `error` is how
/// one card fails while the rest of the screen answers. A card drawn from the console's own data (a
/// map, a list, live video) is not run and has no answer here.
export const ranWidget = answer({
  id: z.string(),
  title: z.string().optional(),
  layout: widgetLayout.optional(),
  view: widgetView,
  answer: reportResult.optional(),
  /// How many rows the answer held in all, when it held more than one card shows.
  rowsTotal: z
    .number()
    .int()
    .optional()
    .describe('Present only when `answer.rows` was cut to what one card shows.'),
  error: z.string().optional(),
}).meta({ id: 'RanWidget' });
export type RanWidget = z.infer<typeof ranWidget>;

export const ranScreen = answer({
  name: z.string().optional(),
  widgets: z.array(ranWidget),
}).meta({ id: 'RanScreen' });
export type RanScreen = z.infer<typeof ranScreen>;

/// A draft or a saved screen, run with the parameters the bar is showing. `widgetId`, a card's key,
/// narrows the run to that card, which is how a builder previews what it is editing.
export const runScreenBody = z
  .object({
    ...screenParameters.shape,
    definition: dashboardDefinitionIn
      .optional()
      .describe('A draft; omitted when running a saved id.'),
    widgetId: z.string().optional(),
  })
  .meta({ id: 'RunScreenBody' });

export const newDashboard = z
  .object({
    name: z.string().min(1),
    definition: dashboardDefinitionIn,
    visibility: z.enum(['install', 'private']).optional().describe('install by default.'),
  })
  .meta({ id: 'NewDashboard' });

export const dashboardPatch = z
  .strictObject({
    name: z.string().optional(),
    definition: dashboardDefinitionIn.optional(),
    visibility: z.enum(['install', 'private']).optional(),
    version: screenVersion.describe('The version read; a save over a newer one answers 409.'),
  })
  .meta({ id: 'DashboardPatch' });

/// Both optional: the copy takes the template's name, and is the install's by default.
export const templateCopy = z
  .object({
    name: z.string().optional(),
    visibility: z.enum(['install', 'private']).optional(),
  })
  .meta({ id: 'TemplateCopy' });

/// A live link runs the question on every open; a snapshot keeps the answer it was made from.
export const SHARE_MODES = ['live', 'snapshot'] as const;
export const screenShareMode = z.enum(SHARE_MODES).meta({ id: 'ScreenShareMode' });
export type ScreenShareMode = z.infer<typeof screenShareMode>;

/// The password is shown once here and kept only as a hash, so this answer is the only chance to
/// read it.
export const screenShareMade = answer({
  id: z.string(),
  token: z.string(),
  password: z.string(),
  mode: screenShareMode,
  url: z.string(),
  expiresAt: isoDate,
}).meta({ id: 'ScreenShareMade' });
export type ScreenShareMade = z.infer<typeof screenShareMade>;

export const screenShareLink = answer({
  id: z.string(),
  token: z.string(),
  dashboardId: z.string(),
  name: z.string().describe('The name the screen was shared under, which outlives a rename.'),
  mode: screenShareMode,
  createdBy: z.string(),
  createdAt: isoDate,
  expiresAt: isoDate,
  revokedAt: isoDate.nullable(),
  opens: z.number().int(),
}).meta({ id: 'ScreenShareLink' });
export type ScreenShareLink = z.infer<typeof screenShareLink>;

export const screenShares = answer({
  links: z.array(screenShareLink),
  ...paged,
  active: z.number().int().describe('Links neither revoked nor expired, over every page.'),
}).meta({
  id: 'ScreenShares',
});
export type ScreenShares = z.infer<typeof screenShares>;

export const newScreenShare = z
  .object({
    ...screenParameters.shape,
    mode: screenShareMode.optional().describe('live by default.'),
    days: z.number().int().optional(),
  })
  .meta({ id: 'NewScreenShare' });

/// What the recipient page gets: no session behind it, and nothing it can change about the question.
export const sharedScreen = answer({
  name: z.string(),
  mode: screenShareMode,
  widgets: z.array(ranWidget),
  takenAt: isoDate.nullable().describe('When a snapshot was taken; null on a live link.'),
  expiresAt: isoDate,
}).meta({ id: 'SharedScreen' });
export type SharedScreen = z.infer<typeof sharedScreen>;

const refusals = { 401: apiError, 403: apiError, 413: apiError };

export const DASHBOARD_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/dashboards',
    summary: "Every screen this caller may read: the install's, and their own private ones.",
    action: 'report.run',
    answers: { 200: dashboards, ...refusals },
  },
  {
    method: 'post',
    path: '/v1/dashboards',
    summary: 'Keep a screen.',
    action: 'report.save',
    body: newDashboard,
    answers: { 201: dashboard, 400: apiError, ...refusals },
  },
  {
    method: 'get',
    path: '/v1/dashboards/templates',
    summary: 'The screens an install can start from, as cards.',
    action: 'report.run',
    answers: { 200: templateCatalog, ...refusals },
  },
  {
    method: 'post',
    path: '/v1/dashboards/templates/{id}',
    summary: "A copy of a template, saved as this install's own screen.",
    action: 'report.save',
    readerZone: true,
    body: templateCopy,
    answers: { 201: dashboard, 400: apiError, 404: apiError, ...refusals },
  },
  {
    method: 'get',
    path: '/v1/dashboards/shares',
    summary: 'A page of the links somebody made onto a screen, newest first.',
    action: 'report.save',
    query: pageQuery,
    answers: { 200: screenShares, ...refusals },
  },
  {
    method: 'delete',
    path: '/v1/dashboards/shares/{id}',
    summary: 'Withdraw a link.',
    action: 'report.save',
    answers: { 200: okAnswer, 404: apiError, ...refusals },
  },
  {
    method: 'post',
    path: '/v1/dashboards/run',
    summary: 'Run a draft screen, or one card of it, with the parameters as they stand.',
    action: 'report.run',
    readerZone: true,
    body: runScreenBody,
    answers: { 200: ranScreen, 400: apiError, ...refusals },
  },
  {
    method: 'get',
    path: '/v1/dashboards/{id}',
    summary: 'One screen and its definition.',
    action: 'report.run',
    answers: { 200: dashboard, 404: apiError, ...refusals },
  },
  {
    method: 'patch',
    path: '/v1/dashboards/{id}',
    summary: 'Rename a screen, replace its cards, or change who may read it.',
    action: 'report.save',
    body: dashboardPatch,
    answers: { 200: dashboard, 400: apiError, 404: apiError, 409: apiError, ...refusals },
  },
  {
    method: 'delete',
    path: '/v1/dashboards/{id}',
    summary: 'The screen goes; the links onto it stop answering.',
    action: 'report.save',
    answers: { 200: okAnswer, 401: apiError, 403: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/dashboards/{id}/run',
    summary: 'Run a saved screen: the whole grid in one call, under the parameters sent.',
    action: 'report.run',
    readerZone: true,
    body: runScreenBody,
    answers: { 200: ranScreen, 400: apiError, 404: apiError, ...refusals },
  },
  {
    /// 403 is the install's own narrowing of who may share, which is a setting and not a role.
    method: 'post',
    path: '/v1/dashboards/{id}/share',
    summary: 'A link onto a screen for somebody with no account, live or a snapshot.',
    action: 'report.save',
    body: newScreenShare,
    answers: { 201: screenShareMade, 400: apiError, 404: apiError, ...refusals },
  },
  {
    method: 'post',
    path: '/v1/shared/{token}/open',
    summary: 'The far end of a link: the password is the whole of the authorisation.',
    action: null,
    body: openBody,
    answers: {
      200: sharedScreen,
      401: apiError,
      404: apiError,
      410: apiError,
      413: apiError,
      429: apiError,
    },
  },
];
