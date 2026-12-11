// An order to one camera through the gateway, and the ways it can be refused, said once for the
// console's routes and the stills alike. Which HTTP status a refusal becomes is the route's choice.
import type { CameraFault } from '@fleetsight-core/contract';
import { limits } from '../../config/limits.js';
import { askGateway, gatewayConfigured, gatewayRefusal } from '../../infra/gateway.js';
import { channelOn, findCamera, isChannelNumber } from '../fleet/index.js';

export type CameraRefusal = {
  reason:
    | 'bad_channel'
    | 'no_vehicle'
    | 'channel_off'
    | 'no_gateway'
    | 'unreachable'
    | 'offline'
    | 'not_found'
    | 'busy'
    | 'refused';
  error: string;
  fault?: CameraFault;
};

export const isRefusal = (value: object): value is CameraRefusal => 'reason' in value;

export type Camera = NonNullable<Awaited<ReturnType<typeof findCamera>>>;

/// The unit's camera, and the channel asked of it when there is one: a channel switched off on the
/// unit has to mean off here too, or the setting is decoration.
export async function cameraOf(
  vehicleId: string,
  channel?: number,
): Promise<Camera | CameraRefusal> {
  if (channel !== undefined && !isChannelNumber(channel)) {
    return { reason: 'bad_channel', error: 'a channel is a number' };
  }
  const found = await findCamera(vehicleId);
  if (!found) return { reason: 'no_vehicle', error: 'no such vehicle' };
  if (channel !== undefined && !channelOn(found, channel)) {
    return { reason: 'channel_off', error: 'that channel is switched off' };
  }
  return found;
}

/// The gateway's answer when it said yes; otherwise why not. A refusal is read once, here, so its
/// body is never forwarded as it came.
export async function askCamera(
  ident: string,
  path: string,
  body?: Record<string, unknown>,
  deadline = limits.gateway.deadline,
): Promise<Response | CameraRefusal> {
  if (!gatewayConfigured()) return { reason: 'no_gateway', error: 'no gateway configured' };
  const answer = await askGateway(ident, path, body, deadline);
  if (!answer) return { reason: 'unreachable', error: 'gateway unreachable' };
  if (answer.ok) return answer;
  const refusal = await gatewayRefusal(answer);
  if (refusal.fault === 'offline') return { reason: 'offline', ...refusal };
  if (answer.status === 404) return { reason: 'not_found', ...refusal };
  if (answer.status === 429) return { reason: 'busy', ...refusal };
  return { reason: 'refused', ...refusal };
}
