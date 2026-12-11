// A letter as the relay takes it: the install's brand and sender laid over what the letter says.
// The alert letters and the account ones (invitation, password reset) go out in the same dress.
import { type Content, dress, type Letters, letterBrand } from '@fleetsight-core/contract';
import { readSettings, type Settings } from './settings.js';

export interface Dressed {
  subject: string;
  text: string;
  html: string;
  fromName?: string;
  replyTo?: string;
}

/// The one place a letter's logo and colour are read from the install. The brand settings, once
/// they exist, are connected here and in `letterBrand`.
export const brandOf = (settings: Pick<Settings, 'installName'>) => letterBrand(settings);

export function envelope(set: Letters): Pick<Dressed, 'fromName' | 'replyTo'> {
  return {
    ...(set.sender.name ? { fromName: set.sender.name } : {}),
    ...(set.sender.replyTo ? { replyTo: set.sender.replyTo } : {}),
  };
}

/** A letter about an account rather than an alarm: its words are fixed, its dress is the install's. */
export async function accountLetter(content: Content): Promise<Dressed> {
  const settings = await readSettings();
  const written = dress(content, settings.letters.sender, brandOf(settings));
  return { ...written, ...envelope(settings.letters) };
}
