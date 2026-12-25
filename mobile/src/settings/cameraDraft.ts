import type { Channel, Unit, UnitPatch, VehicleRow } from '@/api/schema';

/** The only camera fields the Settings PATCH may carry. */
export interface CameraDraft {
  count: number | null;
  channels: Channel[];
}

export const cameraDraft = (unit: Pick<Unit, 'cameraChannels' | 'channels'>): CameraDraft => ({
  count: unit.cameraChannels,
  channels: unit.channels.map((channel) => ({ ...channel })),
});

export function cameraPatch({ count, channels }: CameraDraft): UnitPatch {
  // A unit with no camera has no list to replace; installed servers reject an explicitly empty one.
  return { ...(channels.length > 0 ? { channels } : {}), cameraChannels: count };
}

export function editCamera(draft: CameraDraft, at: number, change: Partial<Channel>): CameraDraft {
  return {
    ...draft,
    channels: draft.channels.map((channel, index) =>
      index === at ? { ...channel, ...change } : channel,
    ),
  };
}

export const chooseCamera = (draft: CameraDraft, count: number | null): CameraDraft => ({
  count,
  channels:
    count !== null && draft.channels.length === 0
      ? // Match channelsOf: defaults are enabled and numbered, never an invalid empty camera list.
        Array.from({ length: count }, (_, at) => ({ name: `Channel ${at + 1}`, on: true }))
      : draft.channels,
});

/** A failed send has no answer to apply; the caller retains its unmodified draft and error. */
export async function saveCamera(
  id: string,
  draft: CameraDraft,
  send: (call: { params: { id: string }; body: UnitPatch }) => Promise<VehicleRow | null>,
): Promise<CameraDraft | null> {
  const answer = await send({ params: { id }, body: cameraPatch(draft) });
  return answer === null ? null : cameraDraft(answer);
}
