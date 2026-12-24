// Streams whose reads fail as their seed draws it; `threads.fixture.ts` says what each must equal.
// THREAD_SEED runs others in their place, THREAD_STREAMS of them from that seed on.
import { FAILS, matchesOneRecompute, seedsFrom } from './threads.fixture.js';

const { THREAD_SEED, THREAD_STREAMS = 1, THREAD_FAILS, THREAD_JUMPS } = process.env;
/// Seed 1013 has an episode open where its thread is given up.
matchesOneRecompute(
  THREAD_SEED
    ? seedsFrom(
        Number(THREAD_SEED),
        Number(THREAD_STREAMS),
        FAILS.find((one) => one === THREAD_FAILS) ?? 'drawn',
        THREAD_JUMPS ? 'jumping' : 'steady',
      )
    : [...seedsFrom(1, 5, 'drawn'), [1013, 'drawn', 'steady']],
);
