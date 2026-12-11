// The letters an install writes, as the settings hold them. The templates, the writer and the
// defaults are `plain/alerting`.

import { z } from 'zod';
import { answer } from './primitives.js';

/// Whether a kind of letter is sent at all, and whether it carries its button.
const kind = answer({ enabled: z.boolean(), button: z.boolean() }).meta({ id: 'LetterKind' });

/// What every letter shares: who it says it is from, where a reply goes (empty: the relay's
/// address), and the closing lines under the text.
const sender = answer({
  name: z.string(),
  replyTo: z.string(),
  signature: z.string(),
}).meta({ id: 'LetterSender' });

export const letters = answer({
  singleSubject: z.string(),
  singleHeading: z.string(),
  singleBody: z.string(),
  singleButton: z.string(),
  digestSubject: z.string(),
  digestHeading: z.string(),
  digestBody: z.string(),
  line: z.string(),
  more: z.string(),
  digestButton: z.string(),
  single: kind,
  digest: kind,
  sender,
  names: z.record(z.string(), z.string()),
}).meta({ id: 'Letters' });
export type Letters = z.infer<typeof letters>;
