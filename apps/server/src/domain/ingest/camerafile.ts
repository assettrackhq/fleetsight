// What a camera's own naming says about a file the gateway left unfiled.

/** The gateway names an alarm's files event_clip and snapshot, a pull's clip and a photo plainly. */
export function kindOf(kind: string | undefined | null): 'clip' | 'photo' | 'audio' | 'other' {
  if (kind === 'clip' || kind === 'event_clip') return 'clip';
  if (kind === 'photo' || kind === 'snapshot') return 'photo';
  return kind === 'audio' ? 'audio' : 'other';
}

/**
 * The camera behind an alarm file the gateway left unfiled. Some cameras name it
 * <file type>_<channel>_<alarm type>_<serial>_<alarm no>, the type 00 to 04 where the standard
 * puts the terminal id, so the second field is the channel only when the first is one of those.
 */
export function channelOf(fileName: string | undefined | null): number | null {
  const found = /^0[0-4]_(\d{2})_[0-9A-Fa-f]+_\d+_/.exec(fileName ?? '');
  const n = found ? Number(found[1]) : 0;
  return n >= 1 && n <= 16 ? n : null;
}
