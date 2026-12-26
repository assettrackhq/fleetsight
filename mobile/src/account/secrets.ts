import { Clipboard } from 'react-native';
import type { TwoFactorStart } from '@/api/schema';
import { createHandoffFile, handoffFile } from '@/media/handoff';

export const copySecret = (value: string): void => Clipboard.setString(value);

/** The codes, not the password or setup secret, are the only account secrets this app may export. */
export async function saveBackupCodes(
  values: string[],
  base: string,
  signal?: AbortSignal,
): Promise<void> {
  const destination = createHandoffFile('.txt');
  try {
    destination.writeSync(
      `Routly backup codes\n${base}\n\n${values.join('\n')}\n\nEach code can be used once.\n`,
    );
    await handoffFile(destination, 'text/plain', 'Save your backup codes', signal);
  } catch (reason) {
    destination.delete();
    throw reason;
  }
}

export type SetupSecret = TwoFactorStart;
