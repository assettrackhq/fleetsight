// Asking the camera for one second's still through the console's API client: the frame route
// answers a picture, but the gallery only needs to know the server has kept it.

import { api } from '@/api';

export type StillAsk = { at: number; channel: number };

export const framePath = (unitId: string, asked: StillAsk) =>
  `/vehicles/${unitId}/frame?channel=${asked.channel}&at=${encodeURIComponent(new Date(asked.at).toISOString())}`;

/** Asks for the still at that second; resolves once it is kept, and rejects as the client does. */
export const askFrame = (unitId: string, asked: StillAsk, signal?: AbortSignal) =>
  api.file(framePath(unitId, asked), signal);
