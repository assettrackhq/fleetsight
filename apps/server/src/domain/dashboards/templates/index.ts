// The catalogue a blank builder is useless without: six questions an install asks on its
// first day, each with a couple of screens behind it. A template is a definition with no
// dates in it — the window is stamped on when somebody takes their own copy.
import { fileURLToPath } from 'node:url';
import { type Widget as ContractWidget, cardOfWidget } from '@fleetsight-core/contract';
import { dayIn, shiftDay } from '../../../reports/day.js';
import { installZone } from '../../settings/index.js';
import { CAMERAS } from './cameras.js';
import { DRIVING } from './driving.js';
import { FLEET } from './fleet.js';
import { FOOTAGE } from './footage.js';
import { REVIEW } from './review.js';
import { SAFETY } from './safety.js';
import type { Template } from './types.js';
import { GROUPS } from './types.js';

export { GROUPS, type GroupKey, type Template } from './types.js';

export const TEMPLATES: Template[] = [
  ...DRIVING,
  ...SAFETY,
  ...CAMERAS,
  ...FOOTAGE,
  ...REVIEW,
  ...FLEET,
];

export const getTemplate = (id: string): Template | undefined =>
  TEMPLATES.find((one) => one.id === id);

/**
 * A template as a definition somebody can keep: its widgets as report cards, with today's window
 * stamped into every query and into the parameter bar. The dates live here rather than in the
 * catalogue, so a copy taken in March is not a screen about last year.
 */
export async function templateDefinition(
  one: Template,
  now = new Date(),
  zone?: string,
): Promise<unknown> {
  const to = dayIn(now.getTime(), zone ?? (await installZone()));
  const from = shiftDay(to, -(one.days - 1));
  const window = { from, to };
  return {
    parameters: window,
    cards: one.widgets.map((widget, index) =>
      cardOfWidget(
        (widget.query === undefined
          ? widget
          : { ...widget, query: { ...widget.query, window } }) as ContractWidget,
        `w${index + 1}`,
      ),
    ),
  };
}

/// The demo serves the catalogue with no server behind it, so it carries this file's data as JSON.
/// `scripts/gen-mock-templates.ts` writes it and `templates.test.ts` fails when the two disagree.
export const MOCK_TEMPLATES_PATH = fileURLToPath(
  new URL('../../../../../web/src/mock/templates.json', import.meta.url),
);

export const mockTemplates = () =>
  `${JSON.stringify({ groups: GROUPS, templates: TEMPLATES }, null, 2)}\n`;
