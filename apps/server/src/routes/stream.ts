// The one connection a console tab holds open. Server-sent events, not a socket: nothing here ever
// travels the other way, and the session cookie a browser sends on its own is the whole of the
// authorisation, which is why `EventSource` — a browser's own, with reconnection already in it —
// needs no library on either side.

import type { Shout } from '@fleetsight-core/contract';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import { COOKIE, readSession } from '../auth/session.js';
import { limits } from '../config/limits.js';
import { currentOrg } from '../db/org.js';
import { subscribe } from '../infra/stream.js';
import { signedIn, type Vars } from './kit.js';

export const stream = new Hono<Vars>();

/// A comment: the two bytes that keep a proxy from closing a stream that has said nothing, and the
/// one message `EventSource` hands to no listener, so a client needs no code to ignore it.
const TICK = ': tick\n\n';

stream.get('/', signedIn, (c) => {
  /// Shouts that arrived while the loop below was writing the one before. The hub must not wait on a
  /// client, so it hands over and returns; this is where the handover lands.
  const waiting: Shout[] = [];
  let wake: (() => void) | null = null;
  const me = c.get('user');
  const off = subscribe(
    (shout) => {
      if (shout.kind === 'alarm' && shout.to) {
        if (!shout.to.includes(me?.id ?? '')) return;
        /// Who else an alert's pop-up is for is not this person's to read.
        const { to: _, ...mine } = shout;
        waiting.push(mine);
      } else waiting.push(shout);
      wake?.();
    },
    { org: currentOrg(), person: me?.id ?? null },
  );
  if (!off) return c.json({ error: 'too many open streams' }, 503);

  /// nginx buffers a proxied response by default, which holds every event until the buffer fills:
  /// the stream then works on the dev box and is dead behind the proxy.
  c.header('X-Accel-Buffering', 'no');

  return streamSSE(c, async (sse) => {
    sse.onAbort(() => {
      off();
      wake?.();
    });
    try {
      while (!sse.aborted && !sse.closed) {
        const next = waiting.shift();
        if (next) {
          await sse.writeSSE({ event: next.kind, data: JSON.stringify(next) });
          continue;
        }
        /// Whichever comes first: a shout, or the heartbeat falling due. The timer is unref'd and
        /// cleared, so an open stream is neither a reason to keep the process alive nor a timer a
        /// second.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, limits.stream.heartbeat);
          timer.unref();
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = null;
        /// Asked again on every heartbeat and not once at the start: a session that was signed
        /// out, expired or had its password changed must stop being told what is happening, and
        /// the middleware above ran before this loop existed.
        if (!(await readSession(getCookie(c, COOKIE)))) break;
        if (waiting.length === 0 && !sse.aborted) await sse.write(TICK);
      }
    } finally {
      off();
    }
  });
});
