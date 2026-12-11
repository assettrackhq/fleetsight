// The console's end of `/v1/stream`: one `EventSource` for the whole tab, however many screens are
// listening. `EventSource` is the browser's own — it reconnects by itself and sends the session
// cookie — so there is nothing here but the fan-out and what to do when it comes back.

import type { Shout } from '@fleetsight-core/contract';
import { useEffect, useRef } from 'react';

type Kind = Shout['kind'];
type Handler = (shout: Shout) => void;

const KINDS: Kind[] = ['alarm', 'events', 'units'];

const handlers = new Map<Kind, Set<Handler>>();
let source: EventSource | null = null;
let opens = 0;

function deliver(shout: Shout): void {
  for (const handler of handlers.get(shout.kind) ?? []) handler(shout);
}

function open(): void {
  /// A browser that has no `EventSource` — or a test environment standing in for one — leaves every
  /// screen on the timer it polled with before this existed.
  if (source || typeof EventSource === 'undefined') return;
  const opened = new EventSource('/v1/stream', { withCredentials: true });
  source = opened;
  for (const kind of KINDS) {
    opened.addEventListener(kind, (e) => {
      try {
        deliver(JSON.parse((e as MessageEvent).data) as Shout);
      } catch {
        /// A message this console cannot read is a server newer than it. Dropping it is right: the
        /// signals it does understand still arrive, and the timer behind them still runs.
      }
    });
  }
  opened.addEventListener('open', () => {
    opens += 1;
    /// A stream that has just come back was shut for a while, and nothing was buffered for it: the
    /// screens read their rows again rather than trusting what is drawn. An alarm is not replayed —
    /// a notification for something that happened an hour ago is noise — so only the signals go.
    if (opens > 1) {
      deliver({ kind: 'events' });
      deliver({ kind: 'units' });
    }
  });
}

function closeIfIdle(): void {
  for (const set of handlers.values()) if (set.size > 0) return;
  source?.close();
  source = null;
}

/** Calls `handler` every time the server says this kind of thing happened. */
export function useShout(kind: Kind | null, handler: Handler): void {
  /// The handler a screen passes is a new function on every render; re-opening the stream for that
  /// would make it useless. The ref is read at the moment of the shout instead.
  const latest = useRef(handler);
  latest.current = handler;

  useEffect(() => {
    if (!kind) return;
    const call: Handler = (shout) => latest.current(shout);
    let set = handlers.get(kind);
    if (!set) {
      set = new Set();
      handlers.set(kind, set);
    }
    set.add(call);
    open();
    return () => {
      set?.delete(call);
      closeIfIdle();
    };
  }, [kind]);
}
