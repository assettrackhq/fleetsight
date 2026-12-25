// Starting a stream: which refusals are worth asking again about, and which are the caller's news.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
const say = vi.fn();
vi.mock('@/api', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  api: { post },
  say,
}));

const { ApiError } = await import('@/api');
const { adoptLimits } = await import('@/app/limits');
const {
  KEEPALIVE_MS,
  decide,
  footage,
  isSd,
  openStream,
  pause,
  pauseAll,
  ranFor,
  record,
  resume,
  runningFor,
  setQuality,
  stop,
} = await import('./recording');

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  post.mockReset();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The waits between tries are the clock's, not the test's: run them out and read the answer. */
async function settle<T>(work: Promise<T>): Promise<T> {
  const answer = work.then(
    (got) => () => got,
    (why: unknown) => () => {
      throw why;
    },
  );
  await vi.runAllTimersAsync();
  return (await answer)();
}

it('takes the first answer when the terminal answers', async () => {
  post.mockResolvedValue({});
  await settle(openStream('v1', 1));
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/live/v1', { channel: 1, sub: true });
});

it('asks again when the terminal did not answer, and again when it has not dialled in', async () => {
  post
    .mockRejectedValueOnce(new ApiError(502, 'jt808: terminal did not answer'))
    .mockRejectedValueOnce(new ApiError(409, 'offline'))
    .mockResolvedValueOnce({});
  await settle(openStream('v1', 1, { record: true }));
  expect(post).toHaveBeenCalledTimes(3);
  expect(post).toHaveBeenLastCalledWith('/live/v1', { channel: 1, sub: true, record: true });
});

it('gives up after the third try, with what the camera last said', async () => {
  post.mockRejectedValue(new ApiError(502, 'jt808: terminal did not answer'));
  await expect(settle(openStream('v1', 1))).rejects.toThrow('jt808: terminal did not answer');
  expect(post).toHaveBeenCalledTimes(3);
});

it('does not ask again about a refusal asking again cannot fix', async () => {
  post.mockRejectedValue(new ApiError(403, 'forbidden'));
  await expect(settle(openStream('v1', 1))).rejects.toThrow('forbidden');
  expect(post).toHaveBeenCalledTimes(1);
});

describe('a running recording', () => {
  const unit = { id: 'v7', name: 'Van 7', channels: [] } as unknown as Parameters<typeof record>[0];
  const armed = () => post.mock.calls.filter(([path]) => path === '/live/v7/record');

  beforeEach(() => {
    say.mockClear();
    adoptLimits({ recordingLongestMinutes: 30 } as Parameters<typeof adoptLimits>[0]);
    post.mockResolvedValue({ id: 'r7' });
  });
  afterEach(async () => {
    const rec = runningFor('v7');
    if (rec) stop(rec.key);
    await vi.advanceTimersByTimeAsync(0);
  });

  it('ends and says so when the gateway says the recorder ended on its own', async () => {
    record(unit, [1]);
    await vi.advanceTimersByTimeAsync(0);
    post.mockClear();
    post.mockResolvedValue({ recording: true });
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS);
    expect(armed()).toEqual([['/live/v7/record', { channel: 1, stop: false }]]);
    post.mockClear();
    post.mockImplementation((path: string, body?: { stop?: boolean }) =>
      Promise.resolve(path === '/live/v7/record' && !body?.stop ? { recording: false } : {}),
    );
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS);
    expect(runningFor('v7')).toBeUndefined();
    expect(say).toHaveBeenCalledWith(
      'The recording ended on its own. Save or discard the stored footage.',
    );
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 3);
    expect(post.mock.calls).toEqual([
      ['/live/v7', { channel: 1, sub: true }],
      ['/live/v7/record', { channel: 1, stop: false }],
      ['/live/v7/record', { channel: 1, stop: true }],
      ['/live/v7', { channel: 1, stop: true }],
      ['/live/v7/recordings/r7/stop', {}],
    ]);
  });

  it('drops only the camera whose recorder has ended', async () => {
    record(unit, [1, 2]);
    await vi.advanceTimersByTimeAsync(0);
    post.mockClear();
    post.mockImplementation((path: string, body?: { channel?: number; stop?: boolean }) =>
      Promise.resolve(
        path === '/live/v7/record' && !body?.stop ? { recording: body?.channel === 1 } : {},
      ),
    );
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS);
    expect(runningFor('v7')?.channels).toEqual([1]);
    expect(post).toHaveBeenCalledWith('/live/v7/record', { channel: 2, stop: true });
    expect(post).not.toHaveBeenCalledWith('/live/v7/record', { channel: 1, stop: true });
    expect(post).not.toHaveBeenCalledWith('/live/v7/recordings/r7/stop', {});
    expect(say).not.toHaveBeenCalled();
  });

  it('frees the unit and its cameras when the server refuses the recording', async () => {
    post.mockImplementation((path: string) =>
      path === '/live/v7/recordings'
        ? Promise.reject(new ApiError(403, 'forbidden'))
        : Promise.resolve({}),
    );
    record(unit, [1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(runningFor('v7')).toBeUndefined();
    expect(post).toHaveBeenCalledWith('/live/v7/record', { channel: 1, stop: true });
    post.mockClear();
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 2);
    expect(post).not.toHaveBeenCalled();
  });

  it('orders the file on a later keepalive when the first stream request failed', async () => {
    let down = true;
    post.mockImplementation((path: string) =>
      path === '/live/v7' && down
        ? Promise.reject(new ApiError(403, 'not now'))
        : path === '/live/v7/recordings'
          ? Promise.resolve({ id: 'r7' })
          : Promise.resolve({}),
    );
    record(unit, [1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(armed()).toHaveLength(0);
    down = false;
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 2);
    expect(armed()).toEqual([
      ['/live/v7/record', { channel: 1 }],
      ['/live/v7/record', { channel: 1, stop: false }],
    ]);
  });

  it('does not take a pause before the first picture out of the footage', async () => {
    record(unit, [1]);
    const key = runningFor('v7')?.key ?? -1;
    pause(key);
    await vi.advanceTimersByTimeAsync(10_000);
    resume(key);
    footage('v7');
    await vi.advanceTimersByTimeAsync(5_000);
    const rec = runningFor('v7');
    expect(rec && ranFor(rec, Date.now())).toBe(5_000);
  });

  it('pauses every running recording, orders its camera off, and says which it paused', async () => {
    record(unit, [1]);
    await vi.advanceTimersByTimeAsync(0);
    const key = runningFor('v7')?.key ?? -1;
    post.mockClear();
    expect(pauseAll()).toEqual([key]);
    expect(post).toHaveBeenCalledWith('/live/v7', { channel: 1, stop: true });
    expect(pauseAll()).toEqual([]);
    post.mockClear();
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 2);
    expect(post).not.toHaveBeenCalled();
  });

  it('throws away a recording whose only length is its pause', async () => {
    record(unit, [1]);
    await vi.advanceTimersByTimeAsync(0);
    const key = runningFor('v7')?.key ?? -1;
    footage('v7');
    pause(key);
    await vi.advanceTimersByTimeAsync(10_000);
    stop(key);
    expect(post).toHaveBeenCalledWith('/live/v7/recordings/r7/discard', {});
  });
});

it('shares one order between concurrent keepalives for the same stream', async () => {
  post.mockResolvedValue({});
  const first = openStream('v4', 1);
  const second = openStream('v4', 1);
  await settle(Promise.all([first, second]));
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/live/v4', { channel: 1, sub: true });
});

it('sends one order with the new quality on a switch and later keepalives carry it', async () => {
  post.mockResolvedValue({});
  const switching = setQuality('v3', 1, false);
  // A keepalive timer firing while the switch waits does not send a second order.
  await expect(openStream('v3', 1)).resolves.toBe(false);
  await vi.advanceTimersByTimeAsync(2100);
  await switching;
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenNthCalledWith(1, '/live/v3', { channel: 1, stop: true });
  expect(post).toHaveBeenNthCalledWith(2, '/live/v3', {
    channel: 1,
    sub: false,
    record: false,
  });
  post.mockClear();
  await settle(openStream('v3', 1));
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/live/v3', { channel: 1, sub: false });
});

it('waits for an order already in flight before stopping the stream for a switch', async () => {
  let finishOld: () => void = () => {};
  post.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        finishOld = done;
      }),
  );
  post.mockResolvedValue({});
  const old = openStream('v5', 1);
  await vi.advanceTimersByTimeAsync(0);
  expect(post).toHaveBeenCalledTimes(1);
  const switching = setQuality('v5', 1, false);
  await vi.advanceTimersByTimeAsync(0);
  // The stop waits for the old order to settle instead of racing it.
  expect(post).toHaveBeenCalledTimes(1);
  finishOld();
  await vi.advanceTimersByTimeAsync(2100);
  await Promise.all([old, switching]);
  expect(post.mock.calls.slice(0, 2)).toEqual([
    ['/live/v5', { channel: 1, sub: true }],
    ['/live/v5', { channel: 1, stop: true }],
  ]);
  expect(post).toHaveBeenLastCalledWith('/live/v5', { channel: 1, sub: false, record: false });
});

it('restarts a running recording as a new clip on a switch instead of discarding it', async () => {
  const unit = { id: 'v8', name: 'Van 8', channels: [] } as unknown as Parameters<typeof record>[0];
  adoptLimits({ recordingLongestMinutes: 30 } as Parameters<typeof adoptLimits>[0]);
  post.mockImplementation((path: string) =>
    path === '/live/v8/recordings' ? Promise.resolve({ id: 'r8' }) : Promise.resolve({}),
  );
  record(unit, [1]);
  await vi.advanceTimersByTimeAsync(0);
  const rec = runningFor('v8');
  if (!rec) throw new Error('recording did not start');
  post.mockClear();
  const switching = setQuality('v8', 1, false);
  await vi.advanceTimersByTimeAsync(2100);
  await switching;
  const paths = post.mock.calls.map(([path]) => path);
  expect(paths).not.toContain('/live/v8/recordings/r8/stop');
  expect(paths).not.toContain('/live/v8/recordings/r8/discard');
  const starts = post.mock.calls.filter(
    ([path, body]) => path === '/live/v8' && body && !body.stop && body.channel === 1,
  );
  expect(starts).toHaveLength(1);
  expect(starts[0]![1]).toMatchObject({ channel: 1, sub: false, record: true });
  expect(runningFor('v8')?.endedAt).toBeNull();
  stop(rec.key);
  await vi.advanceTimersByTimeAsync(0);
});

it('does not order a new picture for a switch nobody watches any more', async () => {
  post.mockResolvedValue({});
  let watched = true;
  const switching = setQuality('v2', 1, false, undefined, () => watched);
  watched = false;
  await settle(switching);
  expect(post).toHaveBeenCalledTimes(1);
  expect(isSd('v2', 1)).toBe(false);
});

it('sends an order with a body behind the keepalive in flight instead of sharing it', async () => {
  let finishFirst: () => void = () => {};
  post.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        finishFirst = done;
      }),
  );
  post.mockResolvedValue({});
  const keepalive = openStream('v10', 1);
  await vi.advanceTimersByTimeAsync(0);
  const card = openStream('v10', 1, { from: '2026-01-01T00:00:00.000Z', record: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(post).toHaveBeenCalledTimes(1);
  finishFirst();
  await settle(Promise.all([keepalive, card]));
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenNthCalledWith(2, '/live/v10', {
    channel: 1,
    sub: true,
    from: '2026-01-01T00:00:00.000Z',
    record: true,
  });
});

it('sends an order with a body queued behind a switch once the switch finishes', async () => {
  post.mockResolvedValue({});
  const switching = setQuality('v11', 1, false);
  let answer: boolean | undefined;
  const card = openStream('v11', 1, { record: true }).then((sent) => {
    answer = sent;
    return sent;
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(answer).toBeUndefined();
  await vi.advanceTimersByTimeAsync(2100);
  await expect(card).resolves.toBe(true);
  await switching;
  expect(post.mock.calls).toEqual([
    ['/live/v11', { channel: 1, stop: true }],
    ['/live/v11', { channel: 1, sub: false, record: false }],
    ['/live/v11', { channel: 1, sub: false, record: true }],
  ]);
});

it('includes a recording armed during the switch in the order it sends', async () => {
  const unit = { id: 'v12', name: 'Van 12', channels: [] } as unknown as Parameters<
    typeof record
  >[0];
  adoptLimits({ recordingLongestMinutes: 30 } as Parameters<typeof adoptLimits>[0]);
  post.mockImplementation((path: string) =>
    path === '/live/v12/recordings' ? Promise.resolve({ id: 'r12' }) : Promise.resolve({}),
  );
  const switching = setQuality('v12', 1, false);
  record(unit, [1]);
  await vi.advanceTimersByTimeAsync(2100);
  await switching;
  const starts = post.mock.calls.filter(
    ([path, body]) => path === '/live/v12' && body && !body.stop && body.channel === 1,
  );
  expect(starts[0]![1]).toMatchObject({ channel: 1, sub: false, record: true });
  const rec = runningFor('v12');
  if (rec) stop(rec.key);
  await vi.advanceTimersByTimeAsync(0);
});

describe('a recording ended before the server named it', () => {
  const unit = { id: 'v9', name: 'Van 9', channels: [] } as unknown as Parameters<typeof record>[0];

  beforeEach(() =>
    adoptLimits({ recordingLongestMinutes: 30 } as Parameters<typeof adoptLimits>[0]),
  );

  async function startThen(end: (key: number) => void | Promise<void>) {
    let answer: (made: { id: string }) => void = () => {};
    post.mockImplementation((path: string) =>
      path === '/live/v9/recordings'
        ? new Promise((done) => {
            answer = done as typeof answer;
          })
        : Promise.resolve({}),
    );
    record(unit, [1]);
    const key = runningFor('v9')?.key ?? -1;
    await end(key);
    answer({ id: 'r1' });
    await vi.advanceTimersByTimeAsync(0);
  }

  it('stops it on the server when the id arrives', async () => {
    await startThen((key) => stop(key));
    expect(post).toHaveBeenCalledWith('/live/v9/recordings/r1/stop', {});
  });

  it('stops and discards it when the choice was to throw it away', async () => {
    await startThen((key) => decide(key, 'discard'));
    expect(post).toHaveBeenCalledWith('/live/v9/recordings/r1/stop', {});
    expect(post).toHaveBeenCalledWith('/live/v9/recordings/r1/discard', {});
  });
});
