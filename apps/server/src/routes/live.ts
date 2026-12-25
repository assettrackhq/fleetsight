// Starting and stopping a live view, and serving the playlist the gateway writes.
// The camera dials the gateway; the console only sends commands and reads files.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, normalize, resolve, sep } from 'node:path';
import { Hono } from 'hono';
import { can } from '../access/rbac.js';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { onCamera } from '../domain/core/index.js';
import { channelOn, findCamera } from '../domain/fleet/index.js';
import {
  asDate,
  askCamera,
  cameraOf,
  discardRecording,
  endRecording,
  findRecording,
  isRefusal,
  saveAsEvent,
  startRecording,
} from '../domain/media/index.js';
import { webStream } from '../infra/webStream.js';
import { audited, bodyOf, may, refused, signedIn, type Vars } from './kit.js';

export const live = new Hono<Vars>();

const LIVE = resolve(env.liveDir);
/// Playlist and segment names the gateway writes. Anything else is not ours to serve.
const NAME = /^[A-Za-z0-9._-]+\.(m3u8|ts|mp4|m4s)$/;
/// The gateway cuts fMP4 (init.mp4 + .m4s) so H.265 plays outside Safari; older ones wrote .ts.
const TYPE: Record<string, string> = {
  m3u8: 'application/vnd.apple.mpegurl',
  ts: 'video/mp2t',
  mp4: 'video/mp4',
  m4s: 'video/iso.segment',
};

const GATEWAY_STALLED = 'the gateway stopped answering';

/// The gateway's deadline covers its body too: a body that stalls rejects the read, which is the
/// gateway not answering, not a fault of ours.
const bodyText = (answer: Response): Promise<string | null> => answer.text().catch(() => null);

live.post('/:vehicleId', signedIn, async (c) => {
  const vehicleId = c.req.param('vehicleId');

  const body = await bodyOf<{
    channel?: number;
    audio?: boolean;
    sub?: boolean;
    stop?: boolean;
    record?: boolean;
    from?: string;
  }>(c);
  const channel = Number(body.channel ?? 1);
  const from = body.from === undefined ? null : asDate(body.from);
  if (body.from !== undefined && !from) return c.json({ error: 'a moment: from' }, 400);
  const found = await cameraOf(vehicleId, channel);
  if (isRefusal(found)) return refused(c, found);

  // Off the card: played from the moment into the playlist live uses, so the same player shows it.
  // The card is indexed by the camera's own clock.
  // Armed before the camera dials: a record order sent after it finds no stream yet.
  const record = body.record === true && can(c.get('user')?.role ?? 'viewer', 'video.record');
  const answer = from
    ? body.stop === true
      ? await askCamera(found.ident, '/playback/stop', { channel })
      : await askCamera(found.ident, '/playback', {
          channel,
          // SD asks for the card's sub stream; a camera that recorded only the main one sends that.
          stream: body.sub === true ? 'sub' : 'main',
          record,
          from: await onCamera(vehicleId, from),
          to: await onCamera(vehicleId, new Date(from.getTime() + limits.footage.watchFromCard)),
        })
    : await askCamera(found.ident, '/live', {
        channel,
        audio: body.audio === true,
        sub: body.sub === true,
        stop: body.stop === true,
        record,
      });

  if (isRefusal(answer)) return refused(c, answer, true);
  await audited(c, 'live.watch', found.ident, {
    channel,
    stop: body.stop === true,
    record,
    ...(from ? { from: from.toISOString() } : {}),
  });
  const text = await bodyText(answer);
  if (text === null) return c.json({ error: GATEWAY_STALLED }, 502);
  return new Response(text, {
    status: answer.status,
    headers: { 'content-type': answer.headers.get('content-type') ?? 'application/json' },
  });
});

/**
 * Start or stop keeping a channel that is already streaming. The gateway writes one MP4 per
 * channel and files it as a clip when it stops, or when the stream itself stops: closing the
 * live view ends the recording too.
 */
live.post('/:vehicleId/record', may('video.record'), async (c) => {
  const body = await bodyOf<{ channel?: number; stop?: boolean }>(c);
  const channel = Number(body.channel ?? 1);
  const found = await cameraOf(c.req.param('vehicleId'), channel);
  if (isRefusal(found)) return refused(c, found);

  const answer = await askCamera(found.ident, '/record', {
    channel,
    ...(body.stop === undefined ? {} : { stop: body.stop }),
  });
  if (isRefusal(answer)) return refused(c, answer);
  await audited(c, 'live.record', found.ident, { channel, stop: body.stop === true });
  const text = await bodyText(answer);
  if (text === null) return c.json({ error: GATEWAY_STALLED }, 502);
  return new Response(text, {
    status: answer.status,
    headers: { 'content-type': answer.headers.get('content-type') ?? 'application/json' },
  });
});

/** A live recording begins with the first camera watched; the clips find it as they arrive. */
live.post('/:vehicleId/recordings', may('video.record'), async (c) => {
  const made = await startRecording(c.req.param('vehicleId'), c.get('user')?.name ?? null);
  if (!made) return c.json({ error: 'no such vehicle' }, 404);
  await audited(c, 'live.record', made.vehicleId ?? '', { recording: made.id, began: true });
  return c.json(made, 201);
});

/** The last camera went off; the clips are kept in the library unless asked otherwise. */
live.post('/:vehicleId/recordings/:id/:what', may('video.record'), async (c) => {
  const me = c.get('user')!;
  const row = await findRecording(c.req.param('vehicleId'), c.req.param('id'));
  if (!row) return c.json({ error: 'no such recording' }, 404);
  if (row.discarded) return c.json({ error: 'that recording was discarded' }, 409);
  const what = c.req.param('what');
  if (what !== 'stop' && what !== 'event' && what !== 'discard') {
    return c.json({ error: 'stop, event or discard' }, 404);
  }
  /// Recorded, kept as an event, or thrown away with its clips: the last one is why this is logged,
  /// and only once it happened, so an action that threw leaves no row saying it did.
  const done =
    what === 'stop'
      ? await endRecording(row)
      : what === 'event'
        ? await saveAsEvent(row)
        : { removed: await discardRecording(row, { id: me.id, name: me.name }) };
  await audited(c, 'live.record', row.vehicleId ?? '', { recording: row.id, what });
  return c.json(done, what === 'event' ? 201 : 200);
});

/**
 * The playlist and its segments. The gateway writes them as the camera pushes; this decides
 * who may watch, which is why the files are not behind a static file server.
 */
live.get('/:vehicleId/:channel/:file', signedIn, async (c) => {
  const file = c.req.param('file');
  if (!NAME.test(file)) return c.json({ error: 'bad file name' }, 400);

  const found = await findCamera(c.req.param('vehicleId'));
  if (!found) return c.json({ error: 'no such vehicle' }, 404);
  if (found.cameraChannels === null) return c.json({ error: 'that unit has no camera' }, 404);

  const channel = Number(c.req.param('channel'));
  if (!Number.isInteger(channel) || channel < 1 || channel > found.cameraChannels) {
    return c.json({ error: 'no such channel' }, 404);
  }
  // The refusal has to hold at the file too, or a saved playlist URL walks around it.
  if (!channelOn(found, channel)) return c.json({ error: 'that channel is switched off' }, 403);

  const abs = resolve(join(LIVE, normalize(`${found.ident}/${channel}/${file}`)));
  if (!abs.startsWith(LIVE + sep)) return c.json({ error: 'bad file name' }, 400);
  // The camera takes a second or two to dial and send a key frame. Until then there is no
  // playlist, and 404 is what makes the player come back rather than give up.
  if (!(await stat(abs).catch(() => null)))
    return c.json({ error: 'the camera has not started yet' }, 404);

  return new Response(webStream(createReadStream(abs)), {
    headers: {
      'content-type': TYPE[file.split('.').pop() ?? ''] ?? 'application/octet-stream',
      // Never cached: the names are reused when a stream restarts (a new init.mp4 and segments
      // from seg-00000), and a CDN may lengthen any max-age past what the browser holds.
      'cache-control': 'no-store',
    },
  });
});
