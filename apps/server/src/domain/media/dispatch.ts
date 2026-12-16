// The dispatcher that hands SD pulls to the gateway, one camera at a time.
// A camera that took an order and never dialled must not block its own queue forever.

import { and, asc, eq, inArray } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { type SdRequest as SdRequestRow, sdRequest, vehicle } from '../../db/schema.js';
import { askGateway, gatewayConfigured, gatewayRefusal, isFinal } from '../../infra/gateway.js';
import { newId } from '../../infra/id.js';
import { onCamera } from '../core/index.js';

export interface Dispatched {
  told: number;
  failed: number;
}

/// `offline` is a pull that has to wait; `gateway` says the wait is the gateway's own doing, so no
/// camera was asked and the pull has not been refused by one.
type Tell = { ok?: boolean; offline?: boolean; gateway?: boolean; error?: string };

/**
 * Whether a pull the camera did not answer is out of chances. A link pull is asked again until its
 * own day is up; a now pull a few times, because a parked camera takes an order and goes back to
 * sleep, and is awake on a later connection, the way live view gets through by asking again.
 * `attempts` counts the try that just went unanswered.
 */
function spent(
  row: { mode: 'now' | 'when_online'; askedAt: Date },
  attempts: number,
  now: Date,
): boolean {
  return row.mode === 'when_online'
    ? now.getTime() - row.askedAt.getTime() > limits.footage.linkDeadline
    : attempts >= limits.footage.refusals;
}

const NEVER_BACK = 'the camera never came back';
const GATEWAY_DOWN = 'the gateway is unreachable';
const NO_GATEWAY = 'no gateway is configured on this install';
const WAITING = 'waiting for the camera';

async function timedOut(now: Date): Promise<number> {
  const running = await db
    .select(columns(sdRequest))
    .from(sdRequest)
    .where(eq(sdRequest.status, 'running'));
  let failed = 0;

  for (const row of running) {
    /// A `running` row with no send time cannot be waited on: nothing recorded when it went out,
    /// so left alone it would hold its camera's queue for ever. Treated as long overdue.
    const sent = row.sentAt?.getTime() ?? 0;
    /// Playback runs at the speed it was filmed, so a longer window takes longer to arrive. Once
    /// the camera took the order the stream starts at once whatever the mode, so a link pull gets
    /// the same short wait: the long one is for a camera to come online, and a running pull holds
    /// every other pull of its camera.
    const playing = row.to.getTime() - row.from.getTime();
    if (now.getTime() - sent <= playing + limits.footage.nowDeadline) continue;

    const gaveUp = spent(row, row.attempts, now);
    await db
      .update(sdRequest)
      .set(
        gaveUp
          ? {
              status: 'failed',
              error: row.mode === 'now' ? 'the camera never sent it' : NEVER_BACK,
            }
          : row.mode === 'when_online'
            ? { status: 'waiting', error: WAITING }
            : { status: 'queued', error: 'asking the camera again' },
      )
      .where(and(eq(sdRequest.id, row.id), eq(sdRequest.status, 'running')));
    if (gaveUp) failed += 1;
  }

  return failed;
}

async function open(mode: 'now' | 'when_online') {
  const statuses: SdRequestRow['status'][] = ['queued', 'waiting'];
  return await db
    .select({
      id: sdRequest.id,
      vehicleId: sdRequest.vehicleId,
      channels: sdRequest.channels,
      from: sdRequest.from,
      to: sdRequest.to,
      mode: sdRequest.mode,
      quality: sdRequest.quality,
      attempts: sdRequest.attempts,
      status: sdRequest.status,
      askedAt: sdRequest.askedAt,
      ident: vehicle.ident,
    })
    .from(sdRequest)
    .leftJoin(vehicle, eq(vehicle.id, sdRequest.vehicleId))
    .where(and(eq(sdRequest.mode, mode), inArray(sdRequest.status, statuses)))
    .orderBy(asc(sdRequest.askedAt));
}

async function tell(
  ident: string,
  target: {
    id: string;
    vehicleId: string;
    channel: number;
    from: Date;
    to: Date;
    quality: 'sd' | 'hd';
  },
): Promise<Tell> {
  /// Played back over the media connection and recorded by the gateway, not uploaded by FTP: the
  /// cameras in the field take an FTP order and never dial, while playback is the same stream
  /// live view already proves. The window arrives in about its own length.
  const answer = await askGateway(ident, '/playback', {
    requestId: target.id,
    channel: target.channel,
    /// The card is indexed by the camera's own clock.
    from: await onCamera(target.vehicleId, target.from),
    to: await onCamera(target.vehicleId, target.to),
    stream: target.quality === 'hd' ? 'main' : 'sub',
    record: true,
  });

  /// A gateway that is down or unwell has not refused anything: the camera may be perfectly
  /// reachable, so the pull waits and is told again. A camera away, busy with another pull, or
  /// declining the order spends an attempt: a camera that refuses a playback takes the same order
  /// a few tries later, the way live view gets through. Any other final refusal is this pull being
  /// refused — telling it four more times would collect the same answer four more times.
  if (!answer) return { offline: true, gateway: true };
  if (!answer.ok) {
    const { code, error } = await gatewayRefusal(answer);
    if (code === 'not_connected') return { offline: true };
    if (code === 'busy' || code === 'refused') return { offline: true, error };
    if (code === 'not_found' || isFinal(code, answer.status)) return { error };
    return { offline: true, gateway: true };
  }
  /// A 2xx is the camera's acknowledgement: the order was taken. The gateway answers with the
  /// command it sent, not an `ok` flag, so the status is what counts.
  return { ok: true };
}

/**
 * 0x9206 carries one channel, so a pull of several cameras goes out as one row per channel: the
 * first channel stays on this row, each other one becomes a row of its own, asked at the same
 * moment so it keeps its place in the queue. The row is already claimed; the new ones are not.
 */
async function splitByChannel(id: string): Promise<number | null> {
  const row = (await db.select(columns(sdRequest)).from(sdRequest).where(eq(sdRequest.id, id)))[0];
  const [first, ...rest] = row?.channels ?? [];
  if (!row || first === undefined) return null;
  if (rest.length === 0) return first;
  await db.transaction(async (tx) => {
    await tx
      .update(sdRequest)
      .set({ channels: [first] })
      .where(eq(sdRequest.id, id));
    for (const channel of rest)
      await tx
        .insert(sdRequest)
        .values({ ...row, id: newId(), channels: [channel], status: 'queued', sentAt: null });
  });
  return first;
}

type Open = Awaited<ReturnType<typeof open>>[number];

/// Takes a pull for this pass before the gateway is asked, so a second pass that saw it open too
/// finds it taken. `sentAt` starts the clock the timeout sweep reads.
async function claim(row: Open, now: Date): Promise<boolean> {
  const taken = await db
    .update(sdRequest)
    .set({ status: 'running', sentAt: now })
    .where(and(eq(sdRequest.id, row.id), inArray(sdRequest.status, ['queued', 'waiting'])))
    .returning({ id: sdRequest.id });
  return taken.length > 0;
}

/**
 * Writes what the gateway said about one pull and names the outcome: sent to the camera, failed
 * for good, or left open for a later run.
 */
async function settle(row: Open, answer: Tell, now: Date): Promise<'told' | 'failed' | 'open'> {
  /// The pull was claimed as `running` before the gateway was asked; if the timeout sweep moved it
  /// meanwhile, that move stands.
  const waiting = and(eq(sdRequest.id, row.id), eq(sdRequest.status, 'running'));
  const written = async (set: Partial<typeof sdRequest.$inferInsert>) =>
    (await db.update(sdRequest).set(set).where(waiting).returning({ id: sdRequest.id })).length > 0;

  if (answer.ok === true) {
    const sent = await written({ sentAt: now, attempts: row.attempts + 1, error: null });
    return sent ? 'told' : 'open';
  }
  if (!answer.offline) {
    const refused = await written({
      status: 'failed',
      error: answer.error ?? 'the gateway said no',
    });
    return refused ? 'failed' : 'open';
  }
  /// A link pull is told again every run, so the only thing that ends it is the clock: a camera
  /// that has not come back in a day is not coming back for this window, and the row would
  /// otherwise be re-told for ever and keep a slot in every run.
  /// A gateway that did not answer used up none of the camera's chances: an outage of a minute
  /// would otherwise fail every queued pull as 'camera offline' with no camera asked. A now pull
  /// is bounded by its own deadline instead.
  const link = row.mode === 'when_online';
  const attempts = answer.gateway ? row.attempts : row.attempts + 1;
  const gaveUp = answer.gateway
    ? link
      ? spent(row, attempts, now)
      : now.getTime() - row.askedAt.getTime() > limits.footage.nowDeadline
    : spent(row, attempts, now);
  const noted = await written({
    status: gaveUp ? 'failed' : link ? 'waiting' : 'queued',
    error: link
      ? gaveUp
        ? NEVER_BACK
        : WAITING
      : answer.gateway
        ? GATEWAY_DOWN
        : (answer.error ?? 'camera offline'),
    attempts,
  });
  return noted && gaveUp ? 'failed' : 'open';
}

/// With no gateway nothing can ever be asked of a camera: a queued pull would wait for ever.
async function failUnsendable(): Promise<number> {
  const gone = await db
    .update(sdRequest)
    .set({ status: 'failed', error: NO_GATEWAY })
    .where(inArray(sdRequest.status, ['queued', 'waiting']))
    .returning({ id: sdRequest.id });
  return gone.length;
}

export async function dispatchPulls(now = new Date()): Promise<Dispatched> {
  let failed = await timedOut(now);
  if (!gatewayConfigured()) return { told: 0, failed: failed + (await failUnsendable()) };

  const busy = new Set(
    (
      await db
        .select({ vehicleId: sdRequest.vehicleId })
        .from(sdRequest)
        .where(eq(sdRequest.status, 'running'))
    ).map((row) => row.vehicleId),
  );

  const queue = [...(await open('now')), ...(await open('when_online'))];
  let told = 0;
  let claimed = 0;

  for (const row of queue) {
    if (claimed >= limits.footage.perRun) break;
    if (!row.ident || busy.has(row.vehicleId)) continue;
    if (!(await claim(row, now))) continue;
    claimed += 1;

    const channel = await splitByChannel(row.id);
    if (channel === null) {
      await db
        .update(sdRequest)
        .set({ status: row.status, sentAt: null })
        .where(and(eq(sdRequest.id, row.id), eq(sdRequest.status, 'running')));
      continue;
    }
    const answer = await tell(row.ident, {
      id: row.id,
      vehicleId: row.vehicleId,
      channel,
      from: row.from,
      to: row.to,
      quality: row.quality,
    });
    const outcome = await settle(row, answer, now);
    if (outcome === 'told') {
      busy.add(row.vehicleId);
      told += 1;
    } else if (outcome === 'failed') failed += 1;
  }

  return { told, failed };
}
