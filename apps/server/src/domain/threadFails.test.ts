// Streams whose reads fail in one set way; `threads.fixture.ts` says what each must equal.
import { matchesOneRecompute } from './threads.fixture.js';

/// Seed 5101 has an episode open where its thread is given up.
matchesOneRecompute([
  [6, 'passing', 'steady'],
  [7, 'lasting', 'steady'],
  [8, 'both', 'steady'],
  [5101, 'message', 'steady'],
]);
