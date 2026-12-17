import { describe, expect, it } from 'vitest';
import { oneAtATime } from './saver';

describe('oneAtATime', () => {
  it('holds a newer patch back until the write in flight settles', async () => {
    const waiting = ['first'];
    const sent: string[] = [];
    const settle: (() => void)[] = [];
    const run = oneAtATime(
      () => waiting.shift() ?? null,
      (patch) => {
        sent.push(patch);
        return new Promise<void>((done) => settle.push(done));
      },
    );

    const first = run();
    waiting.push('second');
    void run();
    expect(sent).toEqual(['first']);

    settle[0]?.();
    await new Promise((done) => setTimeout(done));
    expect(sent).toEqual(['first', 'second']);
    settle[1]?.();
    await first;
  });
});
