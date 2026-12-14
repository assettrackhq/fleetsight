// The card state a unit's Storage sensor reads, which its camera status takes over the camera's
// own notices.
import { SD_STATES, type SdState, type SensorDef } from '@fleetsight-core/contract';
import { ON_OFF } from './defaults.js';
import { readingOf, type SensorValue } from './evaluate.js';

const NAMED = SD_STATES.filter((s) => s !== 'unknown');

/// Field by field: words read back from jsonb come in its key order, not the one they were saved in.
const plain = (words: NonNullable<SensorDef['digital']>) =>
  (['on', 'off'] as const).every(
    (k) => words[k].word === ON_OFF[k].word && words[k].tone === ON_OFF[k].tone,
  );

/**
 * A plain On or Off reads failing or ok. A sensor with words of its own reads the state its word
 * names, in any case, and any other word as failing when it is red and ok when not. No value is
 * unknown, which is no fault.
 */
export function sdStateOf(def: SensorDef, value: SensorValue): SdState {
  if (value === null) return 'unknown';
  if (plain(def.digital ?? ON_OFF)) return value ? 'failing' : 'ok';
  const reading = readingOf(def, value, null);
  const word = reading.state?.toLowerCase();
  return NAMED.find((s) => s === word) ?? (reading.tone === 'red' ? 'failing' : 'ok');
}
