// One cell of a grid, for a unit's General views and a dashboard alike: where it sits, what it reads
// and how it draws it. A report widget is what a chart card asks; a dashboard from before cards was
// a grid of widgets, and `cardOfWidget` is how one is read as a card.
import { z } from 'zod';
import { answer } from './primitives.js';
import { reportSpec, viewKind } from './reports.js';

export const widgetView = answer({
  kind: viewKind,
  field: z.string().optional().describe('Which column a one-number or a chart view reads.'),
  text: z.string().optional().describe("A note's words; only the `text` view has them."),
}).meta({ id: 'WidgetView' });
export type WidgetView = z.infer<typeof widgetView>;

export const widgetLayout = answer({
  x: z.number().int(),
  y: z.number().int(),
  w: z.number().int(),
  h: z.number().int(),
}).meta({ id: 'WidgetLayout' });
export type WidgetLayout = z.infer<typeof widgetLayout>;

export const widget = answer({
  id: z.string().optional(),
  title: z.string().optional(),
  layout: widgetLayout,
  query: reportSpec.optional().describe('Absent for a note: the one widget that asks nothing.'),
  view: widgetView,
}).meta({ id: 'Widget' });
export type Widget = z.infer<typeof widget>;

/// What one card reads and how it draws it. `data` names a kind of data the console knows; one it
/// does not know is dropped when the view is read, not refused here.
export const cardConfig = answer({
  data: z
    .string()
    .describe(
      'info, events, tasks, sensors, video; `report` for any report widget, `note` for words.',
    ),
  show: z
    .string()
    .describe('How the card draws its data: list, map, table, number, line, bars, pie, text.'),
  fields: z.array(z.string()).describe('Picked fields in the order shown; empty shows them all.'),
  only: z.record(z.string(), z.array(z.string())).describe('Per narrowing, the values kept.'),
  time: z.string().optional().describe('No longer read: every card follows the page period.'),
  title: z.string().optional(),
  widget: widget
    .optional()
    .describe(
      "A number, line, bars, pie or table card's question: the report engine's or a sensor's.",
    ),
  text: z.string().optional().describe("A note's words; only a `note` card has them."),
  reportId: z
    .string()
    .optional()
    .describe(
      'A `report` card showing a saved template, as a table over the page’s units and period. It wins over `widget`.',
    ),
  compare: z
    .enum(['period', 'month', 'year'])
    .optional()
    .describe('No longer read: every chart compares with the period the page compares with.'),
}).meta({ id: 'CardConfig' });
export type CardConfig = z.infer<typeof cardConfig>;

export const unitCard = answer({
  key: z.string(),
  x: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('The first column, from 0, of twelve. Cards stored before positions have none.'),
  y: z.number().int().min(0).optional().describe('The first row, from 0.'),
  w: z.number().int().describe('Columns across, of twelve.'),
  h: z.number().int().describe('Rows down.'),
  config: cardConfig,
}).meta({ id: 'UnitCard' });
export type UnitCard = z.infer<typeof unitCard>;
