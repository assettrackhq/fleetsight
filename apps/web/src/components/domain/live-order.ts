// The order that makes a camera dial out, and which quality each picture was asked for in.
import { ApiError, api } from '@/api';

/** The terminal ignores the first order after a quiet spell; by the third it takes it. */
const START_TRIES = 3;
const START_AGAIN_MS = 2_500;

/** HD streams; a stream not listed is SD, the camera's light sub stream, which a view starts on. */
export const hd = new Set<string>();
export const id = (unitId: string, channel: number) => `${unitId}/${channel}`;
/** Whether this stream is asked for as SD: every order for it says so, keepalives included. */
export const isSd = (unitId: string, channel: number) => !hd.has(id(unitId, channel));

type StreamSlot = {
  /** Orders run one after another, so a switch never races a keepalive already in flight. */
  queue: Promise<void>;
  /** A start order another caller can share instead of sending a duplicate. */
  active: Promise<boolean> | null;
  /** Switch transactions hold the stream: keepalives let the switch own the next order. */
  switches: number;
  generation: number;
};

const slots = new Map<string, StreamSlot>();

function slotOf(unitId: string, channel: number): StreamSlot {
  const key = id(unitId, channel);
  let slot = slots.get(key);
  if (!slot) {
    slot = { queue: Promise.resolve(), active: null, switches: 0, generation: 0 };
    slots.set(key, slot);
  }
  return slot;
}

function scheduled<T>(slot: StreamSlot, work: () => Promise<T>): Promise<T> {
  const run = slot.queue.then(work, work);
  slot.queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function send(
  unitId: string,
  channel: number,
  body: { record?: boolean; from?: string },
  generation: number,
): Promise<void> {
  for (let left = START_TRIES; ; left--) {
    try {
      await api.post(`/live/${unitId}`, { channel, sub: isSd(unitId, channel), ...body });
      return;
    } catch (why) {
      // A switch superseded this order and stopped its stream; retrying it would undo the switch.
      if (slotOf(unitId, channel).generation !== generation) return;
      const status = why instanceof ApiError ? why.status : 0;
      if (left <= 1 || (status !== 502 && status !== 409)) throw why;
      await new Promise((done) => setTimeout(done, START_AGAIN_MS));
    }
  }
}

/**
 * Ask the camera to dial out. A terminal that did not answer (502) or has not dialled in yet (409)
 * is asked again at once: on a live camera the first order was refused and the fourth taken, and
 * waiting for the next keepalive instead leaves the tile reading Offline for a whole interval.
 * Concurrent keepalives for one stream share one order, while an order with a body is its own
 * behind it; a switch suppresses keepalives while it orders the new quality itself.
 */
export function openStream(
  unitId: string,
  channel: number,
  body: { record?: boolean; from?: string } = {}, // `from`: the card from then, in the same playlist
): Promise<boolean> {
  const slot = slotOf(unitId, channel);
  const keepalive = Object.keys(body).length === 0;
  // A switch holds keepalives; an order with a body waits for it and is then sent.
  if (keepalive && slot.switches > 0) return Promise.resolve(false);
  // Only keepalives share an order in flight; a named order is always its own.
  if (keepalive && slot.active) return slot.active;
  const generation = slot.generation;
  const running = scheduled(slot, async () => {
    if (keepalive && (slot.switches > 0 || slot.generation !== generation)) return false;
    await send(unitId, channel, body, generation);
    return true;
  });
  if (keepalive) {
    slot.active = running;
    const clear = () => {
      if (slot.active === running) slot.active = null;
    };
    void running.then(clear, clear);
  }
  return running;
}

/**
 * Run a quality switch as one serialized transaction. Any older order finishes (or is abandoned)
 * before the caller stops the stream, keepalives during the switch do nothing, and the caller's
 * one new order carries the quality chosen for the switch. An order with a body waits its turn.
 */
export function switchStream<T>(
  unitId: string,
  channel: number,
  work: (order: (body?: { record?: boolean; from?: string }) => Promise<void>) => Promise<T>,
): Promise<T> {
  const slot = slotOf(unitId, channel);
  slot.switches++;
  slot.generation++;
  const generation = slot.generation;
  const run = scheduled(slot, () => work((body = {}) => send(unitId, channel, body, generation)));
  const done = () => {
    slot.switches--;
  };
  return run.then(
    (value) => {
      done();
      return value;
    },
    (why) => {
      done();
      throw why;
    },
  );
}
