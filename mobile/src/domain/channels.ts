// A unit's camera channels as the console numbers them: the n-th entry of `channels` is channel n.
import type { Unit } from '@/api/schema';

export interface NumberedChannel {
  n: number;
  name: string;
  on: boolean;
}

const channelsOf = (unit: Unit | null | undefined): NumberedChannel[] =>
  (unit?.channels ?? []).map((channel, at) => ({ n: at + 1, name: channel.name, on: channel.on }));

/** The channels worth asking a stream of: switched on, and not reported lost by the camera. */
export const usableChannels = (unit: Unit | null | undefined): NumberedChannel[] =>
  channelsOf(unit).filter((c) => c.on && !unit?.cameraLostChannels.includes(c.n));
