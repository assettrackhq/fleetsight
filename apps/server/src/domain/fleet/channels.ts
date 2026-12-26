// A unit's camera channels: the name a person gave each one, and whether it may be used at all.
// "Off" is a privacy switch: an off channel is neither watched live nor pulled off the card.

/** What is stored per channel, in channel order: index 0 is channel 1. */
export type Channel = { name: string; on: boolean };

const NAME_MAX = 40;

/// The most channels a camera on the protocol carries; a channel number is 1 to this.
export const CHANNELS_MAX = 16;

export const isChannelNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= CHANNELS_MAX;

export const COUNT_REFUSED = `channels must be a whole number from 0 to ${CHANNELS_MAX}`;

/// The number of cameras as it is stored: 0 and null both say there is none and are kept as null,
/// so nothing downstream meets a second way to say it. Undefined for a count no unit can have.
export const cameraCount = (value: unknown): number | null | undefined =>
  value === 0 || value === null ? null : isChannelNumber(value) ? value : undefined;

/** Every channel the camera has, stored names first and defaults for the rest. */
export function channelsOf(unit: {
  cameraChannels: number | null;
  channels: Channel[];
}): Channel[] {
  if (unit.cameraChannels === null) return [];
  return Array.from({ length: Math.max(1, unit.cameraChannels) }, (_, i) => {
    const kept = unit.channels[i];
    return {
      name: kept?.name.trim() || `Channel ${i + 1}`,
      on: kept?.on ?? true,
    };
  });
}

export function channelOn(
  unit: { cameraChannels: number | null; channels: Channel[] },
  channel: number,
): boolean {
  return channelsOf(unit)[channel - 1]?.on === true;
}

/** A channel list as a request body sends it, or the reason it is refused. */
export function parseChannels(value: unknown): Channel[] | { error: string } {
  if (!Array.isArray(value) || value.length === 0 || value.length > CHANNELS_MAX)
    return { error: `channels is a list of 1 to ${CHANNELS_MAX}` };
  const out: Channel[] = [];
  for (const item of value) {
    const { name, on } = (item ?? {}) as { name?: unknown; on?: unknown };
    if (typeof name !== 'string' || name.trim().length > NAME_MAX || typeof on !== 'boolean')
      return {
        error: `each channel needs a name up to ${NAME_MAX} characters and on: true or false`,
      };
    out.push({ name: name.trim(), on });
  }
  return out;
}
