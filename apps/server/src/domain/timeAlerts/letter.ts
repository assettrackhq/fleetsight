import type { Content } from '@routly/contract';
import type { Letter } from '../../infra/mail.js';
import { accountLetter } from '../settings/index.js';

/** No unit, measurement or template lookup: the fixed words go through existing organization mail. */
export async function clockLetter(to: string, subject: string, body: string): Promise<Letter> {
  const content: Content = { subject, heading: subject, blocks: [{ text: body }], button: null };
  return { to, ...(await accountLetter(content)) };
}
