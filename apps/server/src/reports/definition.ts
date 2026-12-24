// How a stored dashboard definition becomes the cards a screen is read as.
import { cardsOf, type ReportSpec, type UnitCard } from '@routly/contract';
import type { Definition, StoredDefinition } from './dashboard.js';

/// A card whose widget asks without a window of its own gets the empty one a card made on a unit's
/// page carries: the screen's parameters stamp the real window on every run, and the card schema
/// wants the object there, so a definition read out of storage stays one the schema accepts back.
const withWindow = (card: UnitCard): UnitCard => {
  const widget = card.config.widget;
  const query = widget?.query as Record<string, unknown> | undefined;
  if (!query || typeof query !== 'object' || query.window) return card;
  return {
    ...card,
    config: {
      ...card.config,
      widget: { ...widget!, query: { ...query, window: { from: '', to: '' } } as ReportSpec },
    },
  };
};

/** A stored definition as cards, the widgets of a screen kept before cards read as report cards. */
export function readDefinition(stored: StoredDefinition, newKey: () => string): Definition {
  const cards = cardsOf(stored, newKey).map(withWindow);
  return stored.parameters ? { parameters: stored.parameters, cards } : { cards };
}

/// Where a card read out of the submitted definition came from: `cards[i].config...` for a native
/// card, `widgets[j]...` for one the shorthand expanded, in the order `cardsOf` emits them.
export function sourceAt(
  value: unknown,
  index: number,
): { query: string; title: string; key: string } {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as { cards?: unknown };
  const sentCards = Array.isArray(raw.cards) ? raw.cards.length : 0;
  return index < sentCards
    ? {
        query: `cards[${index}].config.widget.query`,
        title: `cards[${index}].config.title`,
        key: `cards[${index}].key`,
      }
    : {
        query: `widgets[${index - sentCards}].query`,
        title: `widgets[${index - sentCards}].title`,
        key: `widgets[${index - sentCards}].id`,
      };
}

/// The list key the caller sent, for a refusal about the whole list.
export function listAt(value: unknown): 'cards' | 'widgets' {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as { cards?: unknown };
  return Array.isArray(raw.cards) ? 'cards' : 'widgets';
}
