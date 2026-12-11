// Pull-to-refresh, which on a phone is how a person asks again. The poll already keeps the screen
// current; this is for the moment someone does not believe it.
import { useCallback, useEffect, useState } from 'react';
import { feel } from './feel';

export interface Pullable {
  data: unknown;
  error: string | null;
  reload: () => void;
}

export function usePull(load: Pullable): { pulling: boolean; pull: () => void } {
  const [pulling, setPulling] = useState(false);
  // The control turns until something lands, and a refusal ends the pull as surely as an answer:
  // a spinner left turning over an error is the one state a person cannot get out of.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the two it watches are the landing
  useEffect(() => {
    setPulling(false);
  }, [load.data, load.error]);
  const reload = load.reload;
  return {
    pulling,
    pull: useCallback(() => {
      feel.tap();
      setPulling(true);
      reload();
    }, [reload]),
  };
}
