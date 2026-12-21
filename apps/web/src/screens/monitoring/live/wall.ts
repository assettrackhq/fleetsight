import { MINUTE_MS } from '@/domain/time';

/** Ten minutes of watching, then the wall asks whether anyone is still there. */
export const ASK_AFTER_MS = 10 * MINUTE_MS;

export type Cam = { vehicleId: string; channel: number };
