// Starting a stream: which refusals are worth asking again about, and which are the caller's news.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('@/api', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  api: { post },
}));

const { ApiError } = await import('@/api');
const { adoptLimits } = await import('@/app/limits');
const { decide, openStream, record, runningFor, stop } = await import('./recording');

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
