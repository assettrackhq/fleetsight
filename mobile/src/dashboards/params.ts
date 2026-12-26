// Native parameters never contain a saved definition. Only this module serializes them for a run.
import type { RanWidget, RunScreenBody, ScreenParameters, UnitCard } from '@/api/schema';

export type { ScreenParameters } from '@/api/schema';

export const RANGE_CHOICES = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
] as const;

export const GROUP_CHOICES = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
] as const;

export const COMPARE_CHOICES = [
  { value: 'off', label: 'Off' },
  { value: 'previous', label: 'Previous' },
  { value: 'week', label: 'Week back' },
  { value: 'month', label: 'Month back' },
  { value: 'custom', label: 'Custom comparison' },
] as const;

export function initialParameters(
  saved: ScreenParameters | undefined,
  today: string,
): ScreenParameters {
  if (!saved) return { range: '7d' };
  if (saved.range) return { ...saved };
  return {
    ...saved,
    ...(saved.from || saved.to
      ? { from: saved.from ?? today, to: saved.to ?? today }
      : { range: '7d' as const }),
  };
}

/** A named range is a name, not a local rewrite into unix timestamps. Empty scope means the fleet. */
export function runBody(parameters: ScreenParameters): RunScreenBody {
  const scope = {
    ...(parameters.unitIds?.length ? { unitIds: parameters.unitIds } : {}),
    ...(parameters.groupIds?.length ? { groupIds: parameters.groupIds } : {}),
    ...(parameters.groupBy ? { groupBy: parameters.groupBy } : {}),
    ...(parameters.compare ? { compare: parameters.compare } : {}),
    ...(parameters.compare === 'custom'
      ? { compareFrom: parameters.compareFrom, compareTo: parameters.compareTo }
      : {}),
  };
  return parameters.range
    ? { range: parameters.range, ...scope }
    : { from: parameters.from, to: parameters.to, ...scope };
}

export interface BoardItem {
  key: string;
  card?: UnitCard;
  ran?: RanWidget;
}

/** Match by card id, not array index: console-only cards leave gaps in the run answer. */
export function boardItems(cards: UnitCard[], widgets: RanWidget[]): BoardItem[] {
  const answers = new Map(widgets.map((widget) => [widget.id, widget]));
  return cards.map((card) => ({ key: card.key, card, ran: answers.get(card.key) }));
}

export const consoleOnly = (card: UnitCard): boolean =>
  card.config.data !== 'report' && card.config.data !== 'note';
