import type { StoredDashboard } from '../../../db/schema.js';

/// Six questions, not six datasets: somebody opening this knows what they want to find out, and
/// learns which table answers it afterwards.
export const GROUPS = [
  { key: 'driving', label: 'Driving', question: 'How much is the fleet moving?' },
  { key: 'safety', label: 'Safety', question: 'What is going wrong out there?' },
  { key: 'cameras', label: 'Cameras', question: 'Are the cameras up and recording?' },
  { key: 'footage', label: 'Footage', question: 'What video do we hold, and how much of it?' },
  { key: 'review', label: 'Review', question: 'Is anybody keeping up with the events?' },
  { key: 'fleet', label: 'Fleet', question: 'What is in the fleet right now?' },
] as const;

export type GroupKey = (typeof GROUPS)[number]['key'];

/// The id is minted when somebody takes a copy, and a template's window is stamped on then too, so
/// a template widget is a report widget short of both; a copy carries each one as a report card.
export type Widget = Omit<NonNullable<StoredDashboard['widgets']>[number], 'id' | 'query'> & {
  query?: Record<string, unknown>;
};

export type Template = {
  id: string;
  group: GroupKey;
  name: string;
  about: string;
  /// How many days back the copy's window reaches, today counted. A snapshot source takes one.
  days: number;
  widgets: Widget[];
};
