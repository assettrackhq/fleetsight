// A completed body is handed to the native save/share sheet, never reported as an external save.
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import type { MediaRow } from '@/api/schema';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { downloadFailure, prepareFile } from './file';

type PrepareDownload = (
  base: string,
  file: MediaRow,
  signal?: AbortSignal,
  progress?: (received: number, total: number | null) => void,
  handoff?: () => void,
) => Promise<number>;

export function useDownload(
  prepare: PrepareDownload,
  failure: (reason: unknown) => string = downloadFailure,
) {
  const { base, lost } = useSession();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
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
    setSheetOpen(false);
    setReceived(0);
    setTotal(null);
    setError(null);
    setDone(null);
    try {
      const result = await prepare(
        base,
        file,
        mine.signal,
        (now, all) => {
          if (mine.signal.aborted) return;
          setReceived(now);
          setTotal(all);
        },
        () => {
          if (!mine.signal.aborted) setSheetOpen(true);
        },
      );
      if (mine.signal.aborted) return;
      setDone(result);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) lost();
      if (!mine.signal.aborted) setError(failure(reason));
      feel.refused();
    } finally {
      if (active.current === mine) {
        active.current = null;
        setSheetOpen(false);
        setBusy(false);
      }
    }
  };

  const cancel = () => {
    setError(failure(new ApiError(0, '', true)));
    active.current?.abort();
  };
  return { start, cancel, busy, sheetOpen, received, total, error, done };
}

export function useFileDownload() {
  return useDownload(prepareFile);
}
