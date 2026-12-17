// Starting a stream: which refusals are worth asking again about, and which are the caller's news.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('@/api', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  api: { post },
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
    adoptLimits({ recordingLongestMinutes: 30 } as Parameters<typeof adoptLimits>[0]);
    post.mockResolvedValue({ id: 'r7' });
  });
  afterEach(async () => {
    const rec = runningFor('v7');
    if (rec) stop(rec.key);
    await vi.advanceTimersByTimeAsync(0);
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
        : Promise.resolve({ id: 'r7' }),
    );
    record(unit, [1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(armed()).toHaveLength(0);
    down = false;
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 2);
    expect(armed()).toEqual([['/live/v7/record', { channel: 1 }]]);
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

it('does not order a new picture for a switch nobody watches any more', async () => {
  post.mockResolvedValue({});
  let watched = true;
  const switching = setQuality('v2', 1, false, undefined, () => watched);
  watched = false;
  await settle(switching);
  expect(post).toHaveBeenCalledTimes(1);
  expect(isSd('v2', 1)).toBe(false);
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
