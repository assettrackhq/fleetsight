// What the letters of an install share, as the settings hold it. An alert's subject and body are its
// own email action's; the defaults are `plain/alerting`.

import { z } from 'zod';
import { answer } from './primitives.js';

/// What every letter shares: who it says it is from, where a reply goes (empty: the relay's
/// address), and the closing lines under the text.
const sender = answer({
  name: z.string(),
  replyTo: z.string(),
  signature: z.string(),
}).meta({ id: 'LetterSender' });

export const letters = answer({
  singleButton: z.string().describe("The label of the button in an alert's letter."),
  sender,
  names: z.record(z.string(), z.string()).describe('An event type to its name in letters.'),
}).meta({ id: 'Letters' });
export type Letters = z.infer<typeof letters>;
