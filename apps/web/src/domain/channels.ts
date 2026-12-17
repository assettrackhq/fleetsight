// A unit's camera channels as pickers want them: numbered, named, and only the ones switched on.
// The server refuses an off channel anyway; hiding it here just keeps the refusal from being met.
import type { Unit } from '@/api';
import { m } from '@/paraglide/messages.js';

export type NumberedChannel = { n: number; name: string; on: boolean };

export const channelsOf = (unit: Unit | null): NumberedChannel[] =>
  (unit?.channels ?? []).map((c, i) => ({ n: i + 1, name: c.name, on: c.on }));

export const usableChannels = (unit: Unit | null): NumberedChannel[] =>
  channelsOf(unit).filter((c) => c.on);

/** The unit with every channel outside `allowed` switched off, keeping each channel's number. */
export const restrictChannels = (unit: Unit, allowed: number[]): Unit => ({
  ...unit,
  channels: unit.channels.map((c, at) => ({ ...c, on: c.on && allowed.includes(at + 1) })),
});

export const channelName = (unit: Unit | null, n: number | null): string =>
  n === null ? '—' : (unit?.channels[n - 1]?.name ?? m.labels_term_channel_n({ n }));
