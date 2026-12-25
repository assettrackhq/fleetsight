// Whole-file preparation within the current transport. A completion is memory-only, never saved.
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import type { MediaRow } from '@/api/schema';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { downloadFailure, prepareFile } from './file';

export function useFileDownload() {
  const { base, lost } = useSession();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [received, setReceived] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  useEffect(
    () => () => {
      active.current?.abort();
    },
    [],
  );

  const start = async (file: MediaRow) => {
    active.current?.abort();
    const mine = new AbortController();
    active.current = mine;
    setBusy(true);
    setReceived(0);
    setTotal(null);
    setError(null);
    setDone(null);
    try {
      const result = await prepareFile(base, file, mine.signal, (now, all) => {
        if (mine.signal.aborted) return;
        setReceived(now);
        setTotal(all);
      });
      if (mine.signal.aborted) return;
      setDone(result.received);
      feel.done();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) lost();
      if (!mine.signal.aborted) setError(downloadFailure(reason));
      feel.refused();
    } finally {
      if (active.current === mine) {
        active.current = null;
        setBusy(false);
      }
    }
  };

  const cancel = () => {
    setError(downloadFailure(new ApiError(0, '', true)));
    active.current?.abort();
  };
  return { start, cancel, busy, received, total, error, done };
}
