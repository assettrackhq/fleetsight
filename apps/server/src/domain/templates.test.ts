import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  GROUPS,
  MOCK_TEMPLATES_PATH,
  mockTemplates,
  TEMPLATES,
  templateDefinition,
} from './dashboards/templates/index.js';

describe('the demo copy of the catalogue', () => {
  it('matches this file, or `pnpm gen:mock` was not run', () => {
    expect(readFileSync(MOCK_TEMPLATES_PATH, 'utf8')).toBe(mockTemplates());
  });
});

describe('TEMPLATES', () => {
  it('has a unique id for every template', () => {
    const ids = TEMPLATES.map((one) => one.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('leaves no group without a screen behind its question', () => {
    for (const group of GROUPS) {
      expect(TEMPLATES.some((one) => one.group === group.key)).toBe(true);
    }
  });

  it('reaches back at least one day', () => {
    for (const one of TEMPLATES) expect(one.days).toBeGreaterThanOrEqual(1);
  });

  it('carries no window of its own: the dates arrive with the copy', () => {
    for (const one of TEMPLATES) {
      for (const widget of one.widgets) expect(widget.query?.window).toBeUndefined();
    }
  });
});

describe('templateDefinition', () => {
  const now = new Date('2026-03-10T12:00:00Z');

  it('stamps the same window on the bar and on every query', async () => {
    const one = TEMPLATES.find((item) => item.days === 7) ?? TEMPLATES[0]!;
    const made = (await templateDefinition(one, 'UTC', now)) as {
      parameters: { from: string; to: string };
      cards: { config: { widget?: { query?: { window?: { from: string; to: string } } } } }[];
    };
    expect(made.parameters.to).toBe('2026-03-10');
    expect(made.parameters.from).toBe(
      new Date(now.getTime() - (one.days - 1) * 86_400_000).toISOString().slice(0, 10),
    );
    expect(made.cards).toHaveLength(one.widgets.length);
    for (const card of made.cards) {
      const query = card.config.widget?.query;
      if (query) expect(query.window).toEqual(made.parameters);
    }
  });

  it('counts today, so a one-day template is a window of one day', async () => {
    const made = (await templateDefinition({ ...TEMPLATES[0]!, days: 1 }, 'UTC', now)) as {
      parameters: { from: string; to: string };
    };
    expect(made.parameters.from).toBe(made.parameters.to);
  });

  it('copies a note as a note card: it asks the database nothing', async () => {
    type Card = { config: { data: string; widget?: unknown } };
    const cards = (
      await Promise.all(
        TEMPLATES.map(
          async (one) => ((await templateDefinition(one, 'UTC', now)) as { cards: Card[] }).cards,
        ),
      )
    ).flat();
    const notes = cards.filter((card) => card.config.data === 'note');
    expect(notes.every((card) => card.config.widget === undefined)).toBe(true);
    expect(
      cards.filter((card) => card.config.data !== 'note').every((card) => card.config.widget),
    ).toBe(true);
  });
});
