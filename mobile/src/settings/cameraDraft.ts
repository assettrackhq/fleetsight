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
  return { channels, cameraChannels: count };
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
  ...draft,
  count,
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
