// Streams some of whose fixes jump; `threads.fixture.ts` says what each must equal.
import { matchesOneRecompute, seedsFrom } from './threads.fixture.js';

matchesOneRecompute([
  ...seedsFrom(9, 3, 'drawn', 'jumping'),
  [12, 'both', 'jumping'],
  [13, 'message', 'jumping'],
]);
