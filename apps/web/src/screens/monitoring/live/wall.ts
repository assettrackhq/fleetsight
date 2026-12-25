import { MINUTE_MS } from '@/domain/time';

/** Ten minutes of watching, then the wall asks whether anyone is still there. */
export const ASK_AFTER_MS = 10 * MINUTE_MS;

export type Cam = { vehicleId: string; channel: number };

/** The windows up for units still offered here: one whose camera was taken away holds no place, and
 *  its window is back when the camera is. */
export const onWallOf = (boxes: Record<string, unknown>, units: { id: string }[] | null) =>
  Object.keys(boxes).filter((id) => units?.some((u) => u.id === id));
