// An order to one camera through the gateway, and the ways it can be refused, said once for the
// console's routes and the stills alike. Which HTTP status a refusal becomes is the route's choice.
import type { CameraFault, Reach } from '@fleetsight/contract';
import { limits } from '../../config/limits.js';
import { askGateway, gatewayConfigured, gatewayRefusal, isFinal } from '../../infra/gateway.js';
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
  const { error, code, fault } = await gatewayRefusal(answer);
  const said = fault ? { error, fault } : { error };
  if (code === 'not_connected') return { reason: 'offline', ...said };
  if (code === 'not_found') return { reason: 'not_found', ...said };
  if (code === 'busy') return { reason: 'busy', ...said };
  if (isFinal(code, answer.status)) return { reason: 'refused', ...said };
  // A gateway that fails, or a camera that went quiet, is not the camera refusing: the order is
  // worth sending again.
  return { reason: 'unreachable', ...said };
}

const REACHED = ['answered', 'silent', 'not_connected'] as const;

/**
 * Whether the camera answers right now, asked through the gateway. A question that never reached
 * the camera is an answer too, so only a gateway that said something unreadable is a refusal.
 * Null when there is no such unit.
 */
export async function reachCamera(vehicleId: string): Promise<Reach | CameraRefusal | null> {
  const found = await findCamera(vehicleId);
  if (!found) return null;
  const none = { rttMs: null, heartbeatSeconds: null };
  const answer = await askCamera(found.ident, '/reach', {});
  if (isRefusal(answer)) {
    if (answer.reason === 'no_gateway' || answer.reason === 'unreachable')
      return { state: answer.reason, ...none };
    if (answer.reason === 'offline') return { state: 'not_connected', ...none };
    return answer;
  }
  const said = (await answer.json().catch(() => null)) as {
    state?: unknown;
    rttMs?: unknown;
    heartbeatSeconds?: unknown;
  } | null;
  const state = REACHED.find((s) => s === said?.state);
  if (!state) return { reason: 'refused', error: 'the gateway answered something unreadable' };
  const whole = (n: unknown) => (Number.isSafeInteger(n) ? (n as number) : null);
  return { state, rttMs: whole(said?.rttMs), heartbeatSeconds: whole(said?.heartbeatSeconds) };
}
